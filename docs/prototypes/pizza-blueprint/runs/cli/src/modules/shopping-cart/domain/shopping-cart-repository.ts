import type { ShoppingCart, ShoppingCartId } from "./shopping-cart.ts";

/** m7/k1/repository */
export interface ShoppingCartRepository {
  findById(id: ShoppingCartId): ShoppingCart | undefined;
  add(cart: ShoppingCart): void;
  remove(id: ShoppingCartId): void;
}
