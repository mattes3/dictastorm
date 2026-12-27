import type { Outcome } from "../../../shared/domain-event.ts";
import { InvariantViolated } from "../../../shared/errors.ts";
import { Id } from "../../../shared/id.ts";
import { immutable } from "../../../shared/immutable.ts";
import { fail, ok, rejection, type Rejection, type Result } from "../../../shared/result.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";
import type { PizzaAdded } from "./events.ts";
import { LineItem } from "./line-item.ts";

export class ShoppingCartId extends Id {
  protected declare readonly brand: "Shopping Cart";
}

const MOST_PIZZAS = 20;

const count = (lineItems: readonly LineItem[]) => lineItems.reduce((sum, item) => sum + item.quantity, 0);

export interface AddPizzaInputs {
  readonly pizzaId: PizzaId;
  readonly quantity: number;
  // GAP: m7/c1 "special wishes" - left out until its type is decided.
}

/** Aggregate m7/k1/aggregate. Operations return the changed cart and leave this one as it is. */
export class ShoppingCart {
  constructor(
    readonly id: ShoppingCartId,
    readonly lineItems: readonly LineItem[] = [],
  ) {
    if (new Set(lineItems.map((item) => item.pizzaId.value)).size !== lineItems.length) {
      throw new InvariantViolated("Each pizza has at most one Line Item.");
    }
    if (count(lineItems) > MOST_PIZZAS) {
      throw new InvariantViolated("A Shopping Cart holds at most 20 pizzas in total.");
    }
  }

  /** m7/k1/aggregate/add-pizza */
  addPizza(inputs: AddPizzaInputs): Result<Outcome<ShoppingCart, PizzaAdded>, Rejection<"Cart Full">> {
    // GAP: m7/h1 - may a pizza still be added when the cart was already ordered? Nothing records that it was,
    // so this can't be checked here, and the pizza is added.
    const { pizzaId, quantity } = inputs;
    const existing = this.lineItems.find((item) => item.pizzaId.equals(pizzaId));
    const lineItems = existing
      ? this.lineItems.map((item) => (item === existing ? item.increaseQuantity(quantity) : item))
      : [...this.lineItems, new LineItem(pizzaId, quantity)];
    if (count(lineItems) > MOST_PIZZAS) return fail(rejection("Cart Full"));

    return ok({
      value: new ShoppingCart(this.id, lineItems),
      events: [immutable<PizzaAdded>({ type: "Pizza Added", shoppingCartId: this.id, pizzaId, quantity })],
    });
  }
}
