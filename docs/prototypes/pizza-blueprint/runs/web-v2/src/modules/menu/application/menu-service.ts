import type { EventPublisher, Transaction } from "../../../shared/ports.ts";
import { ok, type Result } from "../../../shared/result.ts";
import { MenuId } from "../domain/menu-id.ts";
import type { MenuRepository } from "../domain/menu-repository.ts";
import { Menu } from "../domain/menu.ts";
import { projectPizzaPutOnMenu, type MenuReadModelStore } from "./menu-read-model.ts";
import type { PutPizzaOnMenu } from "./put-pizza-on-menu.ts";

export class MenuService {
  constructor(
    private readonly menus: MenuRepository,
    private readonly menuReadModel: MenuReadModelStore,
    private readonly transaction: Transaction,
    private readonly events: EventPublisher,
  ) {}

  // NOT DESCRIBED: m4/c1/operation - follows what the Blueprint says about every operation of an Application Service.
  putPizzaOnMenu(command: PutPizzaOnMenu): Result<void> {
    const menu = this.menus.findById(MenuId.only) ?? Menu.empty();
    const outcome = menu.putPizzaOnMenu(command.name, command.price, command.size);
    if (!outcome.ok) return outcome;

    const { events } = outcome.value;
    this.transaction.run(() => {
      this.menus.add(menu);
      for (const event of events) {
        this.menuReadModel.save(projectPizzaPutOnMenu(this.menuReadModel.get(), event));
      }
    });
    this.events.publish(events);
    return ok(undefined);
  }
}
