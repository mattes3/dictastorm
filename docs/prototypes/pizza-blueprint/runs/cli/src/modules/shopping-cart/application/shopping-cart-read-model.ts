import { immutable } from "../../../shared/immutable.ts";
import type { Money } from "../../../shared/money.ts";
import type { PizzaAdded } from "../domain/events.ts";
import { LineItem } from "../domain/line-item.ts";
import type { ShoppingCartId } from "../domain/shopping-cart.ts";

/** Read Model m7/r2 */
export interface ShoppingCartReadModel {
  readonly lines: readonly LineItem[];
  readonly total: Money;
}

export interface ShoppingCartReadModelStore {
  find(id: ShoppingCartId): ShoppingCartReadModel | undefined;
  put(id: ShoppingCartId, cart: ShoppingCartReadModel): void;
}

// NOT DESCRIBED: Projection of m7/e1. The Domain Event carries no price, so the caller takes it from the Menu.
export function onPizzaAdded(
  cart: ShoppingCartReadModel | undefined,
  event: PizzaAdded,
  price: Money,
): ShoppingCartReadModel {
  const { pizzaId, quantity } = event;
  const added = price.times(quantity);
  if (!cart) return immutable({ lines: [new LineItem(pizzaId, quantity)], total: added });

  const known = cart.lines.some((line) => line.pizzaId.equals(pizzaId));
  return immutable({
    lines: known
      ? cart.lines.map((line) => (line.pizzaId.equals(pizzaId) ? line.increaseQuantity(quantity) : line))
      : [...cart.lines, new LineItem(pizzaId, quantity)],
    total: cart.total.plus(added),
  });
}
