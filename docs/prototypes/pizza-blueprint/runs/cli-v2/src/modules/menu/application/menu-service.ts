import type { EventPublisher, Transaction } from "../../../shared/application";
import { ok, type Result } from "../../../shared/result";
import type { PizzaPutOnMenu } from "../domain/events";
import { Menu, MenuId, type MenuRejection } from "../domain/menu";
import type { MenuRepository } from "../domain/menu-repository";
import type { PutPizzaOnMenu } from "./commands";
import { projectPizzaPutOnMenu, type MenuReadModelStore } from "./menu-read-model";

export class MenuService {
  constructor(
    private readonly transaction: Transaction,
    private readonly menus: MenuRepository,
    private readonly menuReadModel: MenuReadModelStore,
    private readonly events: EventPublisher<PizzaPutOnMenu>,
  ) {}

  /** m4/c1/operation */
  // NOT DESCRIBED: the steps follow from the Blueprint's general rule for operations of an Application Service.
  putPizzaOnMenu(command: PutPizzaOnMenu): Result<undefined, MenuRejection> {
    const outcome = this.transaction.run(() => {
      const menu = this.menus.findById(MenuId.only) ?? Menu.empty();
      const changed = menu.putPizzaOnMenu(command.name, command.price, command.size);
      if (!changed.ok) return changed;
      this.menus.add(changed.value.value);
      for (const event of changed.value.events) {
        this.menuReadModel.save(projectPizzaPutOnMenu(this.menuReadModel.find(), event));
      }
      return changed;
    });
    if (!outcome.ok) return outcome;
    this.events.publish(outcome.value.events);
    return ok(undefined);
  }
}
