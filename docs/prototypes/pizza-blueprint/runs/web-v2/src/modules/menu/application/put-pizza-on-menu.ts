import type { Money } from "../../../shared/money.ts";
import type { PizzaSize } from "../domain/pizza.ts";

/** Command m4/c1. */
export interface PutPizzaOnMenu {
  readonly name: string;
  readonly price: Money;
  readonly size: PizzaSize;
}
