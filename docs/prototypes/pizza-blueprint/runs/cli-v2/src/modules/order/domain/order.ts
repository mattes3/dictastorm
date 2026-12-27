import { Id } from "../../../shared/id";
import { immutable } from "../../../shared/immutable";
import { NotDescribed } from "../../../shared/not-described";
import { fail, ok, rejection, type Rejection, type Result } from "../../../shared/result";
import type { PizzaId } from "../../menu/domain/pizza";
import type { OrderBaked, OrderPlaced } from "./events";
import { OrderLine } from "./order-line";

export class OrderId extends Id<"Order"> {
  static new(): OrderId {
    return new OrderId(crypto.randomUUID());
  }
}

export type DeliveryAddress = {
  readonly street: string;
  readonly postalCode: string;
  readonly city: string;
};

// GAP: m7/k2/aggregate - the Rejection for an Order without Order Lines has no name yet.
export type OrderRejection = Rejection<undefined>;

/** Aggregate m7/k2/aggregate. Operations return the changed Order and leave this one as it is. */
export class Order {
  private constructor(
    readonly id: OrderId,
    readonly lines: readonly OrderLine[],
    readonly deliveryAddress: DeliveryAddress,
  ) {}

  /** The only way to an Order, so the Invariants always hold. */
  static create(
    id: OrderId,
    lines: readonly OrderLine[],
    deliveryAddress: DeliveryAddress,
  ): Result<Order, OrderRejection> {
    // GAP: m7/k2/aggregate - rejection not named
    if (lines.length === 0) return fail(rejection(undefined, "An Order has at least one Order Line."));
    return ok(new Order(id, lines, deliveryAddress));
  }

  /** m7/k2/aggregate/place-order */
  static placeOrder(
    lines: readonly { readonly pizzaId: PizzaId; readonly quantity: number }[],
    deliveryAddress: DeliveryAddress,
  ): Result<{ value: Order; events: readonly OrderPlaced[] }, OrderRejection> {
    const orderLines = lines.map((line) => new OrderLine(line.pizzaId, line.quantity, false));
    const order = Order.create(OrderId.new(), orderLines, deliveryAddress);
    if (!order.ok) return order;
    const event = immutable<OrderPlaced>({
      type: "Order Placed",
      orderId: order.value.id,
      lines: orderLines.map(({ pizzaId, quantity }) => ({ pizzaId, quantity })),
      deliveryAddress,
    });
    return ok({ value: order.value, events: [event] });
  }

  /** m7/k2/aggregate/record-baked-pizza */
  recordBakedPizza(pizzaId: PizzaId): Result<{ value: Order; events: readonly OrderBaked[] }, OrderRejection> {
    if (!this.lines.some((line) => line.pizzaId.equals(pizzaId))) {
      // GAP: m7/k2/aggregate/record-baked-pizza - what if the Order has no Order Line for this pizza?
      throw new NotDescribed(
        `m7/k2/aggregate/record-baked-pizza, order ${this.id.value} has no line for pizza ${pizzaId.value}`,
      );
    }
    const lines = this.lines.map((line) =>
      line.pizzaId.equals(pizzaId) ? new OrderLine(line.pizzaId, line.quantity, true) : line,
    );
    const order = Order.create(this.id, lines, this.deliveryAddress);
    if (!order.ok) return order;
    // GAP: m7/k2/aggregate/record-baked-pizza - a repeated Pizza Baked hands over Order Baked again. Is that wanted?
    const events = lines.every((line) => line.baked)
      ? [immutable<OrderBaked>({ type: "Order Baked", orderId: this.id })]
      : [];
    return ok({ value: order.value, events });
  }
}
