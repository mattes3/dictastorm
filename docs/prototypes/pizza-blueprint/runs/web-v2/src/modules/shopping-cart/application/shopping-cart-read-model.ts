import { immutable } from "../../../shared/immutable.ts";
import type { Money } from "../../../shared/money.ts";
import { NotDescribed } from "../../../shared/not-described.ts";
import { unwrap } from "../../../shared/result.ts";
import type { MenuReadModel } from "../../menu/application/menu-read-model.ts";
import { LineItem } from "../domain/line-item.ts";
import type { PizzaAdded } from "../domain/pizza-added.ts";
import type { ShoppingCartId } from "../domain/shopping-cart-id.ts";

/** Read Model m7/r2. */
export interface ShoppingCartReadModel {
  readonly lines: readonly LineItem[];
  readonly total: Money;
}

export interface ShoppingCartReadModelStore {
  find(id: ShoppingCartId): ShoppingCartReadModel | undefined;
  save(id: ShoppingCartId, cart: ShoppingCartReadModel): void;
}

export function projectPizzaAdded(
  cart: ShoppingCartReadModel | undefined,
  event: PizzaAdded,
  menu: MenuReadModel,
): ShoppingCartReadModel {
  const before = cart?.lines ?? [];
  const lines = before.some((line) => line.pizzaId.equals(event.pizzaId))
    ? before.map((line) =>
        line.pizzaId.equals(event.pizzaId) ? unwrap(line.increaseQuantity(event.quantity)) : line,
      )
    : [...before, unwrap(LineItem.create(event.pizzaId, event.quantity))];
  return immutable({ lines, total: totalOf(lines, menu) });
}

function totalOf(lines: readonly LineItem[], menu: MenuReadModel): Money {
  return lines
    .map((line) => {
      const pizza = menu.pizzas.find((candidate) => candidate.pizzaId.equals(line.pizzaId));
      // GAP: m7/c1 - what happens to a pizza that is not on the Menu is not said. It has no price.
      if (!pizza) throw new NotDescribed("m7/r2 on m7/e1: total with a pizza that is not on the Menu");
      return pizza.price.times(line.quantity);
    })
    .reduce((sum, amount) => {
      // GAP: m7/r2 - a total over prices in different currencies is not described.
      if (sum.currency !== amount.currency) throw new NotDescribed("m7/r2 on m7/e1: total over several currencies");
      return sum.plus(amount);
    });
}
