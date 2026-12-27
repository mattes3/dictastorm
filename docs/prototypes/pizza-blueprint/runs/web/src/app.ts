import type { Database } from "bun:sqlite";
import type { Hono } from "hono";
import { createHttpApp } from "./adapters/http/http-app.ts";
import { InProcessEventBus } from "./adapters/messaging/in-process-event-bus.ts";
import { subscribeBakeEveryOrderedPizza } from "./adapters/messaging/order-placed-subscription.ts";
import { DeliveryEventAdapter, Outbox, OutboxKitchenGateway } from "./adapters/messaging/outbox.ts";
import { SqliteTransaction } from "./adapters/sqlite/database.ts";
import {
  SqliteMenuReadModelStore,
  SqliteOrderStatusStore,
  SqliteShoppingCartReadModelStore,
} from "./adapters/sqlite/read-models.ts";
import {
  SqliteMenuRepository,
  SqliteOrderRepository,
  SqliteShoppingCartRepository,
} from "./adapters/sqlite/repositories.ts";
import { BakeEveryOrderedPizzaService } from "./modules/bake-every-ordered-pizza/application/bake-every-ordered-pizza-service.ts";
import { MenuProjection } from "./modules/menu/application/menu-read-model.ts";
import { MenuService } from "./modules/menu/application/menu-service.ts";
import { OrderService } from "./modules/order/application/order-service.ts";
import { OrderStatusProjection } from "./modules/order/application/order-status.ts";
import type { OrderPlaced } from "./modules/order/domain/order.ts";
import { ShoppingCartProjection } from "./modules/shopping-cart/application/shopping-cart-read-model.ts";
import { ShoppingCartService } from "./modules/shopping-cart/application/shopping-cart-service.ts";

/** Puts the modules and the adapters together. */
export function createApp(config: { readonly database: Database; readonly outboxFolder: string }): Hono {
  const { database } = config;
  const transaction = new SqliteTransaction(database);
  const eventBus = new InProcessEventBus();
  const outbox = new Outbox(config.outboxFolder);

  const menu = new SqliteMenuReadModelStore(database);
  const shoppingCarts = new SqliteShoppingCartReadModelStore(database);
  const orderStatuses = new SqliteOrderStatusStore(database);
  const orderStatusProjection = new OrderStatusProjection(orderStatuses);

  const delivery = new DeliveryEventAdapter(outbox);
  subscribeBakeEveryOrderedPizza(eventBus, new BakeEveryOrderedPizzaService(new OutboxKitchenGateway(outbox)));
  eventBus.subscribe<OrderPlaced>("Order Placed", (event) => delivery.onOrderPlaced(event));

  return createHttpApp({
    transaction,
    menuService: new MenuService(
      transaction,
      eventBus,
      new SqliteMenuRepository(database),
      new MenuProjection(menu),
    ),
    shoppingCartService: new ShoppingCartService(
      transaction,
      eventBus,
      new SqliteShoppingCartRepository(database),
      menu,
      new ShoppingCartProjection(shoppingCarts, menu),
    ),
    orderService: new OrderService(
      transaction,
      eventBus,
      new SqliteOrderRepository(database),
      shoppingCarts,
      orderStatusProjection,
    ),
    orderStatusProjection,
    menu,
    shoppingCarts,
    orderStatuses,
  });
}
