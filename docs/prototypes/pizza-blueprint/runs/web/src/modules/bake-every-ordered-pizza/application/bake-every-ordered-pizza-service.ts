import { immutable } from "../../../shared/domain/immutable.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { OrderId, OrderPlaced } from "../../order/domain/order.ts";

/** Command m7/c3 */
export interface BakePizza {
  readonly orderId: OrderId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
}

/** Gateway to the System m7/s1 */
export interface KitchenGateway {
  bakePizza(command: BakePizza): void;
}

/** Policy m7/p1. It has no domain objects, so this module has no domain/ folder. */
export class BakeEveryOrderedPizzaService {
  constructor(private readonly kitchen: KitchenGateway) {}

  /** m7/p1/on-e2 */
  onOrderPlaced({ orderId, lines }: OrderPlaced): void {
    for (const { pizzaId, quantity } of lines) {
      this.kitchen.bakePizza(immutable({ orderId, pizzaId, quantity }));
    }
  }
}
