import type { ShoppingCartId } from "../../shopping-cart/domain/shopping-cart-id.ts";
import type { DeliveryAddress } from "../domain/delivery-address.ts";

/** Command m7/c2. */
export interface PlaceOrder {
  readonly shoppingCartId: ShoppingCartId;
  readonly deliveryAddress: DeliveryAddress;
}
