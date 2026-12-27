import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InProcessEventBus } from "../src/adapters/messaging/in-process-event-bus.ts";
import { DeliveryEventAdapter, Outbox, OutboxKitchenGateway } from "../src/adapters/messaging/outbox.ts";
import { openDatabase, SqliteTransaction } from "../src/adapters/sqlite/database.ts";
import {
  SqliteMenuRepository,
  SqliteOrderRepository,
  SqliteShoppingCartRepository,
} from "../src/adapters/sqlite/repositories.ts";
import { BakeEveryOrderedPizzaService } from "../src/modules/bake-every-ordered-pizza/application/bake-every-ordered-pizza-service.ts";
import type { BakePizza } from "../src/modules/bake-every-ordered-pizza/application/kitchen-gateway.ts";
import { Menu, THE_MENU } from "../src/modules/menu/domain/menu.ts";
import { Pizza, PizzaId } from "../src/modules/menu/domain/pizza.ts";
import type { OrderPlaced } from "../src/modules/order/domain/events.ts";
import { OrderLine } from "../src/modules/order/domain/order-line.ts";
import { Order, OrderId } from "../src/modules/order/domain/order.ts";
import { LineItem } from "../src/modules/shopping-cart/domain/line-item.ts";
import { ShoppingCart, ShoppingCartId } from "../src/modules/shopping-cart/domain/shopping-cart.ts";
import { Money } from "../src/shared/money.ts";

let folder: string;
let database: Database;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "pizza-"));
  database = openDatabase(join(folder, "test.sqlite"));
});
afterEach(() => {
  database.close();
  rmSync(folder, { recursive: true });
});

const margherita = new PizzaId("margherita");
const funghi = new PizzaId("funghi");
const orderPlaced: OrderPlaced = {
  type: "Order Placed",
  orderId: new OrderId("order"),
  lines: [
    { pizzaId: margherita, quantity: 2 },
    { pizzaId: funghi, quantity: 1 },
  ],
  deliveryAddress: { street: "Main Street 1", postalCode: "12345", city: "Berlin" },
};

const messages = (receiver: string) =>
  readFileSync(join(folder, `${receiver}.jsonl`), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));

describe("repository adapters", () => {
  test("Menu Repository", () => {
    const repository = new SqliteMenuRepository(database);
    const menu = new Menu(THE_MENU, [new Pizza(margherita, "Margherita", new Money(850, "EUR"), "small")]);
    expect(repository.findById(THE_MENU)).toBeUndefined();
    repository.add(new Menu(THE_MENU));
    repository.add(menu);
    expect(repository.findById(THE_MENU)).toStrictEqual(menu);
    repository.remove(THE_MENU);
    repository.remove(THE_MENU);
    expect(repository.findById(THE_MENU)).toBeUndefined();
  });

  test("Shopping Cart Repository", () => {
    const repository = new SqliteShoppingCartRepository(database);
    const cart = new ShoppingCart(new ShoppingCartId("cart"), [new LineItem(margherita, 2)]);
    repository.add(new ShoppingCart(cart.id));
    repository.add(cart);
    expect(repository.findById(cart.id)).toStrictEqual(cart);
    repository.remove(cart.id);
    repository.remove(cart.id);
    expect(repository.findById(cart.id)).toBeUndefined();
  });

  test("Order Repository", () => {
    const repository = new SqliteOrderRepository(database);
    const order = new Order(orderPlaced.orderId, [new OrderLine(margherita, 2)], orderPlaced.deliveryAddress);
    repository.add(new Order(order.id, [new OrderLine(funghi, 1)], order.deliveryAddress));
    repository.add(order);
    expect(repository.findById(order.id)).toStrictEqual(order);
    repository.remove(order.id);
    repository.remove(order.id);
    expect(repository.findById(order.id)).toBeUndefined();
  });

  test("a transaction that throws stores nothing", () => {
    const repository = new SqliteMenuRepository(database);
    expect(() =>
      new SqliteTransaction(database).run(() => {
        repository.add(new Menu(THE_MENU));
        throw new Error("broken");
      }),
    ).toThrow("broken");
    expect(repository.findById(THE_MENU)).toBeUndefined();
  });
});

describe("messaging adapters", () => {
  test("the Kitchen Gateway writes Bake Pizza", async () => {
    await new OutboxKitchenGateway(new Outbox(folder)).bakePizza({
      orderId: orderPlaced.orderId,
      pizzaId: margherita,
      quantity: 2,
    });
    expect(messages("kitchen")).toEqual([
      { type: "Bake Pizza", orderId: "order", pizzaId: "margherita", quantity: 2 },
    ]);
  });

  test("the Outbound Event Adapter writes Order Placed", async () => {
    await new DeliveryEventAdapter(new Outbox(folder)).orderPlaced(orderPlaced);
    expect(messages("delivery")).toEqual([JSON.parse(JSON.stringify(orderPlaced))]);
  });

  test("the event bus waits for its subscribers, and one failure doesn't stop the others", async () => {
    const bus = new InProcessEventBus();
    const seen: string[] = [];
    bus.subscribe<OrderPlaced>("Order Placed", async () => {
      throw new Error("no paper");
    });
    bus.subscribe<OrderPlaced>("Order Placed", async (event) => {
      await Bun.sleep(1);
      seen.push(event.orderId.value);
    });
    await expect(bus.publish([orderPlaced, { type: "Unheard" }])).rejects.toThrow("no paper");
    expect(seen).toEqual(["order"]);
  });
});

test("Bake Every Ordered Pizza issues one Bake Pizza for each line", async () => {
  const kitchen = { bakePizza: async (_command: BakePizza) => {} };
  const bakePizza = spyOn(kitchen, "bakePizza");
  await new BakeEveryOrderedPizzaService(kitchen).onOrderPlaced(orderPlaced);
  expect(bakePizza.mock.calls).toEqual([
    [{ orderId: orderPlaced.orderId, pizzaId: margherita, quantity: 2 }],
    [{ orderId: orderPlaced.orderId, pizzaId: funghi, quantity: 1 }],
  ]);
});
