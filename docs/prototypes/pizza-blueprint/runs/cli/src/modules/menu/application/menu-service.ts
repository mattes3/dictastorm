import type { EventPublisher, Transaction } from "../../../shared/ports.ts";
import { ok, type Rejection, type Result } from "../../../shared/result.ts";
import type { MenuRepository } from "../domain/menu-repository.ts";
import { Menu, THE_MENU } from "../domain/menu.ts";
import type { PutPizzaOnMenu } from "./commands.ts";
import { type MenuReadModelStore, onPizzaPutOnMenu } from "./menu-read-model.ts";

export class MenuService {
  constructor(
    private readonly menus: MenuRepository,
    private readonly readModel: MenuReadModelStore,
    private readonly transaction: Transaction,
    private readonly publisher: EventPublisher,
  ) {}

  // NOT DESCRIBED: m4/c1/operation. No Command creates the Menu, so the first pizza does.
  async putPizzaOnMenu(command: PutPizzaOnMenu): Promise<Result<void, Rejection>> {
    const result = this.transaction.run(() => {
      const menu = this.menus.findById(THE_MENU) ?? new Menu(THE_MENU);
      const outcome = menu.putPizzaOnMenu(command);
      if (!outcome.ok) return outcome;

      this.menus.add(outcome.value.value);
      for (const event of outcome.value.events) {
        this.readModel.put(onPizzaPutOnMenu(this.readModel.get(), event));
      }
      return outcome;
    });
    if (!result.ok) return result;

    await this.publisher.publish(result.value.events);
    return ok(undefined);
  }
}
