import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { ShoppingCartId } from "./shopping-cart.ts";

/** m7/e1. The quantity is what was added, not what the Line Item now holds. */
export interface PizzaAdded {
  readonly type: "Pizza Added";
  readonly shoppingCartId: ShoppingCartId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
}
