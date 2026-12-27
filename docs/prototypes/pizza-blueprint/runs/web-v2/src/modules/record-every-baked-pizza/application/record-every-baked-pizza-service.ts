import { immutable } from "../../../shared/immutable.ts";
import type { Log } from "../../../shared/ports.ts";
import type { OrderService } from "../../order/application/order-service.ts";
import type { PizzaBaked } from "./pizza-baked.ts";

/** Policy m7/p2. */
export class RecordEveryBakedPizzaService {
  constructor(
    private readonly orders: Pick<OrderService, "recordBakedPizza">,
    private readonly log: Log,
  ) {}

  onPizzaBaked(event: PizzaBaked): void {
    const result = this.orders.recordBakedPizza(immutable({ orderId: event.orderId, pizzaId: event.pizzaId }));
    // A Policy issued the Command, so a Rejection is only logged.
    if (!result.ok) {
      this.log.error(`Record Baked Pizza was rejected on ${JSON.stringify(event)}`, result.rejection);
    }
  }
}
