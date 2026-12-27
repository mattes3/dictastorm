import { immutable } from "../../../shared/immutable";
import type { Money } from "../../../shared/money";
import { NotDescribed } from "../../../shared/not-described";
import { unwrap } from "../../../shared/result";
import type { MenuReadModel } from "../../menu/application/menu-read-model";
import type { PizzaAdded } from "../domain/events";
import { LineItem } from "../domain/line-item";
import type { ShoppingCartId } from "../domain/shopping-cart";

/** Read Model m7/r2 */
export type ShoppingCartReadModel = {
  readonly lines: readonly LineItem[];
  readonly total: Money;
};

export interface ShoppingCartReadModelStore {
  find(id: ShoppingCartId): ShoppingCartReadModel | undefined;
  save(id: ShoppingCartId, cart: ShoppingCartReadModel): void;
}

/** Projection of m7/e1 */
export function projectPizzaAdded(
  cart: ShoppingCartReadModel | undefined,
  event: PizzaAdded,
  menu: MenuReadModel,
): ShoppingCartReadModel {
  const before = cart?.lines ?? [];
  const lines = before.some((line) => line.pizzaId.equals(event.pizzaId))
    ? before.map((line) => (line.pizzaId.equals(event.pizzaId) ? line.increaseQuantity(event.quantity) : line))
    : [...before, unwrap(LineItem.create(event.pizzaId, event.quantity))];
  const total = lines.map((line) => priceOf(line, menu).times(line.quantity)).reduce(add);
  return immutable({ lines, total });
}

function priceOf(line: LineItem, menu: MenuReadModel): Money {
  const pizza = menu.pizzas.find((candidate) => candidate.pizzaId.equals(line.pizzaId));
  // GAP: m7/c1 - what happens to a pizza that isn't on the Menu? It has no price, so nothing is stored.
  if (!pizza) throw new NotDescribed(`m7/c1, pizza ${line.pizzaId.value} is not on the Menu`);
  return pizza.price;
}

function add(sum: Money, amount: Money): Money {
  // GAP: m7/r2 - what is the total of prices in different currencies? Nothing is stored.
  if (sum.currency !== amount.currency) throw new NotDescribed("m7/r2, total of prices in different currencies");
  return sum.plus(amount);
}
