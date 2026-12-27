import type { Order, OrderId } from "./order";

/** m7/k2/repository */
export interface OrderRepository {
  findById(id: OrderId): Order | undefined;
  add(order: Order): void;
  remove(id: OrderId): void;
}
