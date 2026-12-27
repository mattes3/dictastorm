import type { OrderId } from "./order-id.ts";
import type { Order } from "./order.ts";

export interface OrderRepository {
  findById(id: OrderId): Order | undefined;
  /** Replaces an Order with the same ID. */
  add(order: Order): void;
  remove(id: OrderId): void;
}
