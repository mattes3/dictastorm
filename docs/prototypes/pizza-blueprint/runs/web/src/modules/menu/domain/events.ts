import type { Money } from "../../../shared/domain/money.ts";
import type { PizzaId, PizzaSize } from "./pizza.ts";

/** m4/e1 */
export interface PizzaPutOnMenu {
  readonly type: "Pizza Put on Menu";
  readonly pizzaId: PizzaId;
  readonly name: string;
  readonly price: Money;
  readonly size: PizzaSize;
}
