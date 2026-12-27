import type { BakeEveryOrderedPizzaService } from "../../modules/bake-every-ordered-pizza/application/bake-every-ordered-pizza-service.ts";
import type { OrderPlaced } from "../../modules/order/domain/order-placed.ts";
import type { InProcessEventBus } from "./event-bus.ts";

/** Event subscription adapter: Order Placed (m7/e2) calls the Policy m7/p1. */
export function subscribeToOrderPlaced(
  bus: InProcessEventBus,
  policy: Pick<BakeEveryOrderedPizzaService, "onOrderPlaced">,
): void {
  bus.subscribe<OrderPlaced>("Order Placed", (event) => policy.onOrderPlaced(event));
}
