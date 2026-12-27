import type { Money } from "../../../shared/money";
import type { PizzaSize } from "../domain/pizza";

/** Command m4/c1 */
export type PutPizzaOnMenu = {
  readonly name: string;
  readonly price: Money;
  readonly size: PizzaSize;
};
