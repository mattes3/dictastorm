import { runOperation, type EventBus, type Transaction } from "../../../shared/application/run-operation.ts";
import { notFound, ok, type Rejection, type Result } from "../../../shared/domain/result.ts";
import type { ShoppingCartReadModelStore } from "../../shopping-cart/application/shopping-cart-read-model.ts";
import type { ShoppingCartId } from "../../shopping-cart/domain/shopping-cart.ts";
import { Order, OrderLine, type DeliveryAddress, type OrderId, type OrderRepository } from "../domain/order.ts";
import type { OrderStatusProjection } from "./order-status.ts";

/** Command m7/c2 */
export interface PlaceOrder {
  readonly shoppingCartId: ShoppingCartId;
  readonly deliveryAddress: DeliveryAddress;
}

export class OrderService {
  constructor(
    private readonly transaction: Transaction,
    private readonly eventBus: EventBus,
    private readonly orders: OrderRepository,
    private readonly shoppingCarts: ShoppingCartReadModelStore,
    private readonly projection: OrderStatusProjection,
  ) {}

  /** m7/c2/operation. Returns the ID of the new Order, so that its status can be looked up. */
  // NOT DESCRIBED: the steps. The Customer sees the Shopping Cart (m7/r2) to issue Place Order,
  // so the lines come from that Read Model. The Shopping Cart itself stays as it is.
  placeOrder(command: PlaceOrder): Result<OrderId, Rejection> {
    return runOperation(this.transaction, this.eventBus, () => {
      const shoppingCart = this.shoppingCarts.find(command.shoppingCartId);
      if (!shoppingCart) return notFound("Shopping Cart");

      const outcome = Order.placeOrder({
        lines: shoppingCart.lines.map((line) => new OrderLine(line.pizzaId, line.quantity)),
        deliveryAddress: command.deliveryAddress,
      });
      if (!outcome.ok) return outcome;

      this.orders.add(outcome.value.value);
      for (const event of outcome.value.events) this.projection.onOrderPlaced(event);
      return ok({ value: outcome.value.value.id, events: outcome.value.events });
    });
  }
}
