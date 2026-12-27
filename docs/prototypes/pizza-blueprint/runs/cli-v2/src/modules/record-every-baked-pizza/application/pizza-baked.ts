import type { PizzaId } from "../../menu/domain/pizza";
import type { OrderId } from "../../order/domain/order";

/** Domain Event m7/e3, sent by the Kitchen */
export type PizzaBaked = {
  readonly type: "Pizza Baked";
  readonly orderId: OrderId;
  readonly pizzaId: PizzaId;
};
