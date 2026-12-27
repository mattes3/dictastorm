import { runOperation, type EventBus, type Transaction } from "../../../shared/application/run-operation.ts";
import type { Money } from "../../../shared/domain/money.ts";
import { ok, type Rejection, type Result } from "../../../shared/domain/result.ts";
import { Menu, MenuId, type MenuRepository } from "../domain/menu.ts";
import type { PizzaSize } from "../domain/pizza.ts";
import type { MenuProjection } from "./menu-read-model.ts";

/** Command m4/c1 */
export interface PutPizzaOnMenu {
  readonly name: string;
  readonly price: Money;
  readonly size: PizzaSize;
}

export class MenuService {
  constructor(
    private readonly transaction: Transaction,
    private readonly eventBus: EventBus,
    private readonly menus: MenuRepository,
    private readonly projection: MenuProjection,
  ) {}

  /** m4/c1/operation */
  // NOT DESCRIBED: the steps. No Command creates the Menu, so the first pizza does.
  putPizzaOnMenu(command: PutPizzaOnMenu): Result<void, Rejection> {
    return runOperation(this.transaction, this.eventBus, () => {
      const menu = this.menus.findById(MenuId.theOnlyOne) ?? new Menu(MenuId.theOnlyOne, []);
      const outcome = menu.putPizzaOnMenu(command);
      if (!outcome.ok) return outcome;

      this.menus.add(outcome.value.value);
      for (const event of outcome.value.events) this.projection.onPizzaPutOnMenu(event);
      return ok({ value: undefined, events: outcome.value.events });
    });
  }
}
