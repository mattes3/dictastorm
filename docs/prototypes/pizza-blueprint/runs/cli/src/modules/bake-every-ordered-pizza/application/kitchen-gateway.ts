import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { OrderId } from "../../order/domain/order.ts";

/** m7/c3 */
export interface BakePizza {
  readonly orderId: OrderId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
}

/** Gateway to the System m7/s1 */
export interface KitchenGateway {
  bakePizza(command: BakePizza): Promise<void>;
}
