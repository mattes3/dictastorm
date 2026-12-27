import type { EventPublisher, Transaction } from "../../../shared/ports.ts";
import { notFound, ok, type Result } from "../../../shared/result.ts";
import type { ShoppingCartReadModelStore } from "../../shopping-cart/application/shopping-cart-read-model.ts";
import type { OrderId } from "../domain/order-id.ts";
import type { OrderRepository } from "../domain/order-repository.ts";
import { Order } from "../domain/order.ts";
import { projectOrderBaked, projectOrderPlaced, type OrderStatusReadModelStore } from "./order-status-read-model.ts";
import type { PlaceOrder } from "./place-order.ts";
import type { RecordBakedPizza } from "./record-baked-pizza.ts";

export class OrderService {
  constructor(
    private readonly orders: OrderRepository,
    private readonly orderStatuses: OrderStatusReadModelStore,
    private readonly cartReadModels: Pick<ShoppingCartReadModelStore, "find">,
    private readonly transaction: Transaction,
    private readonly events: EventPublisher,
  ) {}

  // NOT DESCRIBED: m7/c2/operation - follows what the Blueprint says about every operation of an Application Service.
  // GAP: m7/c2 - what becomes of the Shopping Cart is not said: it stays as it is and can be ordered again.
  placeOrder(command: PlaceOrder): Result<OrderId> {
    const cart = this.cartReadModels.find(command.shoppingCartId);
    if (!cart) return notFound("Shopping Cart");
    const outcome = Order.placeOrder(cart.lines, command.deliveryAddress);
    if (!outcome.ok) return outcome;

    const { value: order, events } = outcome.value;
    this.transaction.run(() => {
      this.orders.add(order);
      for (const event of events) this.orderStatuses.save(projectOrderPlaced(event));
    });
    this.events.publish(events);
    return ok(order.id);
  }

  // NOT DESCRIBED: m7/c4/operation - follows what the Blueprint says about every operation of an Application Service.
  recordBakedPizza(command: RecordBakedPizza): Result<void> {
    const order = this.orders.findById(command.orderId);
    if (!order) return notFound("Order");
    const outcome = order.recordBakedPizza(command.pizzaId);
    if (!outcome.ok) return outcome;

    const { events } = outcome.value;
    this.transaction.run(() => {
      this.orders.add(order);
      for (const event of events) this.orderStatuses.save(projectOrderBaked(event));
    });
    this.events.publish(events);
    return ok(undefined);
  }
}
