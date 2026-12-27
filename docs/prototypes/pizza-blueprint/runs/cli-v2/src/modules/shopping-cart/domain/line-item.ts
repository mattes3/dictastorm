import { fail, invalidData, ok, unwrap, type InvalidData, type Result } from "../../../shared/result";
import type { PizzaId } from "../../menu/domain/pizza";

/** Value Object m7/k1/line-item */
export class LineItem {
  private constructor(
    readonly pizzaId: PizzaId,
    readonly quantity: number,
  ) {
    Object.freeze(this);
  }

  static create(pizzaId: PizzaId, quantity: number): Result<LineItem, InvalidData> {
    if (!Number.isInteger(quantity)) return fail(invalidData("quantity must be a whole number"));
    if (quantity < 1) return fail(invalidData("The quantity is at least 1."));
    return ok(new LineItem(pizzaId, quantity));
  }

  // NOT DESCRIBED: the name, the input and the result leave only the sum.
  increaseQuantity(by: number): LineItem {
    return unwrap(LineItem.create(this.pizzaId, this.quantity + by));
  }
}
