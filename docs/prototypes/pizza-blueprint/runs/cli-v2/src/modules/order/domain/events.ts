import type { PizzaId } from "../../menu/domain/pizza";
import type { DeliveryAddress, OrderId } from "./order";

/** Domain Event m7/e2 */
export type OrderPlaced = {
  readonly type: "Order Placed";
  readonly orderId: OrderId;
  readonly lines: readonly { readonly pizzaId: PizzaId; readonly quantity: number }[];
  readonly deliveryAddress: DeliveryAddress;
};

/** Domain Event m7/e4 */
export type OrderBaked = {
  readonly type: "Order Baked";
  readonly orderId: OrderId;
};
