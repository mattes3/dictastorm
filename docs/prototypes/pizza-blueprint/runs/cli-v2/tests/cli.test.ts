import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** These tests start the real program, each with its own database and outbox. */
const main = join(import.meta.dir, "../src/main.ts");

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "pizza-"));
});
afterEach(() => {
  rmSync(home, { recursive: true });
});

const start = (command: string, input: unknown) =>
  Bun.spawn([process.execPath, "run", main, command], {
    env: { ...process.env, PIZZA_HOME: home },
    stdin: new Blob([typeof input === "string" ? input : JSON.stringify(input ?? null)]),
    stdout: "pipe",
    stderr: "pipe",
  });

async function run(command: string, input?: unknown) {
  const child = start(command, input);
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, exitCode, json: () => JSON.parse(stdout) };
}

const outbox = (file: string): unknown[] =>
  readFileSync(join(home, "outbox", file), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));

const deliveryAddress = { street: "Main Street 1", postalCode: "12345", city: "Berlin" };
const margherita = { name: "Margherita", price: { cents: 800, currency: "EUR" }, size: "small" };

async function putOnMenu(name: string, cents: number): Promise<string> {
  await run("put-pizza-on-menu", { name, price: { cents, currency: "EUR" }, size: "small" });
  return (await run("menu")).json().pizzas.at(-1).pizzaId;
}

test("from the Menu to the baked Order", async () => {
  expect((await run("menu")).json()).toEqual({ pizzas: [] });
  expect(await run("put-pizza-on-menu", margherita)).toMatchObject({ exitCode: 0, stdout: "", stderr: "" });
  const menu = (await run("menu")).json();
  expect(menu).toEqual({ pizzas: [{ pizzaId: expect.any(String), ...margherita }] });
  const first: string = menu.pizzas[0].pizzaId;
  const second = await putOnMenu("Funghi", 950);

  const cart = {
    lines: [
      { pizzaId: first, quantity: 2 },
      { pizzaId: second, quantity: 1 },
    ],
    total: { cents: 2550, currency: "EUR" },
  };
  await run("add-pizza-to-shopping-cart", { shoppingCartId: "cart", pizzaId: first, quantity: 2 });
  const added = await run("add-pizza-to-shopping-cart", { shoppingCartId: "cart", pizzaId: second, quantity: 1 });
  expect(added.exitCode).toBe(0);
  expect(added.json()).toEqual(cart);
  expect((await run("shopping-cart", { shoppingCartId: "cart" })).json()).toEqual(cart);

  const placed = await run("place-order", { shoppingCartId: "cart", deliveryAddress });
  expect(placed.exitCode).toBe(0);
  const { orderId } = placed.json();
  expect(placed.json()).toEqual({ orderId: expect.any(String), status: "placed" });
  expect(outbox("kitchen.jsonl")).toEqual(cart.lines.map((line) => ({ type: "Bake Pizza", orderId, ...line })));
  expect(outbox("delivery.jsonl")).toEqual([{ type: "Order Placed", orderId, lines: cart.lines, deliveryAddress }]);

  expect(await run("pizza-baked", { orderId, pizzaId: first })).toMatchObject({ exitCode: 0, stdout: "", stderr: "" });
  expect((await run("order-status", { orderId })).json()).toEqual({ orderId, status: "placed" });
  await run("pizza-baked", { orderId, pizzaId: second });
  expect((await run("order-status", { orderId })).json()).toEqual({ orderId, status: "baked" });
}, 30_000);

test("calls at the same time don't overwrite each other", async () => {
  await Promise.all(["A", "B", "C", "D", "E"].map((name) => run("put-pizza-on-menu", { ...margherita, name })));
  expect((await run("menu")).json().pizzas).toHaveLength(5);
}, 30_000);

describe("errors", () => {
  test.each([
    ["put-pizza-on-menu", "{", "stdin must be JSON"],
    ["put-pizza-on-menu", [], "input must be a JSON object"],
    ["put-pizza-on-menu", { ...margherita, name: undefined }, "name must be a text"],
    ["put-pizza-on-menu", { ...margherita, size: "huge" }, "size must be one of"],
    ["put-pizza-on-menu", { ...margherita, price: { cents: 1.5, currency: "EUR" } }, "price.cents"],
    ["put-pizza-on-menu", { ...margherita, price: { cents: 1, currency: "euro" } }, "price: currency"],
    ["add-pizza-to-shopping-cart", { shoppingCartId: "cart", pizzaId: "p", quantity: 0 }, "at least 1"],
    ["add-pizza-to-shopping-cart", { shoppingCartId: "", pizzaId: "p", quantity: 1 }, "shoppingCartId must be an ID"],
    ["place-order", { shoppingCartId: "cart", deliveryAddress: { street: "x", city: "y" } }, "deliveryAddress.postalCode"],
    ["pizza-baked", { orderId: "order" }, "pizzaId must be an ID"],
    ["shopping-cart", {}, "shoppingCartId must be an ID"],
    ["order-status", {}, "orderId must be an ID"],
    ["unknown", {}, "unknown command"],
  ])("invalid data for %s %j: exit code 2", async (command, input, message) => {
    const result = await run(command, input);
    expect(result).toMatchObject({ exitCode: 2, stdout: "" });
    expect(result.stderr).toStartWith("invalid data: ");
    expect(result.stderr).toContain(message);
  });

  test.each([
    ["place-order", { shoppingCartId: "none", deliveryAddress }],
    ["pizza-baked", { orderId: "none", pizzaId: "p" }],
    ["shopping-cart", { shoppingCartId: "none" }],
    ["order-status", { orderId: "none" }],
  ])("not found for %s: exit code 1", async (command, input) => {
    const result = await run(command, input);
    expect(result).toMatchObject({ exitCode: 1, stdout: "" });
    expect(result.stderr).toStartWith("not found: ");
  });

  test("Rejections: exit code 1, with the name", async () => {
    const pizzaId = await putOnMenu("Margherita", 800);
    const twice = await run("put-pizza-on-menu", margherita);
    expect(twice).toMatchObject({ exitCode: 1, stdout: "" });
    expect(twice.stderr).toStartWith("rejection: Pizza Already on Menu");
    const full = await run("add-pizza-to-shopping-cart", { shoppingCartId: "cart", pizzaId, quantity: 21 });
    expect(full).toMatchObject({ exitCode: 1, stdout: "" });
    expect(full.stderr).toStartWith("rejection: Cart Full");
  });

  test("technical error: exit code 3", async () => {
    home = join(home, "missing");
    const result = await run("menu");
    home = join(home, "..");
    expect(result).toMatchObject({ exitCode: 3, stdout: "" });
    expect(result.stderr).toStartWith("technical error: ");
  });
});

describe("open questions", () => {
  test("m7/c1: a pizza that isn't on the Menu stops with exit code 3 and stores nothing", async () => {
    const result = await run("add-pizza-to-shopping-cart", { shoppingCartId: "cart", pizzaId: "none", quantity: 1 });
    expect(result.exitCode).toBe(3);
    expect(result.stderr).toContain("m7/c1");
    expect((await run("shopping-cart", { shoppingCartId: "cart" })).exitCode).toBe(1);
  });

  test("m7/c1: special wishes are accepted, and a note says that they weren't stored", async () => {
    const pizzaId = await putOnMenu("Margherita", 800);
    const input = { shoppingCartId: "cart", pizzaId, quantity: 1, specialWishes: "no basil" };
    const result = await run("add-pizza-to-shopping-cart", input);
    expect(result.exitCode).toBe(0);
    expect(result.json().lines).toEqual([{ pizzaId, quantity: 1 }]);
    expect(result.stderr).toContain("special wishes were not stored");
  });

  test("m7/k2/aggregate/record-baked-pizza: a pizza that isn't in the Order stops with exit code 3", async () => {
    const pizzaId = await putOnMenu("Margherita", 800);
    await run("add-pizza-to-shopping-cart", { shoppingCartId: "cart", pizzaId, quantity: 1 });
    const { orderId } = (await run("place-order", { shoppingCartId: "cart", deliveryAddress })).json();
    expect((await run("pizza-baked", { orderId, pizzaId: "other" })).exitCode).toBe(3);
    expect((await run("order-status", { orderId })).json().status).toBe("placed");
    expect(existsSync(join(home, "outbox", "kitchen.jsonl"))).toBe(true);
  });
});
