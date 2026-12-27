import { Database } from "bun:sqlite";
import { beforeEach, describe, expect, test } from "bun:test";
import { SqliteTransaction } from "../src/adapters/sqlite/documents.ts";
import {
  SqliteMenuReadModelStore,
  SqliteOrderStatusReadModelStore,
  SqliteShoppingCartReadModelStore,
} from "../src/adapters/sqlite/read-model-stores.ts";
import {
  SqliteMenuRepository,
  SqliteOrderRepository,
  SqliteShoppingCartRepository,
} from "../src/adapters/sqlite/repositories.ts";
import { BakeEveryOrderedPizzaService } from "../src/modules/bake-every-ordered-pizza/application/bake-every-ordered-pizza-service.ts";
import type { BakePizza } from "../src/modules/bake-every-ordered-pizza/application/bake-pizza.ts";
import { projectPizzaPutOnMenu } from "../src/modules/menu/application/menu-read-model.ts";
import { MenuService } from "../src/modules/menu/application/menu-service.ts";
import { MenuId } from "../src/modules/menu/domain/menu-id.ts";
import { PizzaId } from "../src/modules/menu/domain/pizza.ts";
import { OrderService } from "../src/modules/order/application/order-service.ts";
import { projectOrderBaked, projectOrderPlaced } from "../src/modules/order/application/order-status-read-model.ts";
import type { RecordBakedPizza } from "../src/modules/order/application/record-baked-pizza.ts";
import { OrderId } from "../src/modules/order/domain/order-id.ts";
import { RecordEveryBakedPizzaService } from "../src/modules/record-every-baked-pizza/application/record-every-baked-pizza-service.ts";
import { projectPizzaAdded } from "../src/modules/shopping-cart/application/shopping-cart-read-model.ts";
import { ShoppingCartService } from "../src/modules/shopping-cart/application/shopping-cart-service.ts";
import { LineItem } from "../src/modules/shopping-cart/domain/line-item.ts";
import { ShoppingCartId } from "../src/modules/shopping-cart/domain/shopping-cart-id.ts";
import { Money } from "../src/shared/money.ts";
import { NotDescribed } from "../src/shared/not-described.ts";
import { notFound, ok, unwrap } from "../src/shared/result.ts";
import { euros, RecordingLog, RecordingPublisher } from "./support.ts";

const margherita = new PizzaId("margherita");
const funghi = new PizzaId("funghi");
const cartId = new ShoppingCartId("cart");
const address = { street: "Main Street 1", postalCode: "12345", city: "Springfield" };

function setUp() {
  const database = new Database(":memory:");
  const transaction = new SqliteTransaction(database);
  const bus = new RecordingPublisher();
  const menus = new SqliteMenuRepository(database);
  const carts = new SqliteShoppingCartRepository(database);
  const orders = new SqliteOrderRepository(database);
  const menuReadModel = new SqliteMenuReadModelStore(database);
  const cartReadModels = new SqliteShoppingCartReadModelStore(database);
  const orderStatuses = new SqliteOrderStatusReadModelStore(database);
  return {
    bus,
    menus,
    carts,
    orders,
    menuReadModel,
    cartReadModels,
    orderStatuses,
    menuService: new MenuService(menus, menuReadModel, transaction, bus),
    cartService: new ShoppingCartService(carts, cartReadModels, menuReadModel, transaction, bus),
    orderService: new OrderService(orders, orderStatuses, cartReadModels, transaction, bus),
  };
}

let app: ReturnType<typeof setUp>;
beforeEach(() => {
  app = setUp();
});

function putOnMenu(name: string, price: Money): PizzaId {
  unwrap(app.menuService.putPizzaOnMenu({ name, price, size: "medium" }));
  return app.menuReadModel.get().pizzas.at(-1)!.pizzaId;
}

describe("Menu Service", () => {
  test("Put Pizza on Menu stores the Menu and the Read Model, then publishes", () => {
    const pizzaId = putOnMenu("Margherita", euros(900));
    expect(app.menus.findById(MenuId.only)?.pizzas).toHaveLength(1);
    expect(app.menuReadModel.get().pizzas).toEqual([
      { pizzaId, name: "Margherita", price: euros(900), size: "medium" },
    ]);
    expect(app.bus.published.map((event) => event.type)).toEqual(["Pizza Put on Menu"]);
  });

  test("stores and publishes nothing after a Rejection", () => {
    putOnMenu("Margherita", euros(900));
    const result = app.menuService.putPizzaOnMenu({ name: "Margherita", price: euros(1), size: "medium" });
    expect(result.ok).toBe(false);
    expect(app.menuReadModel.get().pizzas).toHaveLength(1);
    expect(app.bus.published).toHaveLength(1);
  });
});

describe("Shopping Cart Service", () => {
  test("Add Pizza to Shopping Cart creates the cart, then changes it", () => {
    const pizzaId = putOnMenu("Margherita", euros(900));
    unwrap(app.cartService.addPizzaToShoppingCart({ shoppingCartId: cartId, pizzaId, quantity: 1 }));
    unwrap(app.cartService.addPizzaToShoppingCart({ shoppingCartId: cartId, pizzaId, quantity: 2 }));
    expect(app.carts.findById(cartId)?.lineItems).toEqual([unwrap(LineItem.create(pizzaId, 3))]);
    expect(app.cartReadModels.find(cartId)?.total).toEqual(euros(2700));
    expect(app.bus.published.map((event) => event.type)).toEqual(["Pizza Put on Menu", "Pizza Added", "Pizza Added"]);
  });

  test("stores and publishes nothing for a pizza that is not on the Menu", () => {
    const add = () =>
      app.cartService.addPizzaToShoppingCart({ shoppingCartId: cartId, pizzaId: margherita, quantity: 1 });
    expect(add).toThrow(NotDescribed);
    expect(app.carts.findById(cartId)).toBeUndefined();
    expect(app.bus.published).toEqual([]);
  });
});

describe("Order Service", () => {
  function placeOrder(): { orderId: OrderId; pizzaIds: PizzaId[] } {
    const pizzaIds = [putOnMenu("Margherita", euros(900)), putOnMenu("Funghi", euros(1000))];
    for (const pizzaId of pizzaIds) {
      unwrap(app.cartService.addPizzaToShoppingCart({ shoppingCartId: cartId, pizzaId, quantity: 2 }));
    }
    const orderId = unwrap(app.orderService.placeOrder({ shoppingCartId: cartId, deliveryAddress: address }));
    return { orderId, pizzaIds };
  }

  test("Place Order creates an Order from the Shopping Cart and results in its ID", () => {
    const { orderId, pizzaIds } = placeOrder();
    const order = app.orders.findById(orderId);
    expect(order?.lines.map((line) => line.pizzaId)).toEqual(pizzaIds);
    expect(order?.deliveryAddress).toEqual(address);
    expect(app.orderStatuses.find(orderId)).toEqual({ orderId, status: "placed" });
    expect(app.bus.published.at(-1)?.type).toBe("Order Placed");
  });

  test("Place Order doesn't find an unknown Shopping Cart", () => {
    expect(app.orderService.placeOrder({ shoppingCartId: cartId, deliveryAddress: address })).toEqual(
      notFound("Shopping Cart"),
    );
  });

  test("Record Baked Pizza sets the status to baked with the last pizza", () => {
    const { orderId, pizzaIds } = placeOrder();
    unwrap(app.orderService.recordBakedPizza({ orderId, pizzaId: pizzaIds[0]! }));
    expect(app.orders.findById(orderId)?.lines.map((line) => line.baked)).toEqual([true, false]);
    expect(app.orderStatuses.find(orderId)?.status).toBe("placed");
    expect(app.bus.published.at(-1)?.type).toBe("Order Placed");

    unwrap(app.orderService.recordBakedPizza({ orderId, pizzaId: pizzaIds[1]! }));
    expect(app.orderStatuses.find(orderId)?.status).toBe("baked");
    expect(app.bus.published.at(-1)).toEqual({ type: "Order Baked", orderId } as never);
  });

  test("Record Baked Pizza doesn't find an unknown Order", () => {
    const command = { orderId: new OrderId("unknown"), pizzaId: margherita };
    expect(app.orderService.recordBakedPizza(command)).toEqual(notFound("Order"));
  });
});

describe("Policies", () => {
  const orderId = new OrderId("order");

  test("Bake Every Ordered Pizza issues one Bake Pizza for each line", () => {
    const issued: BakePizza[] = [];
    new BakeEveryOrderedPizzaService({ bakePizza: (command) => void issued.push(command) }).onOrderPlaced({
      type: "Order Placed",
      orderId,
      lines: [
        { pizzaId: margherita, quantity: 2 },
        { pizzaId: funghi, quantity: 1 },
      ],
      deliveryAddress: address,
    });
    expect(issued).toEqual([
      { orderId, pizzaId: margherita, quantity: 2 },
      { orderId, pizzaId: funghi, quantity: 1 },
    ]);
  });

  test("Record Every Baked Pizza issues Record Baked Pizza for the same Order and pizza", () => {
    const issued: RecordBakedPizza[] = [];
    const log = new RecordingLog();
    const recordBakedPizza = (command: RecordBakedPizza) => {
      issued.push(command);
      return ok(undefined);
    };
    new RecordEveryBakedPizzaService({ recordBakedPizza }, log).onPizzaBaked({
      type: "Pizza Baked",
      orderId,
      pizzaId: margherita,
    });
    expect(issued).toEqual([{ orderId, pizzaId: margherita }]);
    expect(log.errors).toEqual([]);
  });

  test("Record Every Baked Pizza only logs a Rejection", () => {
    const log = new RecordingLog();
    new RecordEveryBakedPizzaService({ recordBakedPizza: () => notFound("Order") }, log).onPizzaBaked({
      type: "Pizza Baked",
      orderId,
      pizzaId: margherita,
    });
    expect(log.errors).toHaveLength(1);
  });
});

describe("Projections", () => {
  const onMenu = (pizzaId: PizzaId, price: Money) => ({ pizzaId, name: pizzaId.value, price, size: "small" as const });
  const added = (pizzaId: PizzaId, quantity: number) => ({
    type: "Pizza Added" as const,
    shoppingCartId: cartId,
    pizzaId,
    quantity,
  });

  test("Menu on Pizza Put on Menu", () => {
    const pizza = onMenu(margherita, euros(900));
    expect(projectPizzaPutOnMenu({ pizzas: [] }, { type: "Pizza Put on Menu", ...pizza })).toEqual({
      pizzas: [pizza],
    });
  });

  test("Shopping Cart on Pizza Added", () => {
    const menu = { pizzas: [onMenu(margherita, euros(900)), onMenu(funghi, euros(1000))] };
    const first = projectPizzaAdded(undefined, added(margherita, 1), menu);
    const second = projectPizzaAdded(first, added(funghi, 1), menu);
    const third = projectPizzaAdded(second, added(margherita, 2), menu);
    expect(third.lines.map((line) => [line.pizzaId.value, line.quantity])).toEqual([
      ["margherita", 3],
      ["funghi", 1],
    ]);
    expect(third.total).toEqual(euros(3700));
  });

  test("Shopping Cart: a total over several currencies is not described", () => {
    const menu = { pizzas: [onMenu(margherita, euros(900)), onMenu(funghi, unwrap(Money.create(1000, "CHF")))] };
    const cart = projectPizzaAdded(undefined, added(margherita, 1), menu);
    expect(() => projectPizzaAdded(cart, added(funghi, 1), menu)).toThrow(NotDescribed);
  });

  test("Order Status on Order Placed and on Order Baked", () => {
    const orderId = new OrderId("order");
    const lines = [{ pizzaId: margherita, quantity: 1 }];
    expect(projectOrderPlaced({ type: "Order Placed", orderId, lines, deliveryAddress: address })).toEqual({
      orderId,
      status: "placed",
    });
    expect(projectOrderBaked({ type: "Order Baked", orderId })).toEqual({ orderId, status: "baked" });
  });
});
