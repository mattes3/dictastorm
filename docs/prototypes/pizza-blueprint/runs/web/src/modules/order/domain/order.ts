import type { Outcome } from "../../../shared/domain/domain-event.ts";
import { InvariantViolated } from "../../../shared/domain/errors.ts";
import { Id } from "../../../shared/domain/id.ts";
import { immutable } from "../../../shared/domain/immutable.ts";
import { ok } from "../../../shared/domain/result.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";

export class OrderId extends Id<"Order"> {
  static generate(): OrderId {
    return new OrderId(crypto.randomUUID());
  }
}

export interface DeliveryAddress {
  readonly street: string;
  readonly postalCode: string;
  readonly city: string;
}

/** Value Object m7/k2/order-line */
export class OrderLine {
  constructor(
    readonly pizzaId: PizzaId,
    readonly quantity: number,
  ) {
    Object.freeze(this);
  }
}

/** m7/e2 */
export interface OrderPlaced {
  readonly type: "Order Placed";
  readonly orderId: OrderId;
  readonly lines: readonly { readonly pizzaId: PizzaId; readonly quantity: number }[];
  readonly deliveryAddress: DeliveryAddress;
}

/** Aggregate m7/k2/aggregate */
export class Order {
  readonly lines: readonly OrderLine[];
  readonly deliveryAddress: DeliveryAddress;

  constructor(
    readonly id: OrderId,
    lines: readonly OrderLine[],
    deliveryAddress: DeliveryAddress,
  ) {
    if (lines.length === 0) throw new InvariantViolated("An Order has at least one Order Line.");
    this.lines = Object.freeze([...lines]);
    this.deliveryAddress = Object.freeze({ ...deliveryAddress });
  }

  /** m7/k2/aggregate/place-order */
  // NOT DESCRIBED: the steps. The lines can only come from the Shopping Cart that the Command names.
  static placeOrder(input: {
    readonly lines: readonly OrderLine[];
    readonly deliveryAddress: DeliveryAddress;
  }): Outcome<Order, OrderPlaced> {
    const order = new Order(OrderId.generate(), input.lines, input.deliveryAddress);
    return ok({
      value: order,
      events: [
        immutable<OrderPlaced>({
          type: "Order Placed",
          orderId: order.id,
          lines: order.lines.map(({ pizzaId, quantity }) => ({ pizzaId, quantity })),
          deliveryAddress: order.deliveryAddress,
        }),
      ],
    });
  }
}

/** m7/k2/repository */
export interface OrderRepository {
  findById(id: OrderId): Order | undefined;
  /** Replaces an Order with the same ID. */
  add(order: Order): void;
  /** Removing one that is gone is no error. */
  remove(id: OrderId): void;
}
