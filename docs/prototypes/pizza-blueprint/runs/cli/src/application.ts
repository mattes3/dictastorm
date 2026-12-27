import { join } from "node:path";
import { InProcessEventBus } from "./adapters/messaging/in-process-event-bus.ts";
import { DeliveryEventAdapter, Outbox, OutboxKitchenGateway } from "./adapters/messaging/outbox.ts";
import { openDatabase, SqliteTransaction } from "./adapters/sqlite/database.ts";
import {
  SqliteMenuReadModelStore,
  SqliteOrderStatusStore,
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
import { OrderStatusProjector } from "./modules/order/application/order-status-read-model.ts";
import type { OrderPlaced } from "./modules/order/domain/events.ts";
import { ShoppingCartService } from "./modules/shopping-cart/application/shopping-cart-service.ts";

export type Application = ReturnType<typeof openApplication>;

/** Wires modules and adapters. The folder gets data/pizza.sqlite and outbox/. */
export function openApplication(folder: string) {
  const database = openDatabase(join(folder, "data", "pizza.sqlite"));
  const transaction = new SqliteTransaction(database);
  const menu = new SqliteMenuReadModelStore(database);
  const shoppingCarts = new SqliteShoppingCartReadModelStore(database);
  const orderStatuses = new SqliteOrderStatusStore(database);

  const bus = new InProcessEventBus();
  const outbox = new Outbox(join(folder, "outbox"));
  const policy = new BakeEveryOrderedPizzaService(new OutboxKitchenGateway(outbox));
  const delivery = new DeliveryEventAdapter(outbox);
  bus.subscribe<OrderPlaced>("Order Placed", (event) => policy.onOrderPlaced(event));
  bus.subscribe<OrderPlaced>("Order Placed", (event) => delivery.orderPlaced(event));

  return {
    menu,
    shoppingCarts,
    orderStatuses,
    menuService: new MenuService(new SqliteMenuRepository(database), menu, transaction, bus),
    shoppingCartService: new ShoppingCartService(
      new SqliteShoppingCartRepository(database),
      shoppingCarts,
      menu,
      transaction,
      bus,
    ),
    orderService: new OrderService(new SqliteOrderRepository(database), orderStatuses, shoppingCarts, transaction, bus),
    orderStatusProjector: new OrderStatusProjector(orderStatuses, transaction),
    close: () => database.close(),
  };
}
