import { describe, expect, test } from "bun:test";
import { BakeEveryOrderedPizzaService } from "../src/modules/bake-every-ordered-pizza/application/bake-every-ordered-pizza-service";
import type { BakePizza } from "../src/modules/bake-every-ordered-pizza/application/kitchen";
import { projectPizzaPutOnMenu, type MenuReadModel } from "../src/modules/menu/application/menu-read-model";
import { MenuService } from "../src/modules/menu/application/menu-service";
import type { PizzaPutOnMenu } from "../src/modules/menu/domain/events";
import type { Menu } from "../src/modules/menu/domain/menu";
import { PizzaId } from "../src/modules/menu/domain/pizza";
import { OrderService } from "../src/modules/order/application/order-service";
import type { OrderStatusReadModel } from "../src/modules/order/application/order-status-read-model";
import type { OrderBaked, OrderPlaced } from "../src/modules/order/domain/events";
import { OrderId, type Order } from "../src/modules/order/domain/order";
import { RecordEveryBakedPizzaService } from "../src/modules/record-every-baked-pizza/application/record-every-baked-pizza-service";
import {
  projectPizzaAdded,
  type ShoppingCartReadModel,
} from "../src/modules/shopping-cart/application/shopping-cart-read-model";
import { ShoppingCartService } from "../src/modules/shopping-cart/application/shopping-cart-service";
import type { PizzaAdded } from "../src/modules/shopping-cart/domain/events";
import { ShoppingCartId, type ShoppingCart } from "../src/modules/shopping-cart/domain/shopping-cart";
import { Money } from "../src/shared/money";
import { NotDescribed } from "../src/shared/not-described";
import { fail, notFound, rejection, unwrap } from "../src/shared/result";

const euros = (cents: number) => unwrap(Money.create(cents, "EUR"));
const margherita = new PizzaId("margherita");
const funghi = new PizzaId("funghi");
const cartId = new ShoppingCartId("cart");
const deliveryAddress = { street: "Main Street 1", postalCode: "12345", city: "Berlin" };

const menu: MenuReadModel = {
  pizzas: [
    { pizzaId: margherita, name: "Margherita", price: euros(800), size: "small" },
    { pizzaId: funghi, name: "Funghi", price: euros(950), size: "small" },
  ],
};

/** Everything in memory. It also records whether an event was published inside the transaction. */
function setUp() {
  const events: (PizzaPutOnMenu | PizzaAdded | OrderPlaced | OrderBaked)[] = [];
  let inTransaction = false;
  const transaction = {
    run<T>(work: () => T): T {
      inTransaction = true;
      try {
        return work();
      } finally {
        inTransaction = false;
      }
    },
  };
  const publisher = {
    publish(published: readonly (typeof events)[number][]) {
      expect(inTransaction).toBe(false);
      events.push(...published);
    },
  };
  const repository = <T extends { id: { value: string } }>() => {
    const rows = new Map<string, T>();
    return {
      rows,
      findById: (id: { value: string }) => rows.get(id.value),
      add: (aggregate: T) => void rows.set(aggregate.id.value, aggregate),
      remove: (id: { value: string }) => void rows.delete(id.value),
    };
  };
  let menuReadModel = menu;
  const menuStore = { find: () => menuReadModel, save: (changed: MenuReadModel) => void (menuReadModel = changed) };
  const cartRows = new Map<string, ShoppingCartReadModel>();
  const cartStore = {
    find: (id: ShoppingCartId) => cartRows.get(id.value),
    save: (id: ShoppingCartId, cart: ShoppingCartReadModel) => void cartRows.set(id.value, cart),
  };
  const statusRows = new Map<string, OrderStatusReadModel>();
  const statusStore = {
    find: (id: OrderId) => statusRows.get(id.value),
    save: (status: OrderStatusReadModel) => void statusRows.set(status.orderId.value, status),
  };
  const menus = repository<Menu>();
  const carts = repository<ShoppingCart>();
  const orders = repository<Order>();
  return {
    events,
    menus,
    carts,
    orders,
    menuStore,
    cartStore,
    statusStore,
    menuService: new MenuService(transaction, menus, menuStore, publisher),
    cartService: new ShoppingCartService(transaction, carts, cartStore, menuStore, publisher),
    orderService: new OrderService(transaction, orders, statusStore, cartStore, publisher),
  };
}

describe("Menu Service", () => {
  test("stores the Menu, runs the Projection and publishes; a Rejection does nothing", () => {
    const app = setUp();
    const command = { name: "Tonno", price: euros(1000), size: "large" } as const;
    expect(app.menuService.putPizzaOnMenu(command)).toEqual({ ok: true, value: undefined });
    expect(app.menus.rows.get("menu")!.pizzas).toHaveLength(1);
    expect(app.menuStore.find().pizzas.at(-1)).toMatchObject(command);
    expect(app.events).toHaveLength(1);

    expect(app.menuService.putPizzaOnMenu(command).ok).toBe(false);
    expect(app.menuStore.find().pizzas).toHaveLength(3);
    expect(app.events).toHaveLength(1);
  });
});

describe("Shopping Cart Service", () => {
  test("creates the missing cart under the given ID, then changes it", () => {
    const app = setUp();
    unwrap(app.cartService.addPizzaToShoppingCart({ shoppingCartId: cartId, pizzaId: margherita, quantity: 2 }));
    unwrap(app.cartService.addPizzaToShoppingCart({ shoppingCartId: cartId, pizzaId: margherita, quantity: 1 }));
    expect(app.carts.rows.get("cart")!.lineItems).toMatchObject([{ pizzaId: margherita, quantity: 3 }]);
    expect(app.cartStore.find(cartId)).toMatchObject({ lines: [{ quantity: 3 }], total: { cents: 2400 } });
    expect(app.events.map((event) => event.type)).toEqual(["Pizza Added", "Pizza Added"]);
  });

  test("stores and publishes nothing after a Rejection", () => {
    const app = setUp();
    const result = app.cartService.addPizzaToShoppingCart({
      shoppingCartId: cartId,
      pizzaId: margherita,
      quantity: 21,
    });
    expect(result).toMatchObject({ ok: false, failure: { name: "Cart Full" } });
    expect(app.carts.rows.size).toBe(0);
    expect(app.events).toEqual([]);
  });
});

describe("Order Service", () => {
  test("places an Order with the lines of the cart and answers with the new ID", () => {
    const app = setUp();
    unwrap(app.cartService.addPizzaToShoppingCart({ shoppingCartId: cartId, pizzaId: funghi, quantity: 2 }));
    const orderId = unwrap(app.orderService.placeOrder({ shoppingCartId: cartId, deliveryAddress }));
    expect(app.orders.rows.get(orderId.value)!.lines).toMatchObject([{ pizzaId: funghi, quantity: 2, baked: false }]);
    expect(app.statusStore.find(orderId)).toEqual({ orderId, status: "placed" });
    expect(app.events.at(-1)).toMatchObject({ type: "Order Placed", orderId });
  });

  test("an unknown cart is not found", () => {
    expect(setUp().orderService.placeOrder({ shoppingCartId: cartId, deliveryAddress })).toMatchObject({
      ok: false,
      failure: { kind: "not found" },
    });
  });

  test("records baked pizzas until the Order is baked", () => {
    const app = setUp();
    unwrap(app.cartService.addPizzaToShoppingCart({ shoppingCartId: cartId, pizzaId: funghi, quantity: 2 }));
    unwrap(app.cartService.addPizzaToShoppingCart({ shoppingCartId: cartId, pizzaId: margherita, quantity: 1 }));
    const orderId = unwrap(app.orderService.placeOrder({ shoppingCartId: cartId, deliveryAddress }));
    unwrap(app.orderService.recordBakedPizza({ orderId, pizzaId: funghi }));
    expect(app.statusStore.find(orderId)!.status).toBe("placed");
    unwrap(app.orderService.recordBakedPizza({ orderId, pizzaId: margherita }));
    expect(app.statusStore.find(orderId)!.status).toBe("baked");
    expect(app.events.at(-1)).toEqual({ type: "Order Baked", orderId });
  });

  test("recording for an unknown Order is not found", () => {
    const command = { orderId: new OrderId("unknown"), pizzaId: funghi };
    expect(setUp().orderService.recordBakedPizza(command)).toMatchObject({
      ok: false,
      failure: { kind: "not found" },
    });
  });
});

describe("Policies", () => {
  test("Bake Every Ordered Pizza issues one Bake Pizza for each line", () => {
    const issued: BakePizza[] = [];
    const orderId = new OrderId("order");
    const lines = [
      { pizzaId: margherita, quantity: 2 },
      { pizzaId: funghi, quantity: 1 },
    ];
    new BakeEveryOrderedPizzaService({ bakePizza: (command) => issued.push(command) }).onOrderPlaced({
      type: "Order Placed",
      orderId,
      lines,
      deliveryAddress,
    });
    expect(issued).toEqual(lines.map((line) => ({ orderId, ...line })));
  });

  test("Record Every Baked Pizza issues Record Baked Pizza for the same Order and pizza", () => {
    const issued: unknown[] = [];
    const orders = {
      recordBakedPizza: (command: unknown) => {
        issued.push(command);
        return { ok: true, value: undefined } as const;
      },
    };
    const orderId = new OrderId("order");
    new RecordEveryBakedPizzaService(orders, () => {}).onPizzaBaked({
      type: "Pizza Baked",
      orderId,
      pizzaId: funghi,
    });
    expect(issued).toEqual([{ orderId, pizzaId: funghi }]);
  });

  test("Record Every Baked Pizza only logs a Rejection, but passes on 'not found'", () => {
    const event = { type: "Pizza Baked", orderId: new OrderId("order"), pizzaId: funghi } as const;
    const logged: string[] = [];
    const log = (message: string) => void logged.push(message);
    const rejecting = { recordBakedPizza: () => fail(rejection(undefined, "Some rule.")) };
    expect(new RecordEveryBakedPizzaService(rejecting, log).onPizzaBaked(event).ok).toBe(true);
    expect(logged).toEqual(["Record Baked Pizza was rejected: Some rule."]);
    const missing = { recordBakedPizza: () => fail(notFound("Order order")) };
    expect(new RecordEveryBakedPizzaService(missing, log).onPizzaBaked(event).ok).toBe(false);
  });
});

describe("Projections", () => {
  const added = (pizzaId: PizzaId, quantity: number): PizzaAdded => ({
    type: "Pizza Added",
    shoppingCartId: cartId,
    pizzaId,
    quantity,
  });

  test("Menu: adds the pizza", () => {
    const pizza = { pizzaId: new PizzaId("tonno"), name: "Tonno", price: euros(1000), size: "large" } as const;
    expect(projectPizzaPutOnMenu(menu, { type: "Pizza Put on Menu", ...pizza }).pizzas).toEqual([
      ...menu.pizzas,
      pizza,
    ]);
  });

  test("Shopping Cart: raises or adds lines and sums up the prices from the Menu", () => {
    const one = projectPizzaAdded(undefined, added(margherita, 2), menu);
    const two = projectPizzaAdded(one, added(funghi, 1), menu);
    const three = projectPizzaAdded(two, added(margherita, 1), menu);
    expect(three.lines).toMatchObject([
      { pizzaId: margherita, quantity: 3 },
      { pizzaId: funghi, quantity: 1 },
    ]);
    expect(three.total).toEqual(euros(3 * 800 + 950));
  });

  test("Shopping Cart: a pizza without a price and mixed currencies are not described", () => {
    expect(() => projectPizzaAdded(undefined, added(new PizzaId("other"), 1), menu)).toThrow(NotDescribed);
    const hawaii = new PizzaId("hawaii");
    const mixed: MenuReadModel = {
      pizzas: [
        ...menu.pizzas,
        { pizzaId: hawaii, name: "Hawaii", price: unwrap(Money.create(1200, "USD")), size: "small" },
      ],
    };
    const cart = projectPizzaAdded(undefined, added(margherita, 1), mixed);
    expect(() => projectPizzaAdded(cart, added(hawaii, 1), mixed)).toThrow(NotDescribed);
  });
});
