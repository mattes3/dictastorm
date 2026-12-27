import type { BakeEveryOrderedPizzaService } from "../../modules/bake-every-ordered-pizza/application/bake-every-ordered-pizza-service.ts";
import type { OrderPlaced } from "../../modules/order/domain/order.ts";
import type { InProcessEventBus } from "./in-process-event-bus.ts";

/** Event subscription adapter: m7/e2 calls m7/p1/on-e2 */
export function subscribeBakeEveryOrderedPizza(
  eventBus: InProcessEventBus,
  service: BakeEveryOrderedPizzaService,
): void {
  eventBus.subscribe<OrderPlaced>("Order Placed", (event) => service.onOrderPlaced(event));
}
