import type { Outcome } from "../../../shared/domain-event.ts";
import { immutable } from "../../../shared/immutable.ts";
import { NotDescribed } from "../../../shared/not-described.ts";
import { ok, reject, unwrap, type Result } from "../../../shared/result.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { DeliveryAddress } from "./delivery-address.ts";
import type { OrderBaked } from "./order-baked.ts";
import { OrderId } from "./order-id.ts";
import { OrderLine } from "./order-line.ts";
import type { OrderPlaced } from "./order-placed.ts";

/** Aggregate m7/k2/aggregate. */
export class Order {
  private constructor(
    readonly id: OrderId,
    private orderLines: readonly OrderLine[],
    readonly deliveryAddress: DeliveryAddress,
  ) {}

  /** Rebuilds a stored Order. */
  static restore(id: OrderId, lines: readonly OrderLine[], deliveryAddress: DeliveryAddress): Order {
    unwrap(Order.checkInvariants(lines));
    return new Order(id, [...lines], immutable({ ...deliveryAddress }));
  }

  get lines(): readonly OrderLine[] {
    return this.orderLines;
  }

  static placeOrder(
    lines: readonly { readonly pizzaId: PizzaId; readonly quantity: number }[],
    deliveryAddress: DeliveryAddress,
  ): Result<Outcome<Order, OrderPlaced>> {
    const orderLines = lines.map((line) => new OrderLine(line.pizzaId, line.quantity, false));
    const checked = Order.checkInvariants(orderLines);
    if (!checked.ok) return checked;

    const order = new Order(OrderId.create(), orderLines, immutable({ ...deliveryAddress }));
    return ok({
      value: order,
      events: [
        immutable({
          type: "Order Placed",
          orderId: order.id,
          lines: orderLines.map(({ pizzaId, quantity }) => ({ pizzaId, quantity })),
          deliveryAddress: order.deliveryAddress,
        }),
      ],
    });
  }

  recordBakedPizza(pizzaId: PizzaId): Result<Outcome<void, OrderBaked>> {
    // GAP: m7/k2/aggregate/record-baked-pizza - what happens if the Order has no line for this pizza is not said.
    if (!this.orderLines.some((line) => line.pizzaId.equals(pizzaId))) {
      throw new NotDescribed("m7/k2/aggregate/record-baked-pizza: pizza without an Order Line");
    }
    this.orderLines = this.orderLines.map((line) =>
      line.pizzaId.equals(pizzaId) ? new OrderLine(line.pizzaId, line.quantity, true) : line,
    );
    // GAP: m7/k2/aggregate/record-baked-pizza - a repeated report for a baked Order hands over
    // Order Baked again, because the steps, taken literally, say so.
    const allBaked = this.orderLines.every((line) => line.baked);
    return ok({
      value: undefined,
      events: allBaked ? [immutable({ type: "Order Baked", orderId: this.id })] : [],
    });
  }

  private static checkInvariants(lines: readonly OrderLine[]): Result<void> {
    if (lines.length > 0) return ok(undefined);
    // GAP: m7/k2/aggregate - the Rejection for this rule has no name.
    return reject({
      kind: "unnamed rejection",
      elementId: "m7/k2/aggregate",
      rule: "An Order has at least one Order Line.",
    });
  }
}
