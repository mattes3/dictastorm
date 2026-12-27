import { immutable } from "../../../shared/immutable";
import type { Money } from "../../../shared/money";
import type { PizzaPutOnMenu } from "../domain/events";
import type { PizzaId, PizzaSize } from "../domain/pizza";

/** Read Model m4/r1 */
export type MenuReadModel = {
  readonly pizzas: readonly {
    readonly pizzaId: PizzaId;
    readonly name: string;
    readonly price: Money;
    readonly size: PizzaSize;
  }[];
};

/** There is only one Menu, so it needs no key. It is empty until the first pizza is put on it. */
export interface MenuReadModelStore {
  find(): MenuReadModel;
  save(menu: MenuReadModel): void;
}

/** Projection of m4/e1 */
export function projectPizzaPutOnMenu(menu: MenuReadModel, event: PizzaPutOnMenu): MenuReadModel {
  const { pizzaId, name, price, size } = event;
  return immutable({ pizzas: [...menu.pizzas, { pizzaId, name, price, size }] });
}
