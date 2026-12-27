import { describe, expect, test } from "bun:test";
import { Menu } from "../src/modules/menu/domain/menu.ts";
import { PizzaId } from "../src/modules/menu/domain/pizza.ts";
import { OrderId } from "../src/modules/order/domain/order-id.ts";
import { OrderLine } from "../src/modules/order/domain/order-line.ts";
import { Order } from "../src/modules/order/domain/order.ts";
import { LineItem } from "../src/modules/shopping-cart/domain/line-item.ts";
import { ShoppingCartId } from "../src/modules/shopping-cart/domain/shopping-cart-id.ts";
import { ShoppingCart } from "../src/modules/shopping-cart/domain/shopping-cart.ts";
import { Money } from "../src/shared/money.ts";
import { NotDescribed } from "../src/shared/not-described.ts";
import { unwrap } from "../src/shared/result.ts";
import { euros } from "./support.ts";

const margherita = new PizzaId("margherita");
const funghi = new PizzaId("funghi");
const address = { street: "Main Street 1", postalCode: "12345", city: "Springfield" };

describe("Money", () => {
  test("is a whole number of cents and a currency code", () => {
    expect(Money.create(1.5, "EUR")).toMatchObject({ ok: false, rejection: { kind: "invalid data" } });
    expect(Money.create(100, "euro")).toMatchObject({ ok: false, rejection: { kind: "invalid data" } });
    expect(euros(100).times(3).plus(euros(50))).toEqual(euros(350));
  });
});

describe("Menu", () => {
  test("Put Pizza on Menu adds the pizza and hands over Pizza Put on Menu", () => {
    const menu = Menu.empty();
    const { events } = unwrap(menu.putPizzaOnMenu("Margherita", euros(900), "small"));
    expect(menu.pizzas).toHaveLength(1);
    const { id, name, price, size } = menu.pizzas[0]!;
    expect({ name, price, size }).toEqual({ name: "Margherita", price: euros(900), size: "small" });
    expect(events).toEqual([{ type: "Pizza Put on Menu", pizzaId: id, name, price, size }]);
  });

  test("rejects a second pizza with the same name and size, but not another size", () => {
    const menu = Menu.empty();
    unwrap(menu.putPizzaOnMenu("Margherita", euros(900), "small"));
    unwrap(menu.putPizzaOnMenu("Margherita", euros(1200), "large"));
    expect(menu.putPizzaOnMenu("Margherita", euros(1000), "small")).toEqual({
      ok: false,
      rejection: { kind: "rejection", name: "Pizza Already on Menu" },
    });
    expect(menu.pizzas).toHaveLength(2);
  });
});

describe("Line Item", () => {
  test("Increase Quantity results in a new Line Item", () => {
    const item = unwrap(LineItem.create(margherita, 2));
    expect(unwrap(item.increaseQuantity(3)).quantity).toBe(5);
    expect(item.quantity).toBe(2);
  });

  test("has a quantity of at least 1", () => {
    for (const quantity of [0, -1, 1.5]) {
      expect(LineItem.create(margherita, quantity)).toMatchObject({ ok: false, rejection: { kind: "invalid data" } });
    }
  });
});

describe("Shopping Cart", () => {
  const id = new ShoppingCartId("cart");

  test("Add Pizza adds a Line Item and hands over Pizza Added", () => {
    const cart = ShoppingCart.empty(id);
    const { events } = unwrap(cart.addPizza(margherita, 2));
    expect(cart.lineItems).toEqual([unwrap(LineItem.create(margherita, 2))]);
    expect(events).toEqual([{ type: "Pizza Added", shoppingCartId: id, pizzaId: margherita, quantity: 2 }]);
  });

  test("Add Pizza increases the quantity of an existing Line Item", () => {
    const cart = ShoppingCart.empty(id);
    unwrap(cart.addPizza(margherita, 2));
    unwrap(cart.addPizza(funghi, 1));
    const { events } = unwrap(cart.addPizza(margherita, 3));
    expect(cart.lineItems.map((item) => [item.pizzaId.value, item.quantity])).toEqual([
      ["margherita", 5],
      ["funghi", 1],
    ]);
    expect(events[0]?.quantity).toBe(3);
  });

  test("holds 20 pizzas in total, but not 21", () => {
    const cart = ShoppingCart.empty(id);
    unwrap(cart.addPizza(margherita, 15));
    unwrap(cart.addPizza(funghi, 5));
    for (const pizza of [margherita, new PizzaId("salami")]) {
      expect(cart.addPizza(pizza, 1)).toEqual({ ok: false, rejection: { kind: "rejection", name: "Cart Full" } });
    }
    expect(cart.lineItems.map((item) => item.quantity)).toEqual([15, 5]);
  });

  test("never has two Line Items for one pizza", () => {
    const item = unwrap(LineItem.create(margherita, 1));
    expect(() => ShoppingCart.restore(id, [item, item])).toThrow("Pizza Already in Cart");
  });
});

describe("Order", () => {
  test("Place Order takes over the lines, none of them baked", () => {
    const { value: order, events } = unwrap(Order.placeOrder([{ pizzaId: margherita, quantity: 2 }], address));
    expect(order.lines).toEqual([new OrderLine(margherita, 2, false)]);
    expect(events).toEqual([
      {
        type: "Order Placed",
        orderId: order.id,
        lines: [{ pizzaId: margherita, quantity: 2 }],
        deliveryAddress: address,
      },
    ]);
  });

  test("Place Order rejects an Order without lines, with a Rejection that has no name yet", () => {
    expect(Order.placeOrder([], address)).toMatchObject({
      ok: false,
      rejection: { kind: "unnamed rejection", elementId: "m7/k2/aggregate" },
    });
  });

  test("Record Baked Pizza hands over Order Baked only once all lines are baked", () => {
    const id = new OrderId("order");
    const order = Order.restore(
      id,
      [new OrderLine(margherita, 2, false), new OrderLine(funghi, 1, false)],
      address,
    );
    expect(unwrap(order.recordBakedPizza(margherita)).events).toEqual([]);
    expect(order.lines.map((line) => line.baked)).toEqual([true, false]);
    expect(unwrap(order.recordBakedPizza(funghi)).events).toEqual([{ type: "Order Baked", orderId: id }]);
  });

  test("Record Baked Pizza is not described for a pizza without an Order Line", () => {
    const order = Order.restore(new OrderId("order"), [new OrderLine(margherita, 1, false)], address);
    expect(() => order.recordBakedPizza(funghi)).toThrow(NotDescribed);
  });
});
