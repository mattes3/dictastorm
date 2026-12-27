import { immutable } from "../../../shared/immutable.ts";
import type { Money } from "../../../shared/money.ts";
import type { PizzaPutOnMenu } from "../domain/events.ts";
import type { PizzaId, PizzaSize } from "../domain/pizza.ts";

/** Read Model m4/r1 */
export interface MenuReadModel {
  readonly pizzas: readonly {
    readonly pizzaId: PizzaId;
    readonly name: string;
    readonly price: Money;
    readonly size: PizzaSize;
  }[];
}

/** There is only one Menu. Before the first pizza it is empty. */
export interface MenuReadModelStore {
  get(): MenuReadModel;
  put(menu: MenuReadModel): void;
}

/** Projection of m4/e1 */
export function onPizzaPutOnMenu(menu: MenuReadModel, event: PizzaPutOnMenu): MenuReadModel {
  const { pizzaId, name, price, size } = event;
  return immutable<MenuReadModel>({ pizzas: [...menu.pizzas, { pizzaId, name, price, size }] });
}
