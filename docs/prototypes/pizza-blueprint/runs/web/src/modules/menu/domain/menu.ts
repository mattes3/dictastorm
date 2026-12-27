import type { Outcome } from "../../../shared/domain/domain-event.ts";
import { InvariantViolated, NotDescribed } from "../../../shared/domain/errors.ts";
import { Id } from "../../../shared/domain/id.ts";
import { immutable } from "../../../shared/domain/immutable.ts";
import type { Money } from "../../../shared/domain/money.ts";
import { ok } from "../../../shared/domain/result.ts";
import type { PizzaPutOnMenu } from "./events.ts";
import { Pizza, PizzaId, type PizzaSize } from "./pizza.ts";

export class MenuId extends Id<"Menu"> {
  /** There is only one Menu (lookup of m4/r1: onlyOne). */
  static readonly theOnlyOne = new MenuId("menu");
}

/** Aggregate m4/k1/aggregate */
export class Menu {
  readonly pizzas: readonly Pizza[];

  constructor(
    readonly id: MenuId,
    pizzas: readonly Pizza[],
  ) {
    const kinds = new Set(pizzas.map((pizza) => JSON.stringify([pizza.name, pizza.size])));
    if (kinds.size !== pizzas.length) {
      throw new InvariantViolated("No two pizzas have the same name and size.");
    }
    this.pizzas = Object.freeze([...pizzas]);
  }

  /** m4/k1/aggregate/put-pizza-on-menu */
  // NOT DESCRIBED: the steps. A new Pizza with a new ID is the only body that produces the event.
  putPizzaOnMenu(input: {
    readonly name: string;
    readonly price: Money;
    readonly size: PizzaSize;
  }): Outcome<Menu, PizzaPutOnMenu> {
    const { name, price, size } = input;

    // GAP: m4/k1/aggregate/put-pizza-on-menu
    // The rule forbids a second one, but no Rejection is named and nothing says it changes the price.
    if (this.pizzas.some((pizza) => pizza.name === name && pizza.size === size)) {
      throw new NotDescribed("Put Pizza on Menu, for a name and size that is already on the Menu");
    }

    const pizza = new Pizza(PizzaId.generate(), name, price, size);
    return ok({
      value: new Menu(this.id, [...this.pizzas, pizza]),
      events: [immutable<PizzaPutOnMenu>({ type: "Pizza Put on Menu", pizzaId: pizza.id, name, price, size })],
    });
  }
}

/** m4/k1/repository */
export interface MenuRepository {
  findById(id: MenuId): Menu | undefined;
  /** Replaces a Menu with the same ID. */
  add(menu: Menu): void;
  /** Removing one that is gone is no error. */
  remove(id: MenuId): void;
}
