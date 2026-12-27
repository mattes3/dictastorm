import { immutable } from "../../../shared/immutable";
import type { OrderPlaced } from "../../order/domain/events";
import type { Kitchen } from "./kitchen";

export class BakeEveryOrderedPizzaService {
  constructor(private readonly kitchen: Kitchen) {}

  /** m7/p1/on-e2 */
  onOrderPlaced(event: OrderPlaced): void {
    for (const { pizzaId, quantity } of event.lines) {
      this.kitchen.bakePizza(immutable({ orderId: event.orderId, pizzaId, quantity }));
    }
  }
}
