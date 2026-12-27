import type { Outcome } from "../../../shared/domain-event.ts";
import { immutable } from "../../../shared/immutable.ts";
import { ok, rejected, unwrap, type Result } from "../../../shared/result.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";
import { LineItem } from "./line-item.ts";
import type { PizzaAdded } from "./pizza-added.ts";
import type { ShoppingCartId } from "./shopping-cart-id.ts";

const maxPizzas = 20;

/** Aggregate m7/k1/aggregate. */
export class ShoppingCart {
  private constructor(
    readonly id: ShoppingCartId,
    private items: readonly LineItem[],
  ) {}

  static empty(id: ShoppingCartId): ShoppingCart {
    return new ShoppingCart(id, []);
  }

  /** Rebuilds a stored Shopping Cart. */
  static restore(id: ShoppingCartId, lineItems: readonly LineItem[]): ShoppingCart {
    unwrap(ShoppingCart.checkInvariants(lineItems));
    return new ShoppingCart(id, [...lineItems]);
  }

  get lineItems(): readonly LineItem[] {
    return this.items;
  }

  // GAP: m7/c1 - the type of "special wishes" is undecided, and neither the Line Item nor
  // Pizza Added has a place for them. They arrive here and are neither checked nor stored.
  addPizza(pizzaId: PizzaId, quantity: number, _specialWishes?: unknown): Result<Outcome<void, PizzaAdded>> {
    const added = LineItem.create(pizzaId, quantity);
    if (!added.ok) return added;
    const existing = this.items.find((item) => item.pizzaId.equals(pizzaId));
    const changed = existing ? existing.increaseQuantity(quantity) : added;
    if (!changed.ok) return changed;

    const items = existing
      ? this.items.map((item) => (item === existing ? changed.value : item))
      : [...this.items, changed.value];
    const checked = ShoppingCart.checkInvariants(items);
    if (!checked.ok) return checked;

    this.items = items;
    return ok({
      value: undefined,
      events: [immutable({ type: "Pizza Added", shoppingCartId: this.id, pizzaId, quantity })],
    });
  }

  private static checkInvariants(items: readonly LineItem[]): Result<void> {
    // GAP: m7/k1/aggregate - the steps of Add Pizza never break this rule, so nobody ever gets this Rejection.
    if (new Set(items.map((item) => item.pizzaId.value)).size !== items.length) {
      return rejected("Pizza Already in Cart");
    }
    const total = items.reduce((sum, item) => sum + item.quantity, 0);
    return total <= maxPizzas ? ok(undefined) : rejected("Cart Full");
  }
}
