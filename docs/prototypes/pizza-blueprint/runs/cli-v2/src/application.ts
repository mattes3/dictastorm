import type { Database } from "bun:sqlite";
import { InProcessEventBus } from "./adapters/events/event-bus";
import { subscribeToOrderPlaced } from "./adapters/events/order-placed-subscription";
import { OrderPlacedToDelivery } from "./adapters/outbox/order-placed-to-delivery";
import { Outbox } from "./adapters/outbox/outbox";
import { OutboxKitchen } from "./adapters/outbox/outbox-kitchen";
import { SqliteTransaction } from "./adapters/sqlite/database";
import { SqliteMenuReadModelStore, SqliteMenuRepository } from "./adapters/sqlite/menu";
import { SqliteOrderRepository, SqliteOrderStatusReadModelStore } from "./adapters/sqlite/order";
import { SqliteShoppingCartReadModelStore, SqliteShoppingCartRepository } from "./adapters/sqlite/shopping-cart";
import { BakeEveryOrderedPizzaService } from "./modules/bake-every-ordered-pizza/application/bake-every-ordered-pizza-service";
import { MenuService } from "./modules/menu/application/menu-service";
import { OrderService } from "./modules/order/application/order-service";
import { RecordEveryBakedPizzaService } from "./modules/record-every-baked-pizza/application/record-every-baked-pizza-service";
import { ShoppingCartService } from "./modules/shopping-cart/application/shopping-cart-service";

export type Application = ReturnType<typeof createApplication>;

/** Puts the modules and the adapters together. */
export function createApplication(database: Database, outboxDirectory: string, log: (message: string) => void) {
  const transaction = new SqliteTransaction(database);
  const bus = new InProcessEventBus();
  const outbox = new Outbox(outboxDirectory);

  const menuReadModel = new SqliteMenuReadModelStore(database);
  const shoppingCartReadModels = new SqliteShoppingCartReadModelStore(database);
  const orderStatusReadModels = new SqliteOrderStatusReadModelStore(database);

  const menuService = new MenuService(transaction, new SqliteMenuRepository(database), menuReadModel, bus);
  const shoppingCartService = new ShoppingCartService(
    transaction,
    new SqliteShoppingCartRepository(database),
    shoppingCartReadModels,
    menuReadModel,
    bus,
  );
  const orderService = new OrderService(
    transaction,
    new SqliteOrderRepository(database),
    orderStatusReadModels,
    shoppingCartReadModels,
    bus,
  );
  const recordEveryBakedPizza = new RecordEveryBakedPizzaService(orderService, log);

  subscribeToOrderPlaced(bus, new BakeEveryOrderedPizzaService(new OutboxKitchen(outbox)));
  const delivery = new OrderPlacedToDelivery(outbox);
  bus.subscribe("Order Placed", (event) => delivery.send(event));

  return {
    log,
    menuService,
    shoppingCartService,
    orderService,
    recordEveryBakedPizza,
    menuReadModel,
    shoppingCartReadModels,
    orderStatusReadModels,
  };
}
