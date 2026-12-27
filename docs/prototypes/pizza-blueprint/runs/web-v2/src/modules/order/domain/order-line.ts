import type { PizzaId } from "../../menu/domain/pizza.ts";

/** Value Object m7/k2/order-line. */
export class OrderLine {
  constructor(
    readonly pizzaId: PizzaId,
    readonly quantity: number,
    readonly baked: boolean,
  ) {
    Object.freeze(this);
  }
}
