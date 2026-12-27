import type { Outcome } from "../../../shared/domain-event.ts";
import { immutable } from "../../../shared/immutable.ts";
import type { Money } from "../../../shared/money.ts";
import { ok, rejected, unwrap, type Result } from "../../../shared/result.ts";
import { MenuId } from "./menu-id.ts";
import type { PizzaPutOnMenu } from "./pizza-put-on-menu.ts";
import { Pizza, PizzaId, type PizzaSize } from "./pizza.ts";

/** Aggregate m4/k1/aggregate. There is exactly one Menu. */
export class Menu {
  readonly id = MenuId.only;

  private constructor(private items: readonly Pizza[]) {}

  static empty(): Menu {
    return new Menu([]);
  }

  /** Rebuilds a stored Menu. */
  static restore(pizzas: readonly Pizza[]): Menu {
    unwrap(Menu.checkInvariants(pizzas));
    return new Menu([...pizzas]);
  }

  get pizzas(): readonly Pizza[] {
    return this.items;
  }

  // NOT DESCRIBED: m4/k1/aggregate/put-pizza-on-menu - the fields, the Invariant and the Domain Event leave only this body.
  putPizzaOnMenu(name: string, price: Money, size: PizzaSize): Result<Outcome<void, PizzaPutOnMenu>> {
    const pizza = new Pizza(PizzaId.create(), name, price, size);
    const pizzas = [...this.items, pizza];
    const checked = Menu.checkInvariants(pizzas);
    if (!checked.ok) return checked;

    this.items = pizzas;
    return ok({
      value: undefined,
      events: [immutable({ type: "Pizza Put on Menu", pizzaId: pizza.id, name, price, size })],
    });
  }

  private static checkInvariants(pizzas: readonly Pizza[]): Result<void> {
    // GAP: m4/k1/aggregate - when two names count as the same is not said; they are compared exactly.
    const keys = new Set(pizzas.map((pizza) => JSON.stringify([pizza.name, pizza.size])));
    return keys.size === pizzas.length ? ok(undefined) : rejected("Pizza Already on Menu");
  }
}
