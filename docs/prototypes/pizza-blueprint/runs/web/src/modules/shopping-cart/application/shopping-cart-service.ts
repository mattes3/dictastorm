import { runOperation, type EventBus, type Transaction } from "../../../shared/application/run-operation.ts";
import { notFound, ok, type Rejection, type Result } from "../../../shared/domain/result.ts";
import type { MenuReadModelStore } from "../../menu/application/menu-read-model.ts";
import type { PizzaId } from "../../menu/domain/pizza.ts";
import { ShoppingCart, type ShoppingCartId, type ShoppingCartRepository } from "../domain/shopping-cart.ts";
import type { ShoppingCartProjection } from "./shopping-cart-read-model.ts";

/** Command m7/c1 */
export interface AddPizzaToShoppingCart {
  readonly shoppingCartId: ShoppingCartId;
  readonly pizzaId: PizzaId;
  readonly quantity: number;
  // GAP: m7/c1 (special wishes: type undecided, so no value is possible yet)
  readonly specialWishes?: never;
}

export class ShoppingCartService {
  constructor(
    private readonly transaction: Transaction,
    private readonly eventBus: EventBus,
    private readonly shoppingCarts: ShoppingCartRepository,
    private readonly menu: MenuReadModelStore,
    private readonly projection: ShoppingCartProjection,
  ) {}

  /** m7/c1/operation */
  // NOT DESCRIBED: the steps. No Command creates a Shopping Cart, so the first pizza does.
  // The pizza ID refers to a Pizza, so one that isn't on the Menu is "not found".
  addPizzaToShoppingCart(command: AddPizzaToShoppingCart): Result<void, Rejection> {
    return runOperation(this.transaction, this.eventBus, () => {
      const { shoppingCartId, pizzaId } = command;
      if (!this.menu.get().pizzas.some((pizza) => pizza.pizzaId.equals(pizzaId))) return notFound("Pizza");

      // GAP: m7/h1 (may a Customer still add pizzas to a Shopping Cart that was already ordered?)
      // Nothing records that a Shopping Cart was ordered, so there is no check here.
      const shoppingCart = this.shoppingCarts.findById(shoppingCartId) ?? new ShoppingCart(shoppingCartId, []);
      const outcome = shoppingCart.addPizza(command);
      if (!outcome.ok) return outcome;

      this.shoppingCarts.add(outcome.value.value);
      for (const event of outcome.value.events) this.projection.onPizzaAdded(event);
      return ok({ value: undefined, events: outcome.value.events });
    });
  }
}
