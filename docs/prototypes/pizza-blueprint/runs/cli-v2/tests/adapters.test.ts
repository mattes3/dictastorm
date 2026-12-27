import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InProcessEventBus } from "../src/adapters/events/event-bus";
import { subscribeToOrderPlaced } from "../src/adapters/events/order-placed-subscription";
import { OrderPlacedToDelivery } from "../src/adapters/outbox/order-placed-to-delivery";
import { Outbox } from "../src/adapters/outbox/outbox";
import { OutboxKitchen } from "../src/adapters/outbox/outbox-kitchen";
import { openDatabase, SqliteTransaction } from "../src/adapters/sqlite/database";
import { SqliteMenuReadModelStore, SqliteMenuRepository } from "../src/adapters/sqlite/menu";
import { SqliteOrderRepository, SqliteOrderStatusReadModelStore } from "../src/adapters/sqlite/order";
import { SqliteShoppingCartReadModelStore, SqliteShoppingCartRepository } from "../src/adapters/sqlite/shopping-cart";
import { Menu, MenuId } from "../src/modules/menu/domain/menu";
import { PizzaId } from "../src/modules/menu/domain/pizza";
import type { OrderPlaced } from "../src/modules/order/domain/events";
import { Order, OrderId } from "../src/modules/order/domain/order";
import { LineItem } from "../src/modules/shopping-cart/domain/line-item";
import { ShoppingCart, ShoppingCartId } from "../src/modules/shopping-cart/domain/shopping-cart";
import { Money } from "../src/shared/money";
import { unwrap } from "../src/shared/result";

const price = unwrap(Money.create(800, "EUR"));
const pizzaId = new PizzaId("margherita");
const cartId = new ShoppingCartId("cart");
const deliveryAddress = { street: "Main Street 1", postalCode: "12345", city: "Berlin" };
const orderPlaced: OrderPlaced = {
  type: "Order Placed",
  orderId: new OrderId("order"),
  lines: [{ pizzaId, quantity: 2 }],
  deliveryAddress,
};

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "pizza-"));
});
afterEach(() => {
  rmSync(directory, { recursive: true });
});

const readLines = (file: string): unknown[] =>
  readFileSync(join(directory, file), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));

describe("repository adapters", () => {
  test("Menu: add, find, replace, remove", () => {
    const repository = new SqliteMenuRepository(openDatabase(":memory:"));
    expect(repository.findById(MenuId.only)).toBeUndefined();
    const one = unwrap(Menu.empty().putPizzaOnMenu("Margherita", price, "small")).value;
    repository.add(one);
    expect(repository.findById(MenuId.only)).toEqual(one);
    const two = unwrap(one.putPizzaOnMenu("Margherita", price, "large")).value;
    repository.add(two);
    expect(repository.findById(MenuId.only)).toEqual(two);
    repository.remove(MenuId.only);
    repository.remove(MenuId.only);
    expect(repository.findById(MenuId.only)).toBeUndefined();
  });

  test("Shopping Cart: add, find, replace, remove", () => {
    const repository = new SqliteShoppingCartRepository(openDatabase(":memory:"));
    expect(repository.findById(cartId)).toBeUndefined();
    const one = unwrap(ShoppingCart.empty(cartId).addPizza(pizzaId, 2)).value;
    repository.add(one);
    expect(repository.findById(cartId)).toEqual(one);
    const two = unwrap(one.addPizza(pizzaId, 1)).value;
    repository.add(two);
    expect(repository.findById(cartId)).toEqual(two);
    repository.remove(cartId);
    repository.remove(cartId);
    expect(repository.findById(cartId)).toBeUndefined();
  });

  test("Order: add, find, replace, remove", () => {
    const repository = new SqliteOrderRepository(openDatabase(":memory:"));
    const placed = unwrap(Order.placeOrder([{ pizzaId, quantity: 2 }], deliveryAddress)).value;
    expect(repository.findById(placed.id)).toBeUndefined();
    repository.add(placed);
    expect(repository.findById(placed.id)).toEqual(placed);
    const baked = unwrap(placed.recordBakedPizza(pizzaId)).value;
    repository.add(baked);
    expect(repository.findById(placed.id)).toEqual(baked);
    repository.remove(placed.id);
    repository.remove(placed.id);
    expect(repository.findById(placed.id)).toBeUndefined();
  });
});

describe("Read Model stores", () => {
  test("Menu is empty at first and comes back as saved", () => {
    const store = new SqliteMenuReadModelStore(openDatabase(":memory:"));
    expect(store.find()).toEqual({ pizzas: [] });
    const menu = { pizzas: [{ pizzaId, name: "Margherita", price, size: "small" as const }] };
    store.save(menu);
    expect(store.find()).toEqual(menu);
  });

  test("Shopping Cart comes back as saved", () => {
    const store = new SqliteShoppingCartReadModelStore(openDatabase(":memory:"));
    expect(store.find(cartId)).toBeUndefined();
    const cart = { lines: [unwrap(LineItem.create(pizzaId, 2))], total: price };
    store.save(cartId, cart);
    expect(store.find(cartId)).toEqual(cart);
  });

  test("Order Status comes back as saved", () => {
    const store = new SqliteOrderStatusReadModelStore(openDatabase(":memory:"));
    const status = { orderId: new OrderId("order"), status: "placed" as const };
    expect(store.find(status.orderId)).toBeUndefined();
    store.save(status);
    expect(store.find(status.orderId)).toEqual(status);
  });
});

test("a transaction that throws stores nothing", () => {
  const database = openDatabase(":memory:");
  const carts = new SqliteShoppingCartRepository(database);
  expect(() =>
    new SqliteTransaction(database).run(() => {
      carts.add(ShoppingCart.empty(cartId));
      throw new Error("broken");
    }),
  ).toThrow("broken");
  expect(carts.findById(cartId)).toBeUndefined();
});

test("the Gateway writes each Bake Pizza as a line for the Kitchen", () => {
  const kitchen = new OutboxKitchen(new Outbox(directory));
  kitchen.bakePizza({ orderId: orderPlaced.orderId, pizzaId, quantity: 2 });
  kitchen.bakePizza({ orderId: orderPlaced.orderId, pizzaId, quantity: 1 });
  expect(readLines("kitchen.jsonl")).toEqual([
    { type: "Bake Pizza", orderId: "order", pizzaId: "margherita", quantity: 2 },
    { type: "Bake Pizza", orderId: "order", pizzaId: "margherita", quantity: 1 },
  ]);
});

test("the Outbound Event Adapter writes Order Placed as a line for Delivery", () => {
  new OrderPlacedToDelivery(new Outbox(directory)).send(orderPlaced);
  expect(readLines("delivery.jsonl")).toEqual([
    { type: "Order Placed", orderId: "order", lines: [{ pizzaId: "margherita", quantity: 2 }], deliveryAddress },
  ]);
});

describe("event bus", () => {
  test("the event subscription adapter calls the Policy for Order Placed only, before publish returns", () => {
    const received: OrderPlaced[] = [];
    const bus = new InProcessEventBus();
    subscribeToOrderPlaced(bus, { onOrderPlaced: (event) => received.push(event) });
    bus.publish([orderPlaced, { type: "Order Baked", orderId: orderPlaced.orderId }]);
    expect(received).toEqual([orderPlaced]);
  });

  test("a subscriber that throws doesn't keep the event from the others", () => {
    const received: OrderPlaced[] = [];
    const bus = new InProcessEventBus();
    bus.subscribe("Order Placed", () => {
      throw new Error("broken");
    });
    bus.subscribe("Order Placed", (event) => received.push(event));
    expect(() => bus.publish([orderPlaced])).toThrow("broken");
    expect(received).toEqual([orderPlaced]);
  });
});
