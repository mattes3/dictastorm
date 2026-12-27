import type { EventPublisher, Transaction } from "../../../shared/application";
import { fail, notFound, ok, type NotFound, type Result } from "../../../shared/result";
import type { ShoppingCartReadModelStore } from "../../shopping-cart/application/shopping-cart-read-model";
import type { OrderBaked, OrderPlaced } from "../domain/events";
import { Order, type OrderId, type OrderRejection } from "../domain/order";
import type { OrderRepository } from "../domain/order-repository";
import type { PlaceOrder, RecordBakedPizza } from "./commands";
import { projectOrderBaked, projectOrderPlaced, type OrderStatusReadModelStore } from "./order-status-read-model";

export class OrderService {
  constructor(
    private readonly transaction: Transaction,
    private readonly orders: OrderRepository,
    private readonly orderStatusReadModels: OrderStatusReadModelStore,
    private readonly cartReadModels: ShoppingCartReadModelStore,
    private readonly events: EventPublisher<OrderPlaced | OrderBaked>,
  ) {}

  /** m7/c2/operation */
  // NOT DESCRIBED: the steps follow from the Blueprint's general rule for operations of an Application Service.
  // GAP: m7/h1 - the Shopping Cart stays as it is, so it can be changed and ordered again.
  placeOrder(command: PlaceOrder): Result<OrderId, OrderRejection | NotFound> {
    const outcome = this.transaction.run(() => {
      const cart = this.cartReadModels.find(command.shoppingCartId);
      if (!cart) return fail(notFound(`Shopping Cart ${command.shoppingCartId.value}`));
      const placed = Order.placeOrder(cart.lines, command.deliveryAddress);
      if (!placed.ok) return placed;
      this.orders.add(placed.value.value);
      for (const event of placed.value.events) this.orderStatusReadModels.save(projectOrderPlaced(event));
      return placed;
    });
    if (!outcome.ok) return outcome;
    this.events.publish(outcome.value.events);
    return ok(outcome.value.value.id);
  }

  /** m7/c4/operation */
  // NOT DESCRIBED: the steps follow from the Blueprint's general rule for operations of an Application Service.
  recordBakedPizza(command: RecordBakedPizza): Result<undefined, OrderRejection | NotFound> {
    const outcome = this.transaction.run(() => {
      const order = this.orders.findById(command.orderId);
      if (!order) return fail(notFound(`Order ${command.orderId.value}`));
      const changed = order.recordBakedPizza(command.pizzaId);
      if (!changed.ok) return changed;
      this.orders.add(changed.value.value);
      for (const event of changed.value.events) this.orderStatusReadModels.save(projectOrderBaked(event));
      return changed;
    });
    if (!outcome.ok) return outcome;
    this.events.publish(outcome.value.events);
    return ok(undefined);
  }
}
