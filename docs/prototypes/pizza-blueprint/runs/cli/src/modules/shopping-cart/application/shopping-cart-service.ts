import type { EventPublisher, Transaction } from "../../../shared/ports.ts";
import { fail, notFound, type NotFound, ok, type Rejection, type Result } from "../../../shared/result.ts";
import type { MenuReadModelStore } from "../../menu/application/menu-read-model.ts";
import type { ShoppingCartRepository } from "../domain/shopping-cart-repository.ts";
import { ShoppingCart } from "../domain/shopping-cart.ts";
import type { AddPizzaToShoppingCart } from "./commands.ts";
import { onPizzaAdded, type ShoppingCartReadModelStore } from "./shopping-cart-read-model.ts";

export class ShoppingCartService {
  constructor(
    private readonly carts: ShoppingCartRepository,
    private readonly readModels: ShoppingCartReadModelStore,
    private readonly menu: MenuReadModelStore,
    private readonly transaction: Transaction,
    private readonly publisher: EventPublisher,
  ) {}

  // NOT DESCRIBED: m7/c1/operation. No other Command creates a Shopping Cart, so the first pizza does.
  // A pizza that isn't on the Menu has no price for the total: it is "not found".
  async addPizzaToShoppingCart(
    command: AddPizzaToShoppingCart,
  ): Promise<Result<void, Rejection<"Cart Full"> | NotFound>> {
    const { shoppingCartId, pizzaId } = command;
    const result = this.transaction.run(() => {
      const pizza = this.menu.get().pizzas.find((candidate) => candidate.pizzaId.equals(pizzaId));
      if (!pizza) return fail(notFound("Pizza", pizzaId));

      const cart = this.carts.findById(shoppingCartId) ?? new ShoppingCart(shoppingCartId);
      const outcome = cart.addPizza(command);
      if (!outcome.ok) return outcome;

      this.carts.add(outcome.value.value);
      for (const event of outcome.value.events) {
        this.readModels.put(shoppingCartId, onPizzaAdded(this.readModels.find(shoppingCartId), event, pizza.price));
      }
      return outcome;
    });
    if (!result.ok) return result;

    await this.publisher.publish(result.value.events);
    return ok(undefined);
  }
}
