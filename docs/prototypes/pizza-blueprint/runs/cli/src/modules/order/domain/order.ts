import type { Outcome } from "../../../shared/domain-event.ts";
import { InvariantViolated } from "../../../shared/errors.ts";
import { Id } from "../../../shared/id.ts";
import { immutable } from "../../../shared/immutable.ts";
import { ok, type Rejection, type Result } from "../../../shared/result.ts";
import type { OrderPlaced } from "./events.ts";
import type { OrderLine } from "./order-line.ts";

export class OrderId extends Id {
  protected declare readonly brand: "Order";

  static next(): OrderId {
    return new OrderId(crypto.randomUUID());
  }
}

export interface DeliveryAddress {
  readonly street: string;
  readonly postalCode: string;
  readonly city: string;
}

export interface PlaceOrderInputs {
  /** What the Shopping Cart of the Command holds. */
  readonly lines: readonly OrderLine[];
  readonly deliveryAddress: DeliveryAddress;
}

/** Aggregate m7/k2/aggregate */
export class Order {
  constructor(
    readonly id: OrderId,
    readonly lines: readonly OrderLine[],
    readonly deliveryAddress: DeliveryAddress,
  ) {
    if (lines.length === 0) throw new InvariantViolated("An Order has at least one Order Line.");
  }

  // NOT DESCRIBED: m7/k2/aggregate/place-order. The fields of the Order and of the Domain Event leave one body.
  static placeOrder(inputs: PlaceOrderInputs): Result<Outcome<Order, OrderPlaced>, Rejection> {
    const order = new Order(OrderId.next(), inputs.lines, inputs.deliveryAddress);
    return ok({
      value: order,
      events: [
        immutable<OrderPlaced>({
          type: "Order Placed",
          orderId: order.id,
          lines: order.lines.map(({ pizzaId, quantity }) => ({ pizzaId, quantity })),
          deliveryAddress: { ...order.deliveryAddress },
        }),
      ],
    });
  }
}
