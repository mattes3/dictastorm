import { InvariantViolated } from "../../../shared/domain/errors.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";

/** Value Object m7/k1/line-item */
export class LineItem {
  constructor(
    readonly pizzaId: PizzaId,
    readonly quantity: number,
  ) {
    if (!LineItem.allowsQuantity(quantity)) throw new InvariantViolated("The quantity is at least 1.");
    Object.freeze(this);
  }

  static allowsQuantity(quantity: number): boolean {
    return Number.isSafeInteger(quantity) && quantity >= 1;
  }

  // NOT DESCRIBED: the steps. The name leaves only the addition.
  increaseQuantity(by: number): LineItem {
    if (!LineItem.allowsQuantity(by)) throw new InvariantViolated("A quantity is increased by at least 1.");
    return new LineItem(this.pizzaId, this.quantity + by);
  }
}
