import { Id } from "../../../shared/id";
import type { Money } from "../../../shared/money";

export class PizzaId extends Id<"Pizza"> {
  static new(): PizzaId {
    return new PizzaId(crypto.randomUUID());
  }
}

export const pizzaSizes = ["small", "medium", "large"] as const;
export type PizzaSize = (typeof pizzaSizes)[number];

/** Entity m4/k1/pizza */
export class Pizza {
  constructor(
    readonly pizzaId: PizzaId,
    readonly name: string,
    readonly price: Money,
    readonly size: PizzaSize,
  ) {}
}
