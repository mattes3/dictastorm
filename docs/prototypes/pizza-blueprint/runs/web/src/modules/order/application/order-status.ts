import { immutable } from "../../../shared/domain/immutable.ts";
import { notFound, ok, type Rejection, type Result } from "../../../shared/domain/result.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { OrderId, OrderPlaced } from "../domain/order.ts";

/** m7/e3, sent by the Kitchen */
export interface PizzaBaked {
  readonly type: "Pizza Baked";
  readonly orderId: OrderId;
  readonly pizzaId: PizzaId;
}

/** Read Model m7/r3 */
export interface OrderStatus {
  readonly orderId: OrderId;
  readonly status: "placed" | "baked";
}

/** What is stored: the Read Model and what the projection has to remember to know "all pizzas". */
export interface StoredOrderStatus extends OrderStatus {
  readonly notYetBaked: readonly PizzaId[];
}

export interface OrderStatusStore {
  find(id: OrderId): StoredOrderStatus | undefined;
  save(status: StoredOrderStatus): void;
}

export class OrderStatusProjection {
  constructor(private readonly store: OrderStatusStore) {}

  onOrderPlaced({ orderId, lines }: OrderPlaced): void {
    this.store.save(immutable({ orderId, status: "placed", notYetBaked: lines.map((line) => line.pizzaId) }));
  }

  /**
   * The Kitchen gets one Bake Pizza per line, and Pizza Baked results from Bake Pizza.
   * So one event covers one line, whatever its quantity.
   */
  onPizzaBaked({ orderId, pizzaId }: PizzaBaked): Result<void, Rejection> {
    const current = this.store.find(orderId);
    if (!current) return notFound("Order");

    const notYetBaked = current.notYetBaked.filter((waiting) => !waiting.equals(pizzaId));
    this.store.save(
      immutable({ orderId, status: notYetBaked.length === 0 ? "baked" : current.status, notYetBaked }),
    );
    return ok(undefined);
  }
}
