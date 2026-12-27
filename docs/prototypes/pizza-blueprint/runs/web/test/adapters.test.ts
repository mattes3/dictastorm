import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InProcessEventBus } from "../src/adapters/messaging/in-process-event-bus.ts";
import { subscribeBakeEveryOrderedPizza } from "../src/adapters/messaging/order-placed-subscription.ts";
import { DeliveryEventAdapter, Outbox, OutboxKitchenGateway } from "../src/adapters/messaging/outbox.ts";
import { openDatabase, SqliteTransaction } from "../src/adapters/sqlite/database.ts";
import {
  SqliteMenuReadModelStore,
  SqliteOrderStatusStore,
  SqliteShoppingCartReadModelStore,
} from "../src/adapters/sqlite/read-models.ts";
import {
  SqliteMenuRepository,
  SqliteOrderRepository,
  SqliteShoppingCartRepository,
} from "../src/adapters/sqlite/repositories.ts";
import {
  BakeEveryOrderedPizzaService,
  type BakePizza,
} from "../src/modules/bake-every-ordered-pizza/application/bake-every-ordered-pizza-service.ts";
import { Menu, MenuId } from "../src/modules/menu/domain/menu.ts";
import { Pizza, PizzaId } from "../src/modules/menu/domain/pizza.ts";
import { Order, OrderId, OrderLine, type OrderPlaced } from "../src/modules/order/domain/order.ts";
import { LineItem } from "../src/modules/shopping-cart/domain/line-item.ts";
import { ShoppingCart, ShoppingCartId } from "../src/modules/shopping-cart/domain/shopping-cart.ts";
import { Money } from "../src/shared/domain/money.ts";

const margherita = new PizzaId("margherita");
const salami = new PizzaId("salami");
const price = new Money(850, "EUR");
const orderPlaced: OrderPlaced = {
  type: "Order Placed",
  orderId: new OrderId("o1"),
  lines: [
    { pizzaId: margherita, quantity: 2 },
    { pizzaId: salami, quantity: 1 },
  ],
  deliveryAddress: { street: "Main Street 1", postalCode: "12345", city: "Berlin" },
};

let database: Database;
let folder: string;

beforeEach(() => {
  database = openDatabase(":memory:");
  folder = mkdtempSync(join(tmpdir(), "pizza-"));
});

afterEach(() => {
  database.close();
  rmSync(folder, { recursive: true });
});

function linesOf(file: string): unknown[] {
  return readFileSync(join(folder, file), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));
}

describe("repositories", () => {
  test("Menu Repository", () => {
    const repository = new SqliteMenuRepository(database);
    const id = MenuId.theOnlyOne;
    expect(repository.findById(id)).toBeUndefined();
    repository.add(new Menu(id, []));
    const menu = new Menu(id, [new Pizza(salami, "Salami", price, "large")]);
    repository.add(menu);
    expect(repository.findById(id)).toEqual(menu);
    repository.remove(id);
    repository.remove(id);
    expect(repository.findById(id)).toBeUndefined();
  });

  test("Shopping Cart Repository", () => {
    const repository = new SqliteShoppingCartRepository(database);
    const id = new ShoppingCartId("c1");
    expect(repository.findById(id)).toBeUndefined();
    repository.add(new ShoppingCart(id, []));
    const cart = new ShoppingCart(id, [new LineItem(salami, 3)]);
    repository.add(cart);
    expect(repository.findById(id)).toEqual(cart);
    repository.remove(id);
    repository.remove(id);
    expect(repository.findById(id)).toBeUndefined();
  });

  test("Order Repository", () => {
    const repository = new SqliteOrderRepository(database);
    const id = new OrderId("o1");
    expect(repository.findById(id)).toBeUndefined();
    const order = new Order(id, [new OrderLine(salami, 3)], orderPlaced.deliveryAddress);
    repository.add(order);
    repository.add(order);
    expect(repository.findById(id)).toEqual(order);
    repository.remove(id);
    repository.remove(id);
    expect(repository.findById(id)).toBeUndefined();
  });

  test("a transaction that throws stores nothing", () => {
    const repository = new SqliteMenuRepository(database);
    expect(() =>
      new SqliteTransaction(database).run(() => {
        repository.add(new Menu(MenuId.theOnlyOne, []));
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(repository.findById(MenuId.theOnlyOne)).toBeUndefined();
  });
});

describe("Read Model stores", () => {
  test("Menu", () => {
    const store = new SqliteMenuReadModelStore(database);
    expect(store.get()).toEqual({ pizzas: [] });
    const menu = { pizzas: [{ pizzaId: salami, name: "Salami", price, size: "large" as const }] };
    store.save(menu);
    expect(store.get()).toEqual(menu);
  });

  test("Shopping Cart", () => {
    const store = new SqliteShoppingCartReadModelStore(database);
    const id = new ShoppingCartId("c1");
    expect(store.find(id)).toBeUndefined();
    const cart = { lines: [new LineItem(salami, 2)], total: new Money(1700, "EUR") };
    store.save(id, cart);
    expect(store.find(id)).toEqual(cart);
  });

  test("Order Status", () => {
    const store = new SqliteOrderStatusStore(database);
    const orderId = new OrderId("o1");
    expect(store.find(orderId)).toBeUndefined();
    const status = { orderId, status: "placed" as const, notYetBaked: [salami] };
    store.save(status);
    expect(store.find(orderId)).toEqual(status);
  });
});

describe("messaging", () => {
  test("the Kitchen Gateway writes one line per Bake Pizza", () => {
    const kitchen = new OutboxKitchenGateway(new Outbox(folder));
    kitchen.bakePizza({ orderId: orderPlaced.orderId, pizzaId: salami, quantity: 2 });
    kitchen.bakePizza({ orderId: orderPlaced.orderId, pizzaId: margherita, quantity: 1 });
    expect(linesOf("kitchen.jsonl")).toEqual([
      { type: "Bake Pizza", orderId: "o1", pizzaId: "salami", quantity: 2 },
      { type: "Bake Pizza", orderId: "o1", pizzaId: "margherita", quantity: 1 },
    ]);
  });

  test("the Outbound Event Adapter writes Order Placed for Delivery", () => {
    new DeliveryEventAdapter(new Outbox(folder)).onOrderPlaced(orderPlaced);
    expect(linesOf("delivery.jsonl")).toEqual([
      {
        type: "Order Placed",
        orderId: "o1",
        lines: [
          { pizzaId: "margherita", quantity: 2 },
          { pizzaId: "salami", quantity: 1 },
        ],
        deliveryAddress: { street: "Main Street 1", postalCode: "12345", city: "Berlin" },
      },
    ]);
  });

  test("the event subscription calls On Order Placed, which issues one Bake Pizza per line", () => {
    const issued: BakePizza[] = [];
    const bus = new InProcessEventBus();
    subscribeBakeEveryOrderedPizza(
      bus,
      new BakeEveryOrderedPizzaService({ bakePizza: (command) => void issued.push(command) }),
    );
    bus.publish(orderPlaced);
    expect(issued).toEqual([
      { orderId: orderPlaced.orderId, pizzaId: margherita, quantity: 2 },
      { orderId: orderPlaced.orderId, pizzaId: salami, quantity: 1 },
    ]);
  });

  test("a subscriber that fails is logged and doesn't stop the others", () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    const bus = new InProcessEventBus();
    let reached = false;
    bus.subscribe("Order Placed", () => {
      throw new Error("boom");
    });
    bus.subscribe("Order Placed", () => {
      reached = true;
    });
    bus.publish(orderPlaced);
    expect(reached).toBe(true);
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
