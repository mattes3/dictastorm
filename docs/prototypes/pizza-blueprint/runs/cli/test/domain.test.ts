import { describe, expect, test } from "bun:test";
import { onPizzaPutOnMenu } from "../src/modules/menu/application/menu-read-model.ts";
import { Menu, THE_MENU } from "../src/modules/menu/domain/menu.ts";
import { Pizza, PizzaId } from "../src/modules/menu/domain/pizza.ts";
import { onOrderPlaced, onPizzaBaked } from "../src/modules/order/application/order-status-read-model.ts";
import type { PizzaBaked } from "../src/modules/order/domain/events.ts";
import { OrderLine } from "../src/modules/order/domain/order-line.ts";
import { Order } from "../src/modules/order/domain/order.ts";
import { onPizzaAdded } from "../src/modules/shopping-cart/application/shopping-cart-read-model.ts";
import { LineItem } from "../src/modules/shopping-cart/domain/line-item.ts";
import { ShoppingCart, ShoppingCartId } from "../src/modules/shopping-cart/domain/shopping-cart.ts";
import { InvariantViolated, NotDescribed } from "../src/shared/errors.ts";
import { Money } from "../src/shared/money.ts";
import type { Result } from "../src/shared/result.ts";

function value<T>(result: Result<T, unknown>): T {
  if (!result.ok) throw new Error(`Rejected: ${JSON.stringify(result.error)}`);
  return result.value;
}

const margherita = new PizzaId("margherita");
const funghi = new PizzaId("funghi");
const eur = (cents: number) => new Money(cents, "EUR");
const address = { street: "Main Street 1", postalCode: "12345", city: "Berlin" };

describe("Menu", () => {
  test("Put Pizza on Menu adds the pizza and hands over the event", () => {
    const { value: menu, events } = value(
      new Menu(THE_MENU).putPizzaOnMenu({ name: "Margherita", price: eur(850), size: "small" }),
    );
    expect(menu.pizzas).toHaveLength(1);
    expect(events).toEqual([
      { type: "Pizza Put on Menu", pizzaId: menu.pizzas[0]!.pizzaId, name: "Margherita", price: eur(850), size: "small" },
    ]);
    expect(Object.isFrozen(events[0])).toBe(true);
    expect(onPizzaPutOnMenu({ pizzas: [] }, events[0]!).pizzas.map((pizza) => pizza.name)).toEqual(["Margherita"]);
  });

  test("the same name in another size is fine, the same name and size isn't described", () => {
    const menu = new Menu(THE_MENU, [new Pizza(margherita, "Margherita", eur(850), "small")]);
    expect(value(menu.putPizzaOnMenu({ name: "Margherita", price: eur(950), size: "large" })).value.pizzas).toHaveLength(2);
    expect(() => menu.putPizzaOnMenu({ name: "Margherita", price: eur(900), size: "small" })).toThrow(NotDescribed);
  });

  test("Invariant: no two pizzas have the same name and size", () => {
    const pizza = (id: PizzaId) => new Pizza(id, "Margherita", eur(850), "small");
    expect(() => new Menu(THE_MENU, [pizza(margherita), pizza(funghi)])).toThrow(InvariantViolated);
  });
});

describe("Shopping Cart", () => {
  const empty = new ShoppingCart(new ShoppingCartId("cart"));

  test("Add Pizza adds a Line Item, then increases its quantity", () => {
    const first = value(empty.addPizza({ pizzaId: margherita, quantity: 2 })).value;
    const second = value(first.addPizza({ pizzaId: margherita, quantity: 3 }));
    expect(second.value.lineItems).toEqual([new LineItem(margherita, 5)]);
    expect(second.events).toEqual([
      { type: "Pizza Added", shoppingCartId: empty.id, pizzaId: margherita, quantity: 3 },
    ]);
    expect(value(second.value.addPizza({ pizzaId: funghi, quantity: 1 })).value.lineItems).toHaveLength(2);
    expect(first.lineItems).toEqual([new LineItem(margherita, 2)]);
  });

  test("20 pizzas fit, taken over all Line Items, and one more is Cart Full", () => {
    const some = value(empty.addPizza({ pizzaId: margherita, quantity: 15 })).value;
    const full = value(some.addPizza({ pizzaId: funghi, quantity: 5 })).value;
    for (const pizzaId of [margherita, new PizzaId("other")]) {
      expect(full.addPizza({ pizzaId, quantity: 1 })).toEqual({
        ok: false,
        error: { kind: "rejection", name: "Cart Full" },
      });
    }
  });

  test("Invariants of the cart", () => {
    const item = new LineItem(margherita, 1);
    expect(() => new ShoppingCart(empty.id, [item, item])).toThrow(InvariantViolated);
    expect(() => new ShoppingCart(empty.id, [new LineItem(margherita, 21)])).toThrow(InvariantViolated);
  });

  test("Increase Quantity gives a new Line Item, and the quantity is at least 1", () => {
    const item = new LineItem(margherita, 2);
    expect(item.increaseQuantity(3)).toEqual(new LineItem(margherita, 5));
    expect(item.quantity).toBe(2);
    expect(() => item.increaseQuantity(0)).toThrow(InvariantViolated);
    expect(() => new LineItem(margherita, 0)).toThrow(InvariantViolated);
  });

  test("the Projection of Pizza Added keeps lines and total", () => {
    const added = (pizzaId: PizzaId, quantity: number) =>
      ({ type: "Pizza Added", shoppingCartId: empty.id, pizzaId, quantity }) as const;
    let cart = onPizzaAdded(undefined, added(margherita, 2), eur(850));
    cart = onPizzaAdded(cart, added(funghi, 1), eur(1000));
    cart = onPizzaAdded(cart, added(margherita, 1), eur(850));
    expect(cart).toEqual({ lines: [new LineItem(margherita, 3), new LineItem(funghi, 1)], total: eur(3550) });
    expect(() => onPizzaAdded(cart, added(funghi, 1), new Money(1, "USD"))).toThrow(NotDescribed);
  });
});

describe("Order", () => {
  const lines = [new OrderLine(margherita, 2), new OrderLine(funghi, 1)];

  test("Place Order creates the Order and hands over the event", () => {
    const { value: order, events } = value(Order.placeOrder({ lines, deliveryAddress: address }));
    expect(order.lines).toEqual(lines);
    expect(events).toEqual([
      {
        type: "Order Placed",
        orderId: order.id,
        lines: [
          { pizzaId: margherita, quantity: 2 },
          { pizzaId: funghi, quantity: 1 },
        ],
        deliveryAddress: address,
      },
    ]);
  });

  test("Invariant: an Order has at least one Order Line", () => {
    expect(() => Order.placeOrder({ lines: [], deliveryAddress: address })).toThrow(InvariantViolated);
  });

  test("the status is baked only when all pizzas are baked", () => {
    const placed = value(Order.placeOrder({ lines, deliveryAddress: address })).events[0]!;
    const baked = (pizzaId: PizzaId): PizzaBaked => ({ type: "Pizza Baked", orderId: placed.orderId, pizzaId });
    let record = onOrderPlaced(placed);
    expect(record.readModel).toEqual({ orderId: placed.orderId, status: "placed" });
    record = onPizzaBaked(onPizzaBaked(record, baked(margherita)), baked(margherita));
    expect(record.readModel.status).toBe("placed");
    expect(onPizzaBaked(record, baked(funghi)).readModel.status).toBe("baked");
  });
});
