import type { PizzaId } from "../../menu/domain/pizza";
import type { ShoppingCartId } from "../domain/shopping-cart";

/** Command m7/c1 */
export type AddPizzaToShoppingCart = {
  readonly shoppingCartId: ShoppingCartId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
  // GAP: m7/c1 - type undecided
  readonly specialWishes?: unknown;
};
