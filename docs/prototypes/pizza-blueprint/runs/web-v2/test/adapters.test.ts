import { Database } from "bun:sqlite";
import { beforeEach, describe, expect, test } from "bun:test";
import { createRoutes } from "../src/adapters/http/routes.ts";
import { InProcessEventBus } from "../src/adapters/messaging/event-bus.ts";
import { subscribeToOrderPlaced } from "../src/adapters/messaging/order-placed-subscription.ts";
import { sendOrderPlacedToDelivery } from "../src/adapters/messaging/order-placed-to-delivery.ts";
import { OutboxKitchenGateway } from "../src/adapters/messaging/outbox-kitchen-gateway.ts";
import { Documents, SqliteTransaction } from "../src/adapters/sqlite/documents.ts";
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
import { MenuId } from "../src/modules/menu/domain/menu-id.ts";
import { Menu } from "../src/modules/menu/domain/menu.ts";
import { PizzaId } from "../src/modules/menu/domain/pizza.ts";
import { OrderId } from "../src/modules/order/domain/order-id.ts";
import type { OrderPlaced } from "../src/modules/order/domain/order-placed.ts";
import { Order } from "../src/modules/order/domain/order.ts";
import { LineItem } from "../src/modules/shopping-cart/domain/line-item.ts";
import { ShoppingCartId } from "../src/modules/shopping-cart/domain/shopping-cart-id.ts";
import { ShoppingCart } from "../src/modules/shopping-cart/domain/shopping-cart.ts";
import { reject, unwrap } from "../src/shared/result.ts";
import { asJson, euros, readLines, RecordingLog, startApp, temporaryDirectory } from "./support.ts";

const margherita = new PizzaId("margherita");
const address = { street: "Main Street 1", postalCode: "12345", city: "Springfield" };
const orderPlaced: OrderPlaced = {
  type: "Order Placed",
  orderId: new OrderId("order"),
  lines: [{ pizzaId: margherita, quantity: 2 }],
  deliveryAddress: address,
};

describe("SQLite repositories", () => {
  let database: Database;
  beforeEach(() => {
    database = new Database(":memory:");
  });

  test("Menu Repository", () => {
    const repository = new SqliteMenuRepository(database);
    expect(repository.findById(MenuId.only)).toBeUndefined();
    const menu = Menu.empty();
    unwrap(menu.putPizzaOnMenu("Margherita", euros(900), "small"));
    repository.add(menu);
    unwrap(menu.putPizzaOnMenu("Margherita", euros(1200), "large"));
    repository.add(menu);
    expect(repository.findById(MenuId.only)).toEqual(menu);
    repository.remove(MenuId.only);
    repository.remove(MenuId.only);
    expect(repository.findById(MenuId.only)).toBeUndefined();
  });

  test("Shopping Cart Repository", () => {
    const repository = new SqliteShoppingCartRepository(database);
    const cart = ShoppingCart.empty(new ShoppingCartId("cart"));
    unwrap(cart.addPizza(margherita, 1));
    repository.add(cart);
    unwrap(cart.addPizza(margherita, 1));
    repository.add(cart);
    expect(repository.findById(cart.id)).toEqual(cart);
    expect(repository.findById(new ShoppingCartId("other"))).toBeUndefined();
    repository.remove(cart.id);
    repository.remove(cart.id);
    expect(repository.findById(cart.id)).toBeUndefined();
  });

  test("Order Repository", () => {
    const repository = new SqliteOrderRepository(database);
    const { value: order } = unwrap(Order.placeOrder([{ pizzaId: margherita, quantity: 2 }], address));
    repository.add(order);
    unwrap(order.recordBakedPizza(margherita));
    repository.add(order);
    expect(repository.findById(order.id)).toEqual(order);
    repository.remove(order.id);
    repository.remove(order.id);
    expect(repository.findById(order.id)).toBeUndefined();
  });

  test("Read Model stores", () => {
    const menus = new SqliteMenuReadModelStore(database);
    expect(menus.get()).toEqual({ pizzas: [] });
    const menu = { pizzas: [{ pizzaId: margherita, name: "Margherita", price: euros(900), size: "small" as const }] };
    menus.save(menu);
    expect(menus.get()).toEqual(menu);

    const carts = new SqliteShoppingCartReadModelStore(database);
    const cartId = new ShoppingCartId("cart");
    expect(carts.find(cartId)).toBeUndefined();
    const cart = { lines: [unwrap(LineItem.create(margherita, 2))], total: euros(1800) };
    carts.save(cartId, cart);
    expect(carts.find(cartId)).toEqual(cart);

    const statuses = new SqliteOrderStatusReadModelStore(database);
    const orderId = new OrderId("order");
    expect(statuses.find(orderId)).toBeUndefined();
    statuses.save({ orderId, status: "placed" });
    statuses.save({ orderId, status: "baked" });
    expect(statuses.find(orderId)).toEqual({ orderId, status: "baked" });
  });

  test("a transaction stores nothing if it fails", () => {
    const documents = new Documents<number>(database, "numbers");
    const fail = () =>
      new SqliteTransaction(database).run(() => {
        documents.save("one", 1);
        throw new Error("failed");
      });
    expect(fail).toThrow("failed");
    expect(documents.find("one")).toBeUndefined();
  });
});

describe("messaging", () => {
  test("the event bus logs a failing subscriber and still serves the others", () => {
    const log = new RecordingLog();
    const bus = new InProcessEventBus(log);
    const received: string[] = [];
    bus.subscribe("A", () => {
      throw new Error("failed");
    });
    bus.subscribe("A", (event) => void received.push(event.type));
    bus.publish([{ type: "A" }, { type: "B" }]);
    expect(received).toEqual(["A"]);
    expect(log.errors).toHaveLength(1);
  });

  test("the subscription passes Order Placed to the Policy", () => {
    const bus = new InProcessEventBus(new RecordingLog());
    const received: OrderPlaced[] = [];
    subscribeToOrderPlaced(bus, { onOrderPlaced: (event) => void received.push(event) });
    bus.publish([orderPlaced]);
    expect(received).toEqual([orderPlaced]);
  });

  test("Order Placed goes to Delivery as a line of JSON", () => {
    const outbox = temporaryDirectory();
    const bus = new InProcessEventBus(new RecordingLog());
    sendOrderPlacedToDelivery(bus, outbox);
    bus.publish([orderPlaced, orderPlaced]);
    expect(readLines(outbox, "delivery.jsonl")).toEqual([asJson(orderPlaced), asJson(orderPlaced)]);
  });

  test("the Kitchen Gateway writes Bake Pizza as a line of JSON", () => {
    const outbox = temporaryDirectory();
    new OutboxKitchenGateway(outbox).bakePizza({ orderId: new OrderId("order"), pizzaId: margherita, quantity: 2 });
    expect(readLines(outbox, "kitchen.jsonl")).toEqual([
      { type: "Bake Pizza", orderId: "order", pizzaId: "margherita", quantity: 2 },
    ]);
  });
});

describe("HTTP", () => {
  const pizza = { name: "Margherita", price: { cents: 900, currency: "EUR" }, size: "small" };
  let app: ReturnType<typeof startApp>;
  beforeEach(() => {
    app = startApp();
  });

  async function putOnMenu(name: string): Promise<string> {
    expect((await app.post("/menu/pizzas", { ...pizza, name })).status).toBe(204);
    return (await app.get("/menu")).body.pizzas.at(-1).pizzaId;
  }

  test("from the Menu to a baked Order", async () => {
    const first = await putOnMenu("Margherita");
    const second = await putOnMenu("Funghi");

    await app.post("/shopping-carts/cart-1/pizzas", { pizzaId: first, quantity: 2 });
    const added = await app.post("/shopping-carts/cart-1/pizzas", { pizzaId: second, quantity: 1 });
    expect(added).toEqual({
      status: 200,
      body: {
        lines: [
          { pizzaId: first, quantity: 2 },
          { pizzaId: second, quantity: 1 },
        ],
        total: { cents: 2700, currency: "EUR" },
      },
    });
    expect(await app.get("/shopping-carts/cart-1")).toEqual(added);

    const placed = await app.post("/orders", { shoppingCartId: "cart-1", deliveryAddress: address });
    const orderId = placed.body.orderId;
    expect(placed).toEqual({ status: 201, body: { orderId, status: "placed" } });
    expect(readLines(app.outbox, "kitchen.jsonl")).toEqual([
      { type: "Bake Pizza", orderId, pizzaId: first, quantity: 2 },
      { type: "Bake Pizza", orderId, pizzaId: second, quantity: 1 },
    ]);
    expect(readLines(app.outbox, "delivery.jsonl")).toHaveLength(1);

    expect((await app.post("/events/pizza-baked", { orderId, pizzaId: first })).status).toBe(204);
    expect((await app.get(`/orders/${orderId}/status`)).body.status).toBe("placed");
    expect((await app.post("/events/pizza-baked", { orderId, pizzaId: second })).status).toBe(204);
    expect(await app.get(`/orders/${orderId}/status`)).toEqual({ status: 200, body: { orderId, status: "baked" } });
    expect(app.log.errors).toEqual([]);
  });

  test("GET /menu shows a Menu without pizzas", async () => {
    expect(await app.get("/menu")).toEqual({ status: 200, body: { pizzas: [] } });
  });

  test("invalid data is 400", async () => {
    const pizzaId = await putOnMenu("Margherita");
    const invalid: [string, unknown][] = [
      ["/menu/pizzas", "no JSON"],
      ["/menu/pizzas", []],
      ["/menu/pizzas", { ...pizza, name: undefined }],
      ["/menu/pizzas", { ...pizza, size: "huge" }],
      ["/menu/pizzas", { ...pizza, price: 9 }],
      ["/menu/pizzas", { ...pizza, price: { cents: 9.5, currency: "EUR" } }],
      ["/shopping-carts/c/pizzas", { quantity: 1 }],
      ["/shopping-carts/c/pizzas", { pizzaId, quantity: "1" }],
      ["/shopping-carts/c/pizzas", { pizzaId, quantity: 0 }],
      ["/orders", { shoppingCartId: "c" }],
      ["/orders", { shoppingCartId: "c", deliveryAddress: { ...address, city: undefined } }],
      ["/events/pizza-baked", { orderId: "o" }],
    ];
    for (const [path, body] of invalid) {
      expect({ path, body, answer: await app.post(path, body) }).toMatchObject({
        answer: { status: 400, body: { error: "invalid data" } },
      });
    }
  });

  test("a Rejection is 409 with its name", async () => {
    const pizzaId = await putOnMenu("Margherita");
    expect(await app.post("/menu/pizzas", pizza)).toEqual({
      status: 409,
      body: { error: "rejection", name: "Pizza Already on Menu" },
    });
    expect(await app.post("/shopping-carts/c/pizzas", { pizzaId, quantity: 21 })).toEqual({
      status: 409,
      body: { error: "rejection", name: "Cart Full" },
    });
  });

  test("a Rejection without a name is 409 with name null", async () => {
    const database = new Database(":memory:");
    const routes = createRoutes({
      menuService: { putPizzaOnMenu: () => reject({ kind: "unnamed rejection", elementId: "x", rule: "y" }) },
      shoppingCartService: { addPizzaToShoppingCart: () => reject({ kind: "unnamed rejection", elementId: "x", rule: "y" }) },
      orderService: { placeOrder: () => reject({ kind: "unnamed rejection", elementId: "x", rule: "y" }) },
      recordEveryBakedPizza: { onPizzaBaked: () => {} },
      menuReadModel: new SqliteMenuReadModelStore(database),
      shoppingCartReadModels: new SqliteShoppingCartReadModelStore(database),
      orderStatuses: new SqliteOrderStatusReadModelStore(database),
      log: new RecordingLog(),
    });
    const body = JSON.stringify({ shoppingCartId: "c", deliveryAddress: address });
    const answer = await routes.request("/orders", { method: "POST", body });
    expect(answer.status).toBe(409);
    expect(await answer.json()).toEqual({ error: "rejection", name: null });
  });

  test("not found is 404", async () => {
    expect((await app.get("/shopping-carts/unknown")).status).toBe(404);
    expect((await app.get("/orders/unknown/status")).status).toBe(404);
    expect((await app.post("/orders", { shoppingCartId: "unknown", deliveryAddress: address })).status).toBe(404);
    expect((await app.get("/unknown")).status).toBe(404);
  });

  test("a technical error is 500 without details, but logged", async () => {
    const answer = await app.post("/shopping-carts/c/pizzas", { pizzaId: "not on the menu", quantity: 1 });
    expect(answer).toEqual({ status: 500, body: { error: "technical error" } });
    expect(app.log.errors).toHaveLength(1);
    expect((await app.get("/shopping-carts/c")).status).toBe(404);
  });

  test("Pizza Baked for an unknown Order is only logged", async () => {
    expect((await app.post("/events/pizza-baked", { orderId: "unknown", pizzaId: "p" })).status).toBe(204);
    expect(app.log.errors).toHaveLength(1);
  });

  test("special wishes of any type are accepted, but not stored", async () => {
    const pizzaId = await putOnMenu("Margherita");
    for (const specialWishes of ["no onions", { onions: false }]) {
      expect((await app.post("/shopping-carts/c/pizzas", { pizzaId, quantity: 1, specialWishes })).status).toBe(200);
    }
    expect((await app.get("/shopping-carts/c")).body.lines).toEqual([{ pizzaId, quantity: 2 }]);
  });
});
