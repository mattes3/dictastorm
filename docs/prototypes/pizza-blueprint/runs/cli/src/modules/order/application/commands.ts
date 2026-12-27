import type { ShoppingCartId } from "../../shopping-cart/domain/shopping-cart.ts";
import type { DeliveryAddress } from "../domain/order.ts";

/** m7/c2 */
export interface PlaceOrder {
  readonly shoppingCartId: ShoppingCartId;
  readonly deliveryAddress: DeliveryAddress;
}
