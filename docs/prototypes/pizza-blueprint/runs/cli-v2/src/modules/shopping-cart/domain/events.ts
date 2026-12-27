import type { PizzaId } from "../../menu/domain/pizza";
import type { ShoppingCartId } from "./shopping-cart";

/** Domain Event m7/e1 */
export type PizzaAdded = {
  readonly type: "Pizza Added";
  readonly shoppingCartId: ShoppingCartId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
};
