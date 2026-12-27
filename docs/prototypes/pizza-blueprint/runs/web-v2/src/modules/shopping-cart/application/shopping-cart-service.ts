import type { EventPublisher, Transaction } from "../../../shared/ports.ts";
import { ok, type Result } from "../../../shared/result.ts";
import type { MenuReadModelStore } from "../../menu/application/menu-read-model.ts";
import type { ShoppingCartRepository } from "../domain/shopping-cart-repository.ts";
import { ShoppingCart } from "../domain/shopping-cart.ts";
import type { AddPizzaToShoppingCart } from "./add-pizza-to-shopping-cart.ts";
import { projectPizzaAdded, type ShoppingCartReadModelStore } from "./shopping-cart-read-model.ts";

export class ShoppingCartService {
  constructor(
    private readonly carts: ShoppingCartRepository,
    private readonly cartReadModels: ShoppingCartReadModelStore,
    private readonly menuReadModel: Pick<MenuReadModelStore, "get">,
    private readonly transaction: Transaction,
    private readonly events: EventPublisher,
  ) {}

  // NOT DESCRIBED: m7/c1/operation - follows what the Blueprint says about every operation of an Application Service.
  // GAP: m7/c1 - Hot Spot m7/h1: may a pizza still be added to a Shopping Cart that was already
  // ordered? Nothing records that a cart was ordered, so nothing is checked here.
  addPizzaToShoppingCart(command: AddPizzaToShoppingCart): Result<void> {
    const id = command.shoppingCartId;
    const cart = this.carts.findById(id) ?? ShoppingCart.empty(id);
    const outcome = cart.addPizza(command.pizzaId, command.quantity, command.specialWishes);
    if (!outcome.ok) return outcome;

    const { events } = outcome.value;
    this.transaction.run(() => {
      this.carts.add(cart);
      for (const event of events) {
        const readModel = projectPizzaAdded(this.cartReadModels.find(id), event, this.menuReadModel.get());
        this.cartReadModels.save(id, readModel);
      }
    });
    this.events.publish(events);
    return ok(undefined);
  }
}
