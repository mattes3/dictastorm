import type { BakeEveryOrderedPizzaService } from "../../modules/bake-every-ordered-pizza/application/bake-every-ordered-pizza-service";
import type { InProcessEventBus } from "./event-bus";

/** Event subscription adapter: m7/e2 calls m7/p1/on-e2. */
export function subscribeToOrderPlaced(
  bus: InProcessEventBus,
  policy: Pick<BakeEveryOrderedPizzaService, "onOrderPlaced">,
): void {
  bus.subscribe("Order Placed", (event) => policy.onOrderPlaced(event));
}
