import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { OrderId } from "../../order/domain/order-id.ts";

/** Domain Event m7/e3, produced by the Kitchen. */
export interface PizzaBaked {
  readonly type: "Pizza Baked";
  readonly orderId: OrderId;
  readonly pizzaId: PizzaId;
}
