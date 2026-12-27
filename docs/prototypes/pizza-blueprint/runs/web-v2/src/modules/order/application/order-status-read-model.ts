import { immutable } from "../../../shared/immutable.ts";
import type { OrderBaked } from "../domain/order-baked.ts";
import type { OrderId } from "../domain/order-id.ts";
import type { OrderPlaced } from "../domain/order-placed.ts";

/** Read Model m7/r3. */
export interface OrderStatusReadModel {
  readonly orderId: OrderId;
  readonly status: "placed" | "baked";
}

export interface OrderStatusReadModelStore {
  find(id: OrderId): OrderStatusReadModel | undefined;
  save(status: OrderStatusReadModel): void;
}

export function projectOrderPlaced(event: OrderPlaced): OrderStatusReadModel {
  return immutable({ orderId: event.orderId, status: "placed" });
}

export function projectOrderBaked(event: OrderBaked): OrderStatusReadModel {
  return immutable({ orderId: event.orderId, status: "baked" });
}
