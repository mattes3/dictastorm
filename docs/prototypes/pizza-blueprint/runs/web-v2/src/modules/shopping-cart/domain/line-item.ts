import { invalidData, ok, type Result } from "../../../shared/result.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";

/** Value Object m7/k1/line-item. */
export class LineItem {
  private constructor(
    readonly pizzaId: PizzaId,
    readonly quantity: number,
  ) {
    Object.freeze(this);
  }

  static create(pizzaId: PizzaId, quantity: number): Result<LineItem> {
    if (!Number.isSafeInteger(quantity)) return invalidData("quantity must be a whole number");
    if (quantity < 1) return invalidData("quantity must be at least 1");
    return ok(new LineItem(pizzaId, quantity));
  }

  // NOT DESCRIBED: m7/k1/line-item, Increase Quantity - the name, the input and the result leave only this body.
  increaseQuantity(by: number): Result<LineItem> {
    return LineItem.create(this.pizzaId, this.quantity + by);
  }
}
