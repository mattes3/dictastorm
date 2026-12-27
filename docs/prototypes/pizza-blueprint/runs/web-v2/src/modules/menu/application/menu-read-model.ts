import { immutable } from "../../../shared/immutable.ts";
import type { Money } from "../../../shared/money.ts";
import type { PizzaPutOnMenu } from "../domain/pizza-put-on-menu.ts";
import type { PizzaId, PizzaSize } from "../domain/pizza.ts";

/** Read Model m4/r1. */
export interface MenuReadModel {
  readonly pizzas: readonly {
    readonly pizzaId: PizzaId;
    readonly name: string;
    readonly price: Money;
    readonly size: PizzaSize;
  }[];
}

export interface MenuReadModelStore {
  /** There is exactly one. It has no pizzas until the first one is put on the Menu. */
  get(): MenuReadModel;
  save(menu: MenuReadModel): void;
}

export function projectPizzaPutOnMenu(menu: MenuReadModel, event: PizzaPutOnMenu): MenuReadModel {
  const { pizzaId, name, price, size } = event;
  return immutable({ pizzas: [...menu.pizzas, { pizzaId, name, price, size }] });
}
