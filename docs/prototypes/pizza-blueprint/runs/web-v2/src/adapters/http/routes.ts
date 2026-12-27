import { Hono, type Context } from "hono";
import type { MenuReadModelStore } from "../../modules/menu/application/menu-read-model.ts";
import type { MenuService } from "../../modules/menu/application/menu-service.ts";
import type { OrderService } from "../../modules/order/application/order-service.ts";
import type { OrderStatusReadModelStore } from "../../modules/order/application/order-status-read-model.ts";
import { OrderId } from "../../modules/order/domain/order-id.ts";
import type { RecordEveryBakedPizzaService } from "../../modules/record-every-baked-pizza/application/record-every-baked-pizza-service.ts";
import type { ShoppingCartReadModelStore } from "../../modules/shopping-cart/application/shopping-cart-read-model.ts";
import type { ShoppingCartService } from "../../modules/shopping-cart/application/shopping-cart-service.ts";
import { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart-id.ts";
import type { Log } from "../../shared/ports.ts";
import type { Rejection } from "../../shared/result.ts";
import {
  parseAddPizzaToShoppingCart,
  parseId,
  parseJson,
  parsePizzaBaked,
  parsePlaceOrder,
  parsePutPizzaOnMenu,
} from "./parse.ts";

export interface HttpDependencies {
  readonly menuService: Pick<MenuService, "putPizzaOnMenu">;
  readonly shoppingCartService: Pick<ShoppingCartService, "addPizzaToShoppingCart">;
  readonly orderService: Pick<OrderService, "placeOrder">;
  readonly recordEveryBakedPizza: Pick<RecordEveryBakedPizzaService, "onPizzaBaked">;
  readonly menuReadModel: Pick<MenuReadModelStore, "get">;
  readonly shoppingCartReadModels: Pick<ShoppingCartReadModelStore, "find">;
  readonly orderStatuses: Pick<OrderStatusReadModelStore, "find">;
  readonly log: Log;
}

// GAP: m4/a1, m7/a1, m7/s1 - how to tell who is calling is not said, so every route is open to everyone.
export function createRoutes(app: HttpDependencies): Hono {
  const http = new Hono();

  // Put Pizza on Menu (m4/c1). It deliberately answers with nothing.
  http.post("/menu/pizzas", async (context) => {
    const body = parseJson(await context.req.text());
    const command = body.ok ? parsePutPizzaOnMenu(body.value) : body;
    if (!command.ok) return answerRejection(context, command.rejection);
    const result = app.menuService.putPizzaOnMenu(command.value);
    return result.ok ? context.body(null, 204) : answerRejection(context, result.rejection);
  });

  // Menu (m4/r1)
  http.get("/menu", (context) => context.json(app.menuReadModel.get()));

  // Add Pizza to Shopping Cart (m7/c1)
  http.post("/shopping-carts/:shoppingCartId/pizzas", async (context) => {
    const body = parseJson(await context.req.text());
    const command = body.ok ? parseAddPizzaToShoppingCart(context.req.param("shoppingCartId"), body.value) : body;
    if (!command.ok) return answerRejection(context, command.rejection);
    const result = app.shoppingCartService.addPizzaToShoppingCart(command.value);
    return result.ok
      ? answerShoppingCart(context, command.value.shoppingCartId)
      : answerRejection(context, result.rejection);
  });

  // Shopping Cart (m7/r2)
  http.get("/shopping-carts/:shoppingCartId", (context) => {
    const id = parseId(ShoppingCartId, context.req.param("shoppingCartId"), "shoppingCartId");
    return id.ok ? answerShoppingCart(context, id.value) : answerRejection(context, id.rejection);
  });

  // Place Order (m7/c2)
  http.post("/orders", async (context) => {
    const body = parseJson(await context.req.text());
    const command = body.ok ? parsePlaceOrder(body.value) : body;
    if (!command.ok) return answerRejection(context, command.rejection);
    const result = app.orderService.placeOrder(command.value);
    return result.ok ? answerOrderStatus(context, result.value, 201) : answerRejection(context, result.rejection);
  });

  // Order Status (m7/r3)
  http.get("/orders/:orderId/status", (context) => {
    const id = parseId(OrderId, context.req.param("orderId"), "orderId");
    return id.ok ? answerOrderStatus(context, id.value, 200) : answerRejection(context, id.rejection);
  });

  // Inbound Event Adapter: Pizza Baked (m7/e3), sent by the Kitchen
  http.post("/events/pizza-baked", async (context) => {
    const body = parseJson(await context.req.text());
    const event = body.ok ? parsePizzaBaked(body.value) : body;
    if (!event.ok) return answerRejection(context, event.rejection);
    app.recordEveryBakedPizza.onPizzaBaked(event.value);
    return context.body(null, 204);
  });

  http.notFound((context) => context.json({ error: "not found" }, 404));
  http.onError((error, context) => {
    app.log.error(`${context.req.method} ${context.req.path} failed`, error);
    return context.json({ error: "technical error" }, 500);
  });

  function answerShoppingCart(context: Context, id: ShoppingCartId): Response {
    const cart = app.shoppingCartReadModels.find(id);
    return cart ? context.json(cart) : answerRejection(context, { kind: "not found", what: "Shopping Cart" });
  }

  function answerOrderStatus(context: Context, id: OrderId, code: 200 | 201): Response {
    const status = app.orderStatuses.find(id);
    return status ? context.json(status, code) : answerRejection(context, { kind: "not found", what: "Order" });
  }

  return http;
}

function answerRejection(context: Context, rejection: Rejection): Response {
  switch (rejection.kind) {
    case "invalid data":
      return context.json({ error: "invalid data", detail: rejection.detail }, 400);
    case "not found":
      return context.json({ error: "not found", what: rejection.what }, 404);
    case "rejection":
      return context.json({ error: "rejection", name: rejection.name }, 409);
    case "unnamed rejection":
      // GAP: m7/k2/aggregate - this should be 409 with its name, but the Blueprint has none.
      return context.json({ error: "rejection", name: null }, 409);
  }
}
