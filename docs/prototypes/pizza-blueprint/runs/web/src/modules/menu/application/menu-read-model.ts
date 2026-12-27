import { immutable } from "../../../shared/domain/immutable.ts";
import type { Money } from "../../../shared/domain/money.ts";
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

export interface MenuReadModelStore {
  /** There is only one. It is empty until the first pizza is put on it. */
  get(): MenuReadModel;
  save(menu: MenuReadModel): void;
}

export class MenuProjection {
  constructor(private readonly store: MenuReadModelStore) {}

  onPizzaPutOnMenu({ pizzaId, name, price, size }: PizzaPutOnMenu): void {
    this.store.save(immutable({ pizzas: [...this.store.get().pizzas, { pizzaId, name, price, size }] }));
  }
}
