import type { OrderId } from "./order-id.ts";

/** Domain Event m7/e4. */
export interface OrderBaked {
  readonly type: "Order Baked";
  readonly orderId: OrderId;
}
