import type { Outcome } from "../../../shared/domain/domain-event.ts";
import { InvariantViolated } from "../../../shared/domain/errors.ts";
import { Id } from "../../../shared/domain/id.ts";
import { immutable } from "../../../shared/domain/immutable.ts";
import { ok, rejected } from "../../../shared/domain/result.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";
import { LineItem } from "./line-item.ts";

export class ShoppingCartId extends Id<"Shopping Cart"> {}

/** m7/e1 */
export interface PizzaAdded {
  readonly type: "Pizza Added";
  readonly shoppingCartId: ShoppingCartId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
}

const MOST_PIZZAS = 20;

function countPizzas(lineItems: readonly LineItem[]): number {
  return lineItems.reduce((sum, item) => sum + item.quantity, 0);
}

/** Aggregate m7/k1/aggregate */
export class ShoppingCart {
  readonly lineItems: readonly LineItem[];

  constructor(
    readonly id: ShoppingCartId,
    lineItems: readonly LineItem[],
  ) {
    if (new Set(lineItems.map((item) => item.pizzaId.value)).size !== lineItems.length) {
      throw new InvariantViolated("Each pizza has at most one Line Item.");
    }
    if (countPizzas(lineItems) > MOST_PIZZAS) {
      throw new InvariantViolated("A Shopping Cart holds at most 20 pizzas in total.");
    }
    this.lineItems = Object.freeze([...lineItems]);
  }

  /** m7/k1/aggregate/add-pizza */
  addPizza(input: { readonly pizzaId: PizzaId; readonly quantity: number }): Outcome<ShoppingCart, PizzaAdded> {
    const { pizzaId, quantity } = input;

    const existing = this.lineItems.find((item) => item.pizzaId.equals(pizzaId));
    const lineItems = existing
      ? this.lineItems.map((item) => (item === existing ? item.increaseQuantity(quantity) : item))
      : [...this.lineItems, new LineItem(pizzaId, quantity)];

    if (countPizzas(lineItems) > MOST_PIZZAS) return rejected("Cart Full");

    return ok({
      value: new ShoppingCart(this.id, lineItems),
      events: [immutable<PizzaAdded>({ type: "Pizza Added", shoppingCartId: this.id, pizzaId, quantity })],
    });
  }
}

/** m7/k1/repository */
export interface ShoppingCartRepository {
  findById(id: ShoppingCartId): ShoppingCart | undefined;
  /** Replaces a Shopping Cart with the same ID. */
  add(shoppingCart: ShoppingCart): void;
  /** Removing one that is gone is no error. */
  remove(id: ShoppingCartId): void;
}
