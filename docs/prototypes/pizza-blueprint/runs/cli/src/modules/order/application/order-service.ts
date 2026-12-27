import type { EventPublisher, Transaction } from "../../../shared/ports.ts";
import { fail, notFound, type NotFound, ok, type Rejection, type Result } from "../../../shared/result.ts";
import type { ShoppingCartReadModelStore } from "../../shopping-cart/application/shopping-cart-read-model.ts";
import { OrderLine } from "../domain/order-line.ts";
import type { OrderRepository } from "../domain/order-repository.ts";
import { Order, type OrderId } from "../domain/order.ts";
import type { PlaceOrder } from "./commands.ts";
import { onOrderPlaced, type OrderStatusStore } from "./order-status-read-model.ts";

export class OrderService {
  constructor(
    private readonly orders: OrderRepository,
    private readonly statuses: OrderStatusStore,
    private readonly carts: ShoppingCartReadModelStore,
    private readonly transaction: Transaction,
    private readonly publisher: EventPublisher,
  ) {}

  // NOT DESCRIBED: m7/c2/operation. The lines can only come from the Shopping Cart that the Command names.
  // It returns the ID of the new Order, which the caller needs to look up the Order Status.
  async placeOrder(command: PlaceOrder): Promise<Result<OrderId, Rejection | NotFound>> {
    const result = this.transaction.run(() => {
      const cart = this.carts.find(command.shoppingCartId);
      if (!cart) return fail(notFound("Shopping Cart", command.shoppingCartId));

      const outcome = Order.placeOrder({
        lines: cart.lines.map((line) => new OrderLine(line.pizzaId, line.quantity)),
        deliveryAddress: command.deliveryAddress,
      });
      if (!outcome.ok) return outcome;

      // GAP: m7/h1, Q2 - the Blueprint names no change to the Shopping Cart, so it stays as it is.
      this.orders.add(outcome.value.value);
      for (const event of outcome.value.events) this.statuses.put(onOrderPlaced(event));
      return outcome;
    });
    if (!result.ok) return result;

    await this.publisher.publish(result.value.events);
    return ok(result.value.value.id);
  }
}
