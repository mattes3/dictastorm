import type { EventPublisher, Transaction } from "../../../shared/application";
import { ok, type Result } from "../../../shared/result";
import type { MenuReadModelStore } from "../../menu/application/menu-read-model";
import type { PizzaAdded } from "../domain/events";
import { ShoppingCart, type ShoppingCartRejection } from "../domain/shopping-cart";
import type { ShoppingCartRepository } from "../domain/shopping-cart-repository";
import type { AddPizzaToShoppingCart } from "./commands";
import { projectPizzaAdded, type ShoppingCartReadModelStore } from "./shopping-cart-read-model";

export class ShoppingCartService {
  constructor(
    private readonly transaction: Transaction,
    private readonly carts: ShoppingCartRepository,
    private readonly cartReadModels: ShoppingCartReadModelStore,
    private readonly menuReadModel: MenuReadModelStore,
    private readonly events: EventPublisher<PizzaAdded>,
  ) {}

  /** m7/c1/operation */
  // NOT DESCRIBED: the steps follow from the Blueprint's general rule for operations of an Application Service.
  addPizzaToShoppingCart(command: AddPizzaToShoppingCart): Result<undefined, ShoppingCartRejection> {
    const outcome = this.transaction.run(() => {
      const cart = this.carts.findById(command.shoppingCartId) ?? ShoppingCart.empty(command.shoppingCartId);
      const changed = cart.addPizza(command.pizzaId, command.quantity, command.specialWishes);
      if (!changed.ok) return changed;
      this.carts.add(changed.value.value);
      for (const event of changed.value.events) {
        const before = this.cartReadModels.find(event.shoppingCartId);
        this.cartReadModels.save(event.shoppingCartId, projectPizzaAdded(before, event, this.menuReadModel.find()));
      }
      return changed;
    });
    if (!outcome.ok) return outcome;
    this.events.publish(outcome.value.events);
    return ok(undefined);
  }
}
