import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Runs the real program in a folder of its own. */
const main = join(import.meta.dir, "..", "src", "main.ts");
let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "pizza-"));
});
afterEach(() => rmSync(folder, { recursive: true }));

function call(command: string, input?: unknown) {
  const stdin = typeof input === "string" ? input : JSON.stringify(input ?? null);
  const run = Bun.spawnSync(["bun", "run", main, command], { cwd: folder, stdin: Buffer.from(stdin) });
  const parse = (bytes: Buffer) => (bytes.length === 0 ? undefined : JSON.parse(bytes.toString()));
  return { exitCode: run.exitCode, stdout: parse(run.stdout), stderr: parse(run.stderr) };
}

function putPizza(name: string, cents: number, currency = "EUR"): string {
  expect(call("put-pizza-on-menu", { name, price: { cents, currency }, size: "medium" })).toEqual({
    exitCode: 0,
    stdout: undefined,
    stderr: undefined,
  });
  return call("show-menu").stdout.pizzas.at(-1).pizzaId;
}

const outbox = (receiver: string) =>
  readFileSync(join(folder, "outbox", `${receiver}.jsonl`), "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line));

const deliveryAddress = { street: "Main Street 1", postalCode: "12345", city: "Berlin" };

test("from the Menu to a baked Order", () => {
  expect(call("show-menu").stdout).toEqual({ pizzas: [] });
  const margherita = putPizza("Margherita", 850);
  const funghi = putPizza("Funghi", 1000);
  expect(call("show-menu").stdout.pizzas[0]).toEqual({
    pizzaId: margherita,
    name: "Margherita",
    price: { cents: 850, currency: "EUR" },
    size: "medium",
  });

  call("add-pizza-to-shopping-cart", { shoppingCartId: "c1", pizzaId: margherita, quantity: 2 });
  const cart = {
    lines: [
      { pizzaId: margherita, quantity: 2 },
      { pizzaId: funghi, quantity: 1 },
    ],
    total: { cents: 2700, currency: "EUR" },
  };
  expect(call("add-pizza-to-shopping-cart", { shoppingCartId: "c1", pizzaId: funghi, quantity: 1 }).stdout).toEqual(cart);
  expect(call("show-shopping-cart", { shoppingCartId: "c1" }).stdout).toEqual(cart);

  const placed = call("place-order", { shoppingCartId: "c1", deliveryAddress });
  const orderId = placed.stdout.orderId;
  expect(placed).toEqual({ exitCode: 0, stdout: { orderId, status: "placed" }, stderr: undefined });
  expect(outbox("delivery")).toEqual([{ type: "Order Placed", orderId, lines: cart.lines, deliveryAddress }]);
  expect(outbox("kitchen")).toEqual(cart.lines.map((line) => ({ type: "Bake Pizza", orderId, ...line })));

  const baked = call("pizza-baked", { orderId, pizzaId: margherita });
  expect(baked).toEqual({ exitCode: 0, stdout: undefined, stderr: undefined });
  expect(call("show-order-status", { orderId }).stdout).toEqual({ orderId, status: "placed" });
  call("pizza-baked", { orderId, pizzaId: funghi });
  expect(call("show-order-status", { orderId }).stdout).toEqual({ orderId, status: "baked" });
}, 30_000);

test("a Rejection: exit code 1 with its name, and nothing is stored", () => {
  const pizzaId = putPizza("Margherita", 850);
  call("add-pizza-to-shopping-cart", { shoppingCartId: "c1", pizzaId, quantity: 20 });
  expect(call("add-pizza-to-shopping-cart", { shoppingCartId: "c1", pizzaId, quantity: 1 })).toEqual({
    exitCode: 1,
    stdout: undefined,
    stderr: { error: "rejection", name: "Cart Full" },
  });
  expect(call("show-shopping-cart", { shoppingCartId: "c1" }).stdout.lines).toEqual([{ pizzaId, quantity: 20 }]);
}, 30_000);

test("not found: exit code 1", () => {
  const cases: [string, object, string][] = [
    ["show-shopping-cart", { shoppingCartId: "x" }, "Shopping Cart"],
    ["show-order-status", { orderId: "x" }, "Order"],
    ["place-order", { shoppingCartId: "x", deliveryAddress }, "Shopping Cart"],
    ["pizza-baked", { orderId: "x", pizzaId: "y" }, "Order"],
    ["add-pizza-to-shopping-cart", { shoppingCartId: "c1", pizzaId: "x", quantity: 1 }, "Pizza"],
  ];
  for (const [command, input, what] of cases) {
    expect(call(command, input)).toEqual({ exitCode: 1, stdout: undefined, stderr: { error: "not found", what, id: "x" } });
  }
  expect(existsSync(join(folder, "outbox"))).toBe(false);
}, 30_000);

test("invalid data: exit code 2 with all problems", () => {
  const price = { cents: 8.5, currency: "euro" };
  expect(call("put-pizza-on-menu", { price, size: "huge" })).toEqual({
    exitCode: 2,
    stdout: undefined,
    stderr: {
      error: "invalid data",
      problems: [
        "name is missing",
        "price.cents must be a whole number",
        "price.currency must be a currency code like EUR",
        "size must be one of small, medium, large",
      ],
    },
  });
  expect(call("add-pizza-to-shopping-cart", { shoppingCartId: "c1", pizzaId: "p", quantity: 0 }).exitCode).toBe(2);
  expect(call("place-order", { shoppingCartId: "c1" }).stderr.problems).toEqual(["deliveryAddress is missing"]);
  expect(call("pizza-baked", "not json").exitCode).toBe(2);
  expect(call("toString", {}).exitCode).toBe(2);
}, 30_000);

test("technical error: exit code 3", () => {
  writeFileSync(join(folder, "data"), "a file where the folder should be");
  const result = call("show-menu");
  expect(result.exitCode).toBe(3);
  expect(result.stderr.error).toBe("technical error");
}, 30_000);

test("what is undecided fails instead of guessing, and stores nothing", () => {
  const euros = putPizza("Margherita", 850);
  const again = { name: "Margherita", price: { cents: 900, currency: "EUR" }, size: "medium" };
  expect(call("put-pizza-on-menu", again).exitCode).toBe(3);
  expect(call("show-menu").stdout.pizzas).toHaveLength(1);

  const wish = { shoppingCartId: "c1", pizzaId: euros, quantity: 1, specialWishes: "no olives" };
  const wished = call("add-pizza-to-shopping-cart", wish);
  expect(wished.exitCode).toBe(3);
  expect(wished.stderr.message).toContain("special wishes");
  expect(call("show-shopping-cart", { shoppingCartId: "c1" }).exitCode).toBe(1);

  const dollars = putPizza("Funghi", 1000, "USD");
  call("add-pizza-to-shopping-cart", { shoppingCartId: "c1", pizzaId: euros, quantity: 1 });
  expect(call("add-pizza-to-shopping-cart", { shoppingCartId: "c1", pizzaId: dollars, quantity: 1 }).exitCode).toBe(3);
  expect(call("show-shopping-cart", { shoppingCartId: "c1" }).stdout.lines).toHaveLength(1);
}, 30_000);
