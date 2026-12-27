import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { OrderId } from "../domain/order-id.ts";

/** Command m7/c4. */
export interface RecordBakedPizza {
  readonly orderId: OrderId;
  readonly pizzaId: PizzaId;
}
