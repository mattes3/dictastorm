import type { Database } from "bun:sqlite";
import { PizzaId } from "../../modules/menu/domain/pizza";
import type {
  OrderStatusReadModel,
  OrderStatusReadModelStore,
} from "../../modules/order/application/order-status-read-model";
import { Order, OrderId, type DeliveryAddress } from "../../modules/order/domain/order";
import { OrderLine } from "../../modules/order/domain/order-line";
import type { OrderRepository } from "../../modules/order/domain/order-repository";
import { immutable } from "../../shared/immutable";
import { unwrap } from "../../shared/result";
import { DocumentTable } from "./database";

type OrderDocument = {
  orderId: string;
  lines: { pizzaId: string; quantity: number; baked: boolean }[];
  deliveryAddress: DeliveryAddress;
};

export class SqliteOrderRepository implements OrderRepository {
  private readonly table: DocumentTable<OrderDocument>;

  constructor(database: Database) {
    // "order" is a reserved word in SQL.
    this.table = new DocumentTable(database, "pizza_order");
  }

  findById(id: OrderId): Order | undefined {
    const document = this.table.find(id.value);
    if (!document) return undefined;
    const lines = document.lines.map((line) => new OrderLine(new PizzaId(line.pizzaId), line.quantity, line.baked));
    return unwrap(Order.create(new OrderId(document.orderId), lines, immutable(document.deliveryAddress)));
  }

  add(order: Order): void {
    this.table.put(order.id.value, {
      orderId: order.id,
      lines: order.lines,
      deliveryAddress: order.deliveryAddress,
    });
  }

  remove(id: OrderId): void {
    this.table.remove(id.value);
  }
}

export class SqliteOrderStatusReadModelStore implements OrderStatusReadModelStore {
  private readonly table: DocumentTable<{ orderId: string; status: OrderStatusReadModel["status"] }>;

  constructor(database: Database) {
    this.table = new DocumentTable(database, "order_status_read_model");
  }

  find(id: OrderId): OrderStatusReadModel | undefined {
    const document = this.table.find(id.value);
    return document && immutable({ orderId: new OrderId(document.orderId), status: document.status });
  }

  save(status: OrderStatusReadModel): void {
    this.table.put(status.orderId.value, status);
  }
}
