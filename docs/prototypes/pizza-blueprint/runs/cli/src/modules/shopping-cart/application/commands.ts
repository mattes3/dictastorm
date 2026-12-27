import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { ShoppingCartId } from "../domain/shopping-cart.ts";

/** m7/c1 */
export interface AddPizzaToShoppingCart {
  readonly shoppingCartId: ShoppingCartId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
  // GAP: m7/c1 "special wishes" - the type is undecided, so no value fits yet.
  readonly specialWishes?: never;
}
