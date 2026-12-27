import type { Money } from "../../../shared/money";
import type { PizzaId, PizzaSize } from "./pizza";

/** Domain Event m4/e1 */
export type PizzaPutOnMenu = {
  readonly type: "Pizza Put on Menu";
  readonly pizzaId: PizzaId;
  readonly name: string;
  readonly price: Money;
  readonly size: PizzaSize;
};
