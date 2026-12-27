import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { OrderId } from "../../order/domain/order-id.ts";

/** Command m7/c3, handled by the Kitchen. */
export interface BakePizza {
  readonly orderId: OrderId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
}
