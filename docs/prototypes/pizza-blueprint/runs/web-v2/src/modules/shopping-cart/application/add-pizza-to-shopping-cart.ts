import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { ShoppingCartId } from "../domain/shopping-cart-id.ts";

/** Command m7/c1. */
export interface AddPizzaToShoppingCart {
  readonly shoppingCartId: ShoppingCartId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
  // GAP: m7/c1 - type undecided.
  readonly specialWishes?: unknown;
}
