import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { ShoppingCartId } from "./shopping-cart-id.ts";

/** Domain Event m7/e1. */
export interface PizzaAdded {
  readonly type: "Pizza Added";
  readonly shoppingCartId: ShoppingCartId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
}
