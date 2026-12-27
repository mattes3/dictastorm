import type { BakePizza } from "./bake-pizza.ts";

/** Gateway to the System m7/s1. */
export interface KitchenGateway {
  bakePizza(command: BakePizza): void;
}
