import { Id } from "../../../shared/id.ts";
import type { Money } from "../../../shared/money.ts";

export class PizzaId extends Id {
  protected declare readonly brand: "Pizza";

  static next(): PizzaId {
    return new PizzaId(crypto.randomUUID());
  }
}

export const PIZZA_SIZES = ["small", "medium", "large"] as const;
export type PizzaSize = (typeof PIZZA_SIZES)[number];

/** Entity m4/k1/pizza */
export class Pizza {
  constructor(
    readonly pizzaId: PizzaId,
    readonly name: string,
    readonly price: Money,
    readonly size: PizzaSize,
  ) {}
}
