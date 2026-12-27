import { immutable } from "../../../shared/immutable.ts";
import type { OrderPlaced } from "../../order/domain/events.ts";
import type { BakePizza, KitchenGateway } from "./kitchen-gateway.ts";

export class BakeEveryOrderedPizzaService {
  constructor(private readonly kitchen: KitchenGateway) {}

  /** m7/p1/on-e2 */
  async onOrderPlaced(event: OrderPlaced): Promise<void> {
    for (const { pizzaId, quantity } of event.lines) {
      await this.kitchen.bakePizza(immutable<BakePizza>({ orderId: event.orderId, pizzaId, quantity }));
    }
  }
}
