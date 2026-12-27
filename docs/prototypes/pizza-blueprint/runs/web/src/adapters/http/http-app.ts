import { Hono, type Context } from "hono";
import type { MenuReadModelStore } from "../../modules/menu/application/menu-read-model.ts";
import type { MenuService } from "../../modules/menu/application/menu-service.ts";
import type { OrderService } from "../../modules/order/application/order-service.ts";
import type { OrderStatusProjection, OrderStatusStore } from "../../modules/order/application/order-status.ts";
import { OrderId } from "../../modules/order/domain/order.ts";
import type { ShoppingCartReadModelStore } from "../../modules/shopping-cart/application/shopping-cart-read-model.ts";
import type { ShoppingCartService } from "../../modules/shopping-cart/application/shopping-cart-service.ts";
import { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart.ts";
import type { Transaction } from "../../shared/application/run-operation.ts";
import { notFound, type Rejection } from "../../shared/domain/result.ts";
import type { InvalidData } from "./fields.ts";
import {
  parseAddPizzaToShoppingCart,
  parsePizzaBaked,
  parsePlaceOrder,
  parsePutPizzaOnMenu,
} from "./parse.ts";

export interface HttpPorts {
  readonly transaction: Transaction;
  readonly menuService: MenuService;
  readonly shoppingCartService: ShoppingCartService;
  readonly orderService: OrderService;
  readonly orderStatusProjection: OrderStatusProjection;
  readonly menu: MenuReadModelStore;
  readonly shoppingCarts: ShoppingCartReadModelStore;
  readonly orderStatuses: OrderStatusStore;
}

/** A body that isn't JSON becomes undefined, which every parser reports as invalid data. */
async function bodyOf(c: Context): Promise<unknown> {
  const text = await c.req.text();
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function refuse(c: Context, rejection: Rejection | InvalidData): Response {
  switch (rejection.kind) {
    case "invalid data":
      return c.json({ error: "invalid data", problems: rejection.problems }, 400);
    case "not found":
      return c.json({ error: "not found", what: rejection.name }, 404);
    case "rejection":
      return c.json({ error: rejection.name }, 409);
  }
}

export function createHttpApp(ports: HttpPorts): Hono {
  const app = new Hono();

  function showShoppingCart(c: Context, id: ShoppingCartId): Response {
    const shoppingCart = ports.shoppingCarts.find(id);
    if (!shoppingCart) return refuse(c, notFound("Shopping Cart").rejection);
    return c.json({ lines: shoppingCart.lines, total: shoppingCart.total });
  }

  function showOrderStatus(c: Context, id: OrderId): Response {
    const found = ports.orderStatuses.find(id);
    if (!found) return refuse(c, notFound("Order").rejection);
    return c.json({ orderId: found.orderId, status: found.status });
  }

  // Pizza Baker: Put Pizza on Menu. It answers with nothing, on purpose.
  app.post("/menu/pizzas", async (c) => {
    const command = parsePutPizzaOnMenu(await bodyOf(c));
    if (!command.ok) return refuse(c, command.rejection);
    const result = ports.menuService.putPizzaOnMenu(command.value);
    return result.ok ? c.body(null, 204) : refuse(c, result.rejection);
  });

  // Customer: Add Pizza to Shopping Cart
  app.post("/shopping-carts/pizzas", async (c) => {
    const command = parseAddPizzaToShoppingCart(await bodyOf(c));
    if (!command.ok) return refuse(c, command.rejection);
    const result = ports.shoppingCartService.addPizzaToShoppingCart(command.value);
    return result.ok ? showShoppingCart(c, command.value.shoppingCartId) : refuse(c, result.rejection);
  });

  // Customer: Place Order
  app.post("/orders", async (c) => {
    const command = parsePlaceOrder(await bodyOf(c));
    if (!command.ok) return refuse(c, command.rejection);
    const result = ports.orderService.placeOrder(command.value);
    return result.ok ? showOrderStatus(c, result.value) : refuse(c, result.rejection);
  });

  // Customer: the three Read Models
  app.get("/menu", (c) => c.json({ pizzas: ports.menu.get().pizzas }));
  // A blank ID in the path can't identify anything, so it is not found.
  app.get("/shopping-carts/:id", (c) => {
    const id = c.req.param("id");
    return id.trim() === "" ? c.notFound() : showShoppingCart(c, new ShoppingCartId(id));
  });
  app.get("/orders/:id/status", (c) => {
    const id = c.req.param("id");
    return id.trim() === "" ? c.notFound() : showOrderStatus(c, new OrderId(id));
  });

  // Kitchen: Inbound Event Adapter for Pizza Baked, runs the projection of Order Status
  app.post("/events/pizza-baked", async (c) => {
    const event = parsePizzaBaked(await bodyOf(c));
    if (!event.ok) return refuse(c, event.rejection);
    const result = ports.transaction.run(() => ports.orderStatusProjection.onPizzaBaked(event.value));
    return result.ok ? c.body(null, 204) : refuse(c, result.rejection);
  });

  app.notFound((c) => c.json({ error: "not found" }, 404));
  app.onError((error, c) => {
    console.error(error);
    return c.json({ error: "technical error" }, 500);
  });

  return app;
}
