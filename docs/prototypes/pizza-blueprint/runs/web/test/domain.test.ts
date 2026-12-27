import { describe, expect, test } from "bun:test";
import { Menu, MenuId } from "../src/modules/menu/domain/menu.ts";
import { Pizza, PizzaId } from "../src/modules/menu/domain/pizza.ts";
import { Order, OrderId, OrderLine } from "../src/modules/order/domain/order.ts";
import { LineItem } from "../src/modules/shopping-cart/domain/line-item.ts";
import { ShoppingCart, ShoppingCartId } from "../src/modules/shopping-cart/domain/shopping-cart.ts";
import { InvariantViolated, NotDescribed } from "../src/shared/domain/errors.ts";
import { Money } from "../src/shared/domain/money.ts";

const margherita = new PizzaId("margherita");
const salami = new PizzaId("salami");
const price = new Money(850, "EUR");
const address = { street: "Main Street 1", postalCode: "12345", city: "Berlin" };

function accepted<T>(outcome: { ok: true; value: T } | { ok: false; rejection: unknown }): T {
  if (!outcome.ok) throw new Error(`Unexpected: ${JSON.stringify(outcome.rejection)}`);
  return outcome.value;
}

describe("Menu", () => {
  const empty = new Menu(MenuId.theOnlyOne, []);

  test("Put Pizza on Menu adds the pizza and hands over the event", () => {
    const { value, events } = accepted(empty.putPizzaOnMenu({ name: "Margherita", price, size: "small" }));
    const [pizza] = value.pizzas;
    expect(value.pizzas).toHaveLength(1);
    expect(pizza).toMatchObject({ name: "Margherita", price, size: "small" });
    expect(events).toEqual([
      { type: "Pizza Put on Menu", pizzaId: pizza!.id, name: "Margherita", price, size: "small" },
    ]);
    expect(empty.pizzas).toHaveLength(0);
  });

  test("the same name in another size is another pizza", () => {
    const { value } = accepted(empty.putPizzaOnMenu({ name: "Margherita", price, size: "small" }));
    expect(accepted(value.putPizzaOnMenu({ name: "Margherita", price, size: "large" })).value.pizzas).toHaveLength(2);
  });

  test("the same name and size is not described", () => {
    const { value } = accepted(empty.putPizzaOnMenu({ name: "Margherita", price, size: "small" }));
    expect(() => value.putPizzaOnMenu({ name: "Margherita", price, size: "small" })).toThrow(NotDescribed);
  });

  test("no two pizzas have the same name and size", () => {
    const pizzas = [margherita, salami].map((id) => new Pizza(id, "Same", price, "small"));
    expect(() => new Menu(MenuId.theOnlyOne, pizzas)).toThrow(InvariantViolated);
  });
});

describe("Shopping Cart", () => {
  const id = new ShoppingCartId("cart");
  const empty = new ShoppingCart(id, []);

  test("Add Pizza adds a new Line Item", () => {
    const { value, events } = accepted(empty.addPizza({ pizzaId: margherita, quantity: 2 }));
    expect(value.lineItems).toEqual([new LineItem(margherita, 2)]);
    expect(events).toEqual([{ type: "Pizza Added", shoppingCartId: id, pizzaId: margherita, quantity: 2 }]);
  });

  test("Add Pizza replaces the Line Item of the same pizza, and the event has the added quantity", () => {
    const cart = new ShoppingCart(id, [new LineItem(margherita, 2), new LineItem(salami, 1)]);
    const { value, events } = accepted(cart.addPizza({ pizzaId: margherita, quantity: 3 }));
    expect(value.lineItems).toEqual([new LineItem(margherita, 5), new LineItem(salami, 1)]);
    expect(events[0]!.quantity).toBe(3);
  });

  test("20 pizzas fit, all Line Items together; 21 are Cart Full", () => {
    const cart = new ShoppingCart(id, [new LineItem(margherita, 15)]);
    expect(cart.addPizza({ pizzaId: salami, quantity: 5 }).ok).toBe(true);
    const full = { ok: false, rejection: { kind: "rejection", name: "Cart Full" } } as const;
    expect(cart.addPizza({ pizzaId: salami, quantity: 6 })).toEqual(full);
    expect(cart.addPizza({ pizzaId: margherita, quantity: 6 })).toEqual(full);
  });

  test("the Invariants hold", () => {
    expect(() => new ShoppingCart(id, [new LineItem(salami, 1), new LineItem(salami, 1)])).toThrow(InvariantViolated);
    expect(() => new ShoppingCart(id, [new LineItem(salami, 21)])).toThrow(InvariantViolated);
  });

  test("Increase Quantity returns a new Line Item", () => {
    const item = new LineItem(salami, 1);
    expect(item.increaseQuantity(2)).toEqual(new LineItem(salami, 3));
    expect(item.quantity).toBe(1);
  });

  test("a quantity is at least 1", () => {
    expect(() => new LineItem(salami, 0)).toThrow(InvariantViolated);
    expect(() => new LineItem(salami, 3).increaseQuantity(-1)).toThrow(InvariantViolated);
  });
});

describe("Order", () => {
  test("Place Order creates an Order and hands over the event", () => {
    const { value, events } = accepted(
      Order.placeOrder({ lines: [new OrderLine(salami, 2)], deliveryAddress: address }),
    );
    expect(value.lines).toEqual([new OrderLine(salami, 2)]);
    expect(value.deliveryAddress).toEqual(address);
    expect(events).toEqual([
      {
        type: "Order Placed",
        orderId: value.id,
        lines: [{ pizzaId: salami, quantity: 2 }],
        deliveryAddress: address,
      },
    ]);
  });

  test("an Order has at least one Order Line", () => {
    expect(() => new Order(new OrderId("o"), [], address)).toThrow(InvariantViolated);
  });
});
