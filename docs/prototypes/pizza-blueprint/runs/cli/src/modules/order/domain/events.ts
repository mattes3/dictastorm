import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { DeliveryAddress, OrderId } from "./order.ts";

/** m7/e2 */
export interface OrderPlaced {
  readonly type: "Order Placed";
  readonly orderId: OrderId;
  readonly lines: readonly { readonly pizzaId: PizzaId; readonly quantity: number }[];
  readonly deliveryAddress: DeliveryAddress;
}

/** m7/e3, sent by the Kitchen */
export interface PizzaBaked {
  readonly type: "Pizza Baked";
  readonly orderId: OrderId;
  readonly pizzaId: PizzaId;
}
