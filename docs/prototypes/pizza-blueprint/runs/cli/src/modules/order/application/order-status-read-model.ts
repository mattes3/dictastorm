import { immutable } from "../../../shared/immutable.ts";
import type { Transaction } from "../../../shared/ports.ts";
import { fail, notFound, type NotFound, ok, type Result } from "../../../shared/result.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { OrderPlaced, PizzaBaked } from "../domain/events.ts";
import type { OrderId } from "../domain/order.ts";

/** Read Model m7/r3 */
export interface OrderStatusReadModel {
  readonly orderId: OrderId;
  readonly status: "placed" | "baked";
}

/**
 * What the Projections keep. "All pizzas are baked" can't be told from the fields of the Read Model,
 * so the pizzas that are still to be baked are stored next to it. They aren't shown.
 */
export interface OrderStatusRecord {
  readonly readModel: OrderStatusReadModel;
  readonly toBake: readonly PizzaId[];
}

export interface OrderStatusStore {
  find(id: OrderId): OrderStatusRecord | undefined;
  put(record: OrderStatusRecord): void;
}

/** Projection of m7/e2 */
export function onOrderPlaced(event: OrderPlaced): OrderStatusRecord {
  return immutable<OrderStatusRecord>({
    readModel: { orderId: event.orderId, status: "placed" },
    toBake: event.lines.map((line) => line.pizzaId),
  });
}

/** Projection of m7/e3. The Kitchen gets one Bake Pizza per line and answers each with one Pizza Baked. */
export function onPizzaBaked(record: OrderStatusRecord, event: PizzaBaked): OrderStatusRecord {
  const toBake = record.toBake.filter((pizzaId) => !pizzaId.equals(event.pizzaId));
  return immutable<OrderStatusRecord>({
    readModel: { orderId: record.readModel.orderId, status: toBake.length === 0 ? "baked" : "placed" },
    toBake,
  });
}

/** Runs the Projection for a Domain Event that comes from outside. */
export class OrderStatusProjector {
  constructor(
    private readonly statuses: OrderStatusStore,
    private readonly transaction: Transaction,
  ) {}

  pizzaBaked(event: PizzaBaked): Result<void, NotFound> {
    return this.transaction.run(() => {
      const record = this.statuses.find(event.orderId);
      if (!record) return fail(notFound("Order", event.orderId));
      this.statuses.put(onPizzaBaked(record, event));
      return ok(undefined);
    });
  }
}
