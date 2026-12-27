import { immutable } from "../../../shared/immutable";
import type { OrderBaked, OrderPlaced } from "../domain/events";
import type { OrderId } from "../domain/order";

/** Read Model m7/r3 */
export type OrderStatusReadModel = {
  readonly orderId: OrderId;
  readonly status: "placed" | "baked";
};

export interface OrderStatusReadModelStore {
  find(id: OrderId): OrderStatusReadModel | undefined;
  save(status: OrderStatusReadModel): void;
}

/** Projection of m7/e2 */
export function projectOrderPlaced(event: OrderPlaced): OrderStatusReadModel {
  return immutable<OrderStatusReadModel>({ orderId: event.orderId, status: "placed" });
}

/** Projection of m7/e4 */
export function projectOrderBaked(event: OrderBaked): OrderStatusReadModel {
  return immutable<OrderStatusReadModel>({ orderId: event.orderId, status: "baked" });
}
