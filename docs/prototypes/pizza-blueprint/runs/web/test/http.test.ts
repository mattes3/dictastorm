import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { openDatabase } from "../src/adapters/sqlite/database.ts";
import { createApp } from "../src/app.ts";

const EUR = (cents: number) => ({ cents, currency: "EUR" });
const deliveryAddress = { street: "Main Street 1", postalCode: "12345", city: "Berlin" };

let database: Database;
let folder: string;
let app: Hono;

beforeEach(() => {
  database = openDatabase(":memory:");
  folder = mkdtempSync(join(tmpdir(), "pizza-"));
  app = createApp({ database, outboxFolder: folder });
});

afterEach(() => {
  database.close();
  rmSync(folder, { recursive: true });
});

async function answer(response: Response | Promise<Response>): Promise<{ status: number; body: any }> {
  const { status, ...rest } = await Promise.resolve(response).then(async (r) => ({
    status: r.status,
    text: await r.text(),
  }));
  return { status, body: rest.text === "" ? undefined : JSON.parse(rest.text) };
}

const get = (path: string) => answer(app.request(path));
const post = (path: string, body: unknown) =>
  answer(app.request(path, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

async function putOnMenu(name: string, price: { cents: number; currency: string }): Promise<string> {
  expect((await post("/menu/pizzas", { name, price, size: "medium" })).status).toBe(204);
  const { body } = await get("/menu");
  return body.pizzas.find((pizza: { name: string }) => pizza.name === name).pizzaId;
}

const add = (pizzaId: string, quantity: unknown, more: object = {}) =>
  post("/shopping-carts/pizzas", { shoppingCartId: "c1", pizzaId, quantity, ...more });

describe("Menu", () => {
  test("is empty at first", async () => {
    expect(await get("/menu")).toEqual({ status: 200, body: { pizzas: [] } });
  });

  test("shows a pizza that was put on it; the Command answers with nothing", async () => {
    expect(await post("/menu/pizzas", { name: "Salami", price: EUR(950), size: "large" })).toEqual({
      status: 204,
      body: undefined,
    });
    expect(await get("/menu")).toEqual({
      status: 200,
      body: { pizzas: [{ pizzaId: expect.any(String), name: "Salami", price: EUR(950), size: "large" }] },
    });
  });

  test.each([
    ["not JSON", "{"],
    ["not an object", []],
    ["no name", { price: EUR(1), size: "small" }],
    ["part of a cent", { name: "A", price: EUR(1.5), size: "small" }],
    ["no currency code", { name: "A", price: { cents: 1, currency: "euro" }, size: "small" }],
    ["unknown size", { name: "A", price: EUR(1), size: "huge" }],
  ])("invalid data: %s", async (_, body) => {
    const response = await post("/menu/pizzas", body);
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("invalid data");
    expect(response.body.problems).toHaveLength(1);
  });

  test("the same name and size twice is not described: 500 without details, nothing stored", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    await putOnMenu("Salami", EUR(950));
    expect(await post("/menu/pizzas", { name: "Salami", price: EUR(1), size: "medium" })).toEqual({
      status: 500,
      body: { error: "technical error" },
    });
    expect((await get("/menu")).body.pizzas).toHaveLength(1);
    log.mockRestore();
  });
});

describe("Shopping Cart", () => {
  test("Add Pizza answers with the Shopping Cart, which can be looked up too", async () => {
    const salami = await putOnMenu("Salami", EUR(950));
    const tonno = await putOnMenu("Tonno", EUR(1100));
    await add(salami, 1);
    await add(tonno, 1);
    const response = await add(salami, 2);
    expect(response).toEqual({
      status: 200,
      body: {
        lines: [
          { pizzaId: salami, quantity: 3 },
          { pizzaId: tonno, quantity: 1 },
        ],
        total: EUR(3 * 950 + 1100),
      },
    });
    expect(await get("/shopping-carts/c1")).toEqual(response);
  });

  test("Cart Full is a 409 with its name, and nothing changes", async () => {
    const salami = await putOnMenu("Salami", EUR(950));
    const before = await add(salami, 20);
    expect(await add(salami, 1)).toEqual({ status: 409, body: { error: "Cart Full" } });
    expect(await get("/shopping-carts/c1")).toEqual(before);
  });

  test("not found: an unknown pizza, an unknown Shopping Cart", async () => {
    expect((await add("nothing", 1)).status).toBe(404);
    expect((await get("/shopping-carts/c1")).status).toBe(404);
  });

  test("invalid data: quantities, and special wishes as long as their type is undecided", async () => {
    const salami = await putOnMenu("Salami", EUR(950));
    for (const quantity of [0, -1, 1.5, "1", undefined]) expect((await add(salami, quantity)).status).toBe(400);
    expect((await add(salami, 1, { specialWishes: "no onions" })).status).toBe(400);
  });

  test("a total in two currencies is not described, and nothing is stored", async () => {
    const log = spyOn(console, "error").mockImplementation(() => {});
    const salami = await putOnMenu("Salami", EUR(950));
    const tonno = await putOnMenu("Tonno", { cents: 1100, currency: "CHF" });
    const before = await add(salami, 19);
    expect((await add(tonno, 1)).status).toBe(500);
    expect(await get("/shopping-carts/c1")).toEqual(before);
    // The aggregate was rolled back with the Read Model: there is still room for one.
    expect((await add(salami, 1)).status).toBe(200);
    log.mockRestore();
  });
});

describe("Order", () => {
  test("from Place Order to baked", async () => {
    const salami = await putOnMenu("Salami", EUR(950));
    const tonno = await putOnMenu("Tonno", EUR(1100));
    await add(salami, 2);
    await add(tonno, 1);

    const placed = await post("/orders", { shoppingCartId: "c1", deliveryAddress });
    expect(placed).toEqual({ status: 200, body: { orderId: expect.any(String), status: "placed" } });
    const { orderId } = placed.body;
    const lines = [
      { pizzaId: salami, quantity: 2 },
      { pizzaId: tonno, quantity: 1 },
    ];

    const kitchen = readFileSync(join(folder, "kitchen.jsonl"), "utf8").trimEnd().split("\n");
    expect(kitchen.map((line) => JSON.parse(line))).toEqual(
      lines.map((line) => ({ type: "Bake Pizza", orderId, ...line })),
    );
    expect(JSON.parse(readFileSync(join(folder, "delivery.jsonl"), "utf8"))).toEqual({
      type: "Order Placed",
      orderId,
      lines,
      deliveryAddress,
    });

    const status = async () => (await get(`/orders/${orderId}/status`)).body;
    expect((await post("/events/pizza-baked", { orderId, pizzaId: salami })).status).toBe(204);
    expect((await post("/events/pizza-baked", { orderId, pizzaId: salami })).status).toBe(204);
    expect(await status()).toEqual({ orderId, status: "placed" });
    expect((await post("/events/pizza-baked", { orderId, pizzaId: tonno })).status).toBe(204);
    expect(await status()).toEqual({ orderId, status: "baked" });
  });

  test("an unknown Shopping Cart is not found, and nothing is published", async () => {
    expect((await post("/orders", { shoppingCartId: "c1", deliveryAddress })).status).toBe(404);
    expect(existsSync(join(folder, "delivery.jsonl"))).toBe(false);
  });

  test("invalid data names each missing field of the group", async () => {
    const response = await post("/orders", { shoppingCartId: "c1", deliveryAddress: { street: "A 1" } });
    expect(response.status).toBe(400);
    expect(response.body.problems.join()).toMatch(/deliveryAddress\.postalCode.*deliveryAddress\.city/);
  });

  test("not found and invalid data for Order Status and Pizza Baked", async () => {
    expect((await get("/orders/o1/status")).status).toBe(404);
    expect((await get("/orders/%20/status")).status).toBe(404);
    expect((await get("/shopping-carts/%20")).status).toBe(404);
    expect((await post("/events/pizza-baked", { orderId: "o1", pizzaId: "p1" })).status).toBe(404);
    expect((await post("/events/pizza-baked", { orderId: "o1" })).status).toBe(400);
  });
});
