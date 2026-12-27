import type { ShoppingCartId } from "./shopping-cart-id.ts";
import type { ShoppingCart } from "./shopping-cart.ts";

export interface ShoppingCartRepository {
  findById(id: ShoppingCartId): ShoppingCart | undefined;
  /** Replaces a Shopping Cart with the same ID. */
  add(cart: ShoppingCart): void;
  remove(id: ShoppingCartId): void;
}
