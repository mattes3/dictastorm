import type { PizzaId } from "../../menu/domain/pizza";
import type { ShoppingCartId } from "../../shopping-cart/domain/shopping-cart";
import type { DeliveryAddress, OrderId } from "../domain/order";

/** Command m7/c2 */
export type PlaceOrder = {
  readonly shoppingCartId: ShoppingCartId;
  readonly deliveryAddress: DeliveryAddress;
};

/** Command m7/c4 */
export type RecordBakedPizza = {
  readonly orderId: OrderId;
  readonly pizzaId: PizzaId;
};
