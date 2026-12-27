import type { Outcome } from "../../../shared/domain-event.ts";
import { InvariantViolated, NotDescribed } from "../../../shared/errors.ts";
import { Id } from "../../../shared/id.ts";
import { immutable } from "../../../shared/immutable.ts";
import type { Money } from "../../../shared/money.ts";
import { ok, type Rejection, type Result } from "../../../shared/result.ts";
import type { PizzaPutOnMenu } from "./events.ts";
import { Pizza, PizzaId, type PizzaSize } from "./pizza.ts";

export class MenuId extends Id {
  protected declare readonly brand: "Menu";
}

/** The Blueprint knows only one Menu ("onlyOne"), and no Command names a Menu ID. */
export const THE_MENU = new MenuId("menu");

export interface PutPizzaOnMenuInputs {
  readonly name: string;
  readonly price: Money;
  readonly size: PizzaSize;
}

/** Aggregate m4/k1/aggregate. Operations return the changed Menu and leave this one as it is. */
export class Menu {
  constructor(
    readonly id: MenuId,
    readonly pizzas: readonly Pizza[] = [],
  ) {
    const keys = new Set(pizzas.map((pizza) => JSON.stringify([pizza.name, pizza.size])));
    if (keys.size !== pizzas.length) throw new InvariantViolated("No two pizzas have the same name and size.");
  }

  // NOT DESCRIBED: m4/k1/aggregate/put-pizza-on-menu. The fields of the Domain Event leave one body for a new pizza.
  putPizzaOnMenu(inputs: PutPizzaOnMenuInputs): Result<Outcome<Menu, PizzaPutOnMenu>, Rejection> {
    const { name, price, size } = inputs;
    // GAP: Q1 - the Invariant forbids a second one, but there is no Rejection for it.
    if (this.pizzas.some((pizza) => pizza.name === name && pizza.size === size)) {
      throw new NotDescribed(`Put Pizza on Menu when "${name}" (${size}) is already there (QUESTIONS.md, Q1)`);
    }
    const pizza = new Pizza(PizzaId.next(), name, price, size);
    return ok({
      value: new Menu(this.id, [...this.pizzas, pizza]),
      events: [immutable<PizzaPutOnMenu>({ type: "Pizza Put on Menu", pizzaId: pizza.pizzaId, name, price, size })],
    });
  }
}
