import { describe, expect, test } from "bun:test";
import { Menu } from "../src/modules/menu/domain/menu";
import { PizzaId } from "../src/modules/menu/domain/pizza";
import { Order } from "../src/modules/order/domain/order";
import { LineItem } from "../src/modules/shopping-cart/domain/line-item";
import { ShoppingCart, ShoppingCartId } from "../src/modules/shopping-cart/domain/shopping-cart";
import { Money } from "../src/shared/money";
import { NotDescribed } from "../src/shared/not-described";
import { unwrap } from "../src/shared/result";

const euros = (cents: number) => unwrap(Money.create(cents, "EUR"));
const margherita = new PizzaId("margherita");
const funghi = new PizzaId("funghi");
const cartId = new ShoppingCartId("cart");
const address = { street: "Main Street 1", postalCode: "12345", city: "Berlin" };

describe("Menu", () => {
  test("puts a pizza on the Menu and hands over the event with the new pizza ID", () => {
    const { value, events } = unwrap(Menu.empty().putPizzaOnMenu("Margherita", euros(800), "small"));
    expect(value.pizzas).toHaveLength(1);
    expect(events).toEqual([
      {
        type: "Pizza Put on Menu",
        pizzaId: value.pizzas[0]!.pizzaId,
        name: "Margherita",
        price: euros(800),
        size: "small",
      },
    ]);
  });

  test("rejects the same name and size, but not the same name in another size", () => {
    const menu = unwrap(Menu.empty().putPizzaOnMenu("Margherita", euros(800), "small")).value;
    expect(menu.putPizzaOnMenu("Margherita", euros(900), "small")).toMatchObject({
      ok: false,
      failure: { kind: "rejection", name: "Pizza Already on Menu" },
    });
    expect(menu.putPizzaOnMenu("Margherita", euros(900), "large").ok).toBe(true);
    expect(menu.pizzas).toHaveLength(1);
  });
});

describe("Line Item", () => {
  test("increases the quantity in a new Line Item", () => {
    const item = unwrap(LineItem.create(margherita, 2));
    expect(item.increaseQuantity(3)).toMatchObject({ pizzaId: margherita, quantity: 5 });
    expect(item.quantity).toBe(2);
  });

  test("a quantity below 1 is invalid data", () => {
    expect(LineItem.create(margherita, 0)).toMatchObject({ ok: false, failure: { kind: "invalid data" } });
  });
});

describe("Shopping Cart", () => {
  test("adds a new Line Item", () => {
    const { value, events } = unwrap(ShoppingCart.empty(cartId).addPizza(margherita, 2));
    expect(value.lineItems).toEqual([unwrap(LineItem.create(margherita, 2))]);
    expect(events).toEqual([{ type: "Pizza Added", shoppingCartId: cartId, pizzaId: margherita, quantity: 2 }]);
  });

  test("increases the existing Line Item, and the event has only the added quantity", () => {
    const cart = unwrap(ShoppingCart.empty(cartId).addPizza(margherita, 2)).value;
    const { value, events } = unwrap(cart.addPizza(margherita, 3));
    expect(value.lineItems).toEqual([unwrap(LineItem.create(margherita, 5))]);
    expect(events[0]!.quantity).toBe(3);
  });

  test("holds 20 pizzas in all Line Items together, but not 21", () => {
    const cart = unwrap(ShoppingCart.empty(cartId).addPizza(margherita, 12)).value;
    expect(cart.addPizza(funghi, 8).ok).toBe(true);
    const cartFull = { ok: false, failure: { kind: "rejection", name: "Cart Full" } };
    expect(cart.addPizza(funghi, 9)).toMatchObject(cartFull);
    expect(cart.addPizza(margherita, 9)).toMatchObject(cartFull);
    expect(cart.addPizza(margherita, Number.MAX_SAFE_INTEGER)).toMatchObject(cartFull);
  });

  test("can't have two Line Items for one pizza", () => {
    const item = unwrap(LineItem.create(margherita, 1));
    expect(ShoppingCart.create(cartId, [item, item])).toMatchObject({
      ok: false,
      failure: { kind: "rejection", name: "Pizza Already in Cart" },
    });
  });
});

describe("Order", () => {
  const lines = [
    { pizzaId: margherita, quantity: 2 },
    { pizzaId: funghi, quantity: 1 },
  ];

  test("takes over the lines, none of them baked", () => {
    const { value, events } = unwrap(Order.placeOrder(lines, address));
    expect(value.lines.map((line) => line.baked)).toEqual([false, false]);
    expect(events).toEqual([{ type: "Order Placed", orderId: value.id, lines, deliveryAddress: address }]);
  });

  test("is rejected without lines; the Rejection has no name yet (m7/k2/aggregate)", () => {
    expect(Order.placeOrder([], address)).toMatchObject({
      ok: false,
      failure: { kind: "rejection", name: undefined, rule: "An Order has at least one Order Line." },
    });
  });

  test("hands over Order Baked only when all lines are baked", () => {
    const placed = unwrap(Order.placeOrder(lines, address)).value;
    const first = unwrap(placed.recordBakedPizza(margherita));
    expect(first.value.lines.map((line) => line.baked)).toEqual([true, false]);
    expect(first.events).toEqual([]);
    const second = unwrap(first.value.recordBakedPizza(funghi));
    expect(second.events).toEqual([{ type: "Order Baked", orderId: placed.id }]);
  });

  test("a pizza that isn't in the Order is not described", () => {
    const placed = unwrap(Order.placeOrder(lines, address)).value;
    expect(() => placed.recordBakedPizza(new PizzaId("other"))).toThrow(NotDescribed);
  });
});
