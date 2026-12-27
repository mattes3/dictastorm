import { immutable } from "../../../shared/immutable.ts";
import type { OrderPlaced } from "../../order/domain/order-placed.ts";
import type { KitchenGateway } from "./kitchen-gateway.ts";

/** Policy m7/p1. */
export class BakeEveryOrderedPizzaService {
  constructor(private readonly kitchen: KitchenGateway) {}

  onOrderPlaced(event: OrderPlaced): void {
    for (const { pizzaId, quantity } of event.lines) {
      this.kitchen.bakePizza(immutable({ orderId: event.orderId, pizzaId, quantity }));
    }
  }
}
