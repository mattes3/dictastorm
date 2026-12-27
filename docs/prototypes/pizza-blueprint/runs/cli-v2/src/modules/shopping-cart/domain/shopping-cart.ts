import { Id } from "../../../shared/id";
import { immutable } from "../../../shared/immutable";
import { fail, ok, rejection, unwrap, type Rejection, type Result } from "../../../shared/result";
import type { PizzaId } from "../../menu/domain/pizza";
import type { PizzaAdded } from "./events";
import { LineItem } from "./line-item";

export class ShoppingCartId extends Id<"Shopping Cart"> {}

export type ShoppingCartRejection = Rejection<"Pizza Already in Cart"> | Rejection<"Cart Full">;

const maxPizzas = 20;

/** Aggregate m7/k1/aggregate. Operations return the changed Shopping Cart and leave this one as it is. */
export class ShoppingCart {
  private constructor(
    readonly id: ShoppingCartId,
    readonly lineItems: readonly LineItem[],
  ) {}

  static empty(id: ShoppingCartId): ShoppingCart {
    return new ShoppingCart(id, []);
  }

  /** The only way to a Shopping Cart with Line Items, so the Invariants always hold. */
  static create(id: ShoppingCartId, lineItems: readonly LineItem[]): Result<ShoppingCart, ShoppingCartRejection> {
    if (new Set(lineItems.map((item) => item.pizzaId.value)).size < lineItems.length) {
      return fail(rejection("Pizza Already in Cart", "Each pizza has at most one Line Item."));
    }
    if (lineItems.reduce((sum, item) => sum + item.quantity, 0) > maxPizzas) {
      return fail(
        rejection("Cart Full", "A Shopping Cart holds at most 20 pizzas in total, all Line Items taken together."),
      );
    }
    return ok(new ShoppingCart(id, lineItems));
  }

  /** m7/k1/aggregate/add-pizza */
  // GAP: m7/h1 - may pizzas still be added after the order? The Shopping Cart doesn't know that it was ordered.
  // GAP: m7/c1 - the type of the special wishes is undecided, and neither Line Item nor Pizza Added has a place for them.
  addPizza(
    pizzaId: PizzaId,
    quantity: number,
    _specialWishes?: unknown,
  ): Result<{ value: ShoppingCart; events: readonly PizzaAdded[] }, ShoppingCartRejection> {
    const newItem = unwrap(LineItem.create(pizzaId, quantity));
    const existing = this.lineItems.find((item) => item.pizzaId.equals(pizzaId));
    const lineItems = existing
      ? this.lineItems.map((item) => (item === existing ? item.increaseQuantity(quantity) : item))
      : [...this.lineItems, newItem];
    const cart = ShoppingCart.create(this.id, lineItems);
    if (!cart.ok) return cart;
    const event = immutable<PizzaAdded>({ type: "Pizza Added", shoppingCartId: this.id, pizzaId, quantity });
    return ok({ value: cart.value, events: [event] });
  }
}
