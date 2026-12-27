import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { DeliveryAddress } from "./delivery-address.ts";
import type { OrderId } from "./order-id.ts";

/** Domain Event m7/e2. */
export interface OrderPlaced {
  readonly type: "Order Placed";
  readonly orderId: OrderId;
  readonly lines: readonly { readonly pizzaId: PizzaId; readonly quantity: number }[];
  readonly deliveryAddress: DeliveryAddress;
}
