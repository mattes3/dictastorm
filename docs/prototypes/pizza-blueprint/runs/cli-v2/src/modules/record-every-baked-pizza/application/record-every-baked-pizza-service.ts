import { immutable } from "../../../shared/immutable";
import { fail, ok, type NotFound, type Result } from "../../../shared/result";
import type { OrderService } from "../../order/application/order-service";
import type { PizzaBaked } from "./pizza-baked";

export class RecordEveryBakedPizzaService {
  constructor(
    private readonly orders: Pick<OrderService, "recordBakedPizza">,
    private readonly log: (message: string) => void,
  ) {}

  /** m7/p2/on-e3. A Rejection is only logged, because a Policy issued the Command. */
  onPizzaBaked(event: PizzaBaked): Result<undefined, NotFound> {
    const recorded = this.orders.recordBakedPizza(immutable({ orderId: event.orderId, pizzaId: event.pizzaId }));
    if (recorded.ok) return recorded;
    if (recorded.failure.kind === "not found") return fail(recorded.failure);
    this.log(`Record Baked Pizza was rejected: ${recorded.failure.name ?? recorded.failure.rule}`);
    return ok(undefined);
  }
}
