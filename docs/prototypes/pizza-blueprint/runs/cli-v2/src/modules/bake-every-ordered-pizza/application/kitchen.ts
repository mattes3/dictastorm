import type { PizzaId } from "../../menu/domain/pizza";
import type { OrderId } from "../../order/domain/order";

/** Command m7/c3 */
export type BakePizza = {
  readonly orderId: OrderId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
};

/** Gateway to the System m7/s1 */
export interface Kitchen {
  bakePizza(command: BakePizza): void;
}
