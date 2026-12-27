import { Id } from "../../../shared/id";
import { immutable } from "../../../shared/immutable";
import type { Money } from "../../../shared/money";
import { fail, ok, rejection, type Rejection, type Result } from "../../../shared/result";
import type { PizzaPutOnMenu } from "./events";
import { Pizza, PizzaId, type PizzaSize } from "./pizza";

/** There is exactly one Menu, so its ID is a constant that is never shown outside. */
export class MenuId extends Id<"Menu"> {
  static readonly only = new MenuId("menu");
}

export type MenuRejection = Rejection<"Pizza Already on Menu">;

/** Aggregate m4/k1/aggregate. Operations return the changed Menu and leave this one as it is. */
export class Menu {
  readonly id = MenuId.only;

  private constructor(readonly pizzas: readonly Pizza[]) {}

  static empty(): Menu {
    return new Menu([]);
  }

  /** The only way to a Menu with pizzas, so the Invariants always hold. */
  static create(pizzas: readonly Pizza[]): Result<Menu, MenuRejection> {
    const keys = new Set(pizzas.map((pizza) => JSON.stringify([pizza.name, pizza.size])));
    if (keys.size < pizzas.length) {
      return fail(rejection("Pizza Already on Menu", "No two pizzas have the same name and size."));
    }
    return ok(new Menu(pizzas));
  }

  /** m4/k1/aggregate/put-pizza-on-menu */
  // NOT DESCRIBED: the steps follow from the fields, the Invariant and the Domain Event.
  putPizzaOnMenu(
    name: string,
    price: Money,
    size: PizzaSize,
  ): Result<{ value: Menu; events: readonly PizzaPutOnMenu[] }, MenuRejection> {
    const pizza = new Pizza(PizzaId.new(), name, price, size);
    const menu = Menu.create([...this.pizzas, pizza]);
    if (!menu.ok) return menu;
    const event = immutable<PizzaPutOnMenu>({
      type: "Pizza Put on Menu",
      pizzaId: pizza.pizzaId,
      name,
      price,
      size,
    });
    return ok({ value: menu.value, events: [event] });
  }
}
