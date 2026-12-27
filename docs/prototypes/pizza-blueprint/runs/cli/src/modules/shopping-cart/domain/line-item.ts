import { InvariantViolated } from "../../../shared/errors.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";

/** Value Object m7/k1/line-item */
export class LineItem {
  constructor(
    readonly pizzaId: PizzaId,
    readonly quantity: number,
  ) {
    if (!LineItem.isQuantity(quantity)) throw new InvariantViolated("The quantity is at least 1.");
    Object.freeze(this);
  }

  /** Invariant: The quantity is at least 1. */
  static isQuantity(value: number): boolean {
    return Number.isSafeInteger(value) && value >= 1;
  }

  // NOT DESCRIBED: Increase Quantity. The name and the input leave one body.
  increaseQuantity(by: number): LineItem {
    if (!LineItem.isQuantity(by)) throw new InvariantViolated("An increase is at least 1.");
    return new LineItem(this.pizzaId, this.quantity + by);
  }
}
