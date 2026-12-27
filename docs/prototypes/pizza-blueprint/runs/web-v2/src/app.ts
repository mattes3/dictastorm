import type { Database } from "bun:sqlite";
import type { Hono } from "hono";
import { createRoutes } from "./adapters/http/routes.ts";
import { InProcessEventBus } from "./adapters/messaging/event-bus.ts";
import { subscribeToOrderPlaced } from "./adapters/messaging/order-placed-subscription.ts";
import { sendOrderPlacedToDelivery } from "./adapters/messaging/order-placed-to-delivery.ts";
import { OutboxKitchenGateway } from "./adapters/messaging/outbox-kitchen-gateway.ts";
import { SqliteTransaction } from "./adapters/sqlite/documents.ts";
import {
  SqliteMenuReadModelStore,
  SqliteOrderStatusReadModelStore,
  SqliteShoppingCartReadModelStore,
} from "./adapters/sqlite/read-model-stores.ts";
import {
  SqliteMenuRepository,
  SqliteOrderRepository,
  SqliteShoppingCartRepository,
} from "./adapters/sqlite/repositories.ts";
import { BakeEveryOrderedPizzaService } from "./modules/bake-every-ordered-pizza/application/bake-every-ordered-pizza-service.ts";
import { MenuService } from "./modules/menu/application/menu-service.ts";
import { OrderService } from "./modules/order/application/order-service.ts";
import { RecordEveryBakedPizzaService } from "./modules/record-every-baked-pizza/application/record-every-baked-pizza-service.ts";
import { ShoppingCartService } from "./modules/shopping-cart/application/shopping-cart-service.ts";
import type { Log } from "./shared/ports.ts";

export interface AppOptions {
  readonly database: Database;
  readonly outboxDirectory: string;
  readonly log: Log;
}

/** Puts the modules and the adapters together. */
export function createApp({ database, outboxDirectory, log }: AppOptions): Hono {
  const transaction = new SqliteTransaction(database);
  const bus = new InProcessEventBus(log);
  const menuReadModel = new SqliteMenuReadModelStore(database);
  const shoppingCartReadModels = new SqliteShoppingCartReadModelStore(database);
  const orderStatuses = new SqliteOrderStatusReadModelStore(database);

  const menuService = new MenuService(new SqliteMenuRepository(database), menuReadModel, transaction, bus);
  const shoppingCartService = new ShoppingCartService(
    new SqliteShoppingCartRepository(database),
    shoppingCartReadModels,
    menuReadModel,
    transaction,
    bus,
  );
  const orderService = new OrderService(
    new SqliteOrderRepository(database),
    orderStatuses,
    shoppingCartReadModels,
    transaction,
    bus,
  );

  subscribeToOrderPlaced(bus, new BakeEveryOrderedPizzaService(new OutboxKitchenGateway(outboxDirectory)));
  sendOrderPlacedToDelivery(bus, outboxDirectory);

  return createRoutes({
    menuService,
    shoppingCartService,
    orderService,
    recordEveryBakedPizza: new RecordEveryBakedPizzaService(orderService, log),
    menuReadModel,
    shoppingCartReadModels,
    orderStatuses,
    log,
  });
}
