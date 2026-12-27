import { NotDescribed } from "../../../shared/domain/errors.ts";
import { immutable } from "../../../shared/domain/immutable.ts";
import type { Money } from "../../../shared/domain/money.ts";
import type { MenuReadModelStore } from "../../menu/application/menu-read-model.ts";
import { LineItem } from "../domain/line-item.ts";
import type { PizzaAdded, ShoppingCartId } from "../domain/shopping-cart.ts";

/** Read Model m7/r2 */
export interface ShoppingCartReadModel {
  readonly lines: readonly LineItem[];
  readonly total: Money;
}

export interface ShoppingCartReadModelStore {
  find(id: ShoppingCartId): ShoppingCartReadModel | undefined;
  save(id: ShoppingCartId, shoppingCart: ShoppingCartReadModel): void;
}

export class ShoppingCartProjection {
  constructor(
    private readonly store: ShoppingCartReadModelStore,
    private readonly menu: MenuReadModelStore,
  ) {}

  // NOT DESCRIBED: the steps. The lines follow the aggregate. The event carries no price, and the
  // Menu is the only place that has one. No operation changes a price, so it is always the same.
  onPizzaAdded({ shoppingCartId, pizzaId, quantity }: PizzaAdded): void {
    const pizza = this.menu.get().pizzas.find((candidate) => candidate.pizzaId.equals(pizzaId));
    if (!pizza) throw new Error(`Pizza ${pizzaId} was added to a Shopping Cart but isn't on the Menu.`);
    const added = pizza.price.times(quantity);

    const current = this.store.find(shoppingCartId);
    if (!current) {
      this.store.save(shoppingCartId, immutable({ lines: [new LineItem(pizzaId, quantity)], total: added }));
      return;
    }

    // GAP: m7/r2 (a total is one amount of money, but prices may have different currencies)
    if (current.total.currency !== added.currency) {
      throw new NotDescribed("Projection of Pizza Added, for a total in more than one currency");
    }

    const known = current.lines.some((line) => line.pizzaId.equals(pizzaId));
    const lines = known
      ? current.lines.map((line) => (line.pizzaId.equals(pizzaId) ? line.increaseQuantity(quantity) : line))
      : [...current.lines, new LineItem(pizzaId, quantity)];
    this.store.save(shoppingCartId, immutable({ lines, total: current.total.plus(added) }));
  }
}
