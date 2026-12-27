import { Id } from "../../../shared/domain/id.ts";
import type { Money } from "../../../shared/domain/money.ts";

export class PizzaId extends Id<"Pizza"> {
  static generate(): PizzaId {
    return new PizzaId(crypto.randomUUID());
  }
}

export const PIZZA_SIZES = ["small", "medium", "large"] as const;
export type PizzaSize = (typeof PIZZA_SIZES)[number];

/** Entity m4/k1/pizza */
export class Pizza {
  constructor(
    readonly id: PizzaId,
    readonly name: string,
    readonly price: Money,
    readonly size: PizzaSize,
  ) {}
}
