import type { Application } from "../../application";
import { PizzaId, pizzaSizes } from "../../modules/menu/domain/pizza";
import { OrderId } from "../../modules/order/domain/order";
import type { PizzaBaked } from "../../modules/record-every-baked-pizza/application/pizza-baked";
import { LineItem } from "../../modules/shopping-cart/domain/line-item";
import { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart";
import { immutable } from "../../shared/immutable";
import { ok, type Failure, type Result } from "../../shared/result";
import { choice, id, money, object, parseJson, text, wholeNumber, type Parser } from "./parse";
import { showOrderStatus, showShoppingCart } from "./stdout-adapters";

/** What a call prints to stdout as JSON. Undefined means: nothing. */
export type Answer = Result<object | undefined, Failure>;

const putPizzaOnMenuCommand = object({ name: text, price: money, size: choice(pizzaSizes) });

/** Parses m4/c1. It answers with nothing. */
export function putPizzaOnMenu(app: Application, input: string): Answer {
  const command = parseJson(input, putPizzaOnMenuCommand);
  return command.ok ? app.menuService.putPizzaOnMenu(command.value) : command;
}

// GAP: m7/c1 - the type of the special wishes is undecided, so anything is accepted.
const undecided: Parser<unknown> = (value) => ok(value);

const addPizzaToShoppingCartCommand = object({
  shoppingCartId: id(ShoppingCartId),
  pizzaId: id(PizzaId),
  quantity: wholeNumber,
  specialWishes: undecided,
});

/** Parses m7/c1. It answers with the Shopping Cart. */
export function addPizzaToShoppingCart(app: Application, input: string): Answer {
  const command = parseJson(input, addPizzaToShoppingCartCommand);
  if (!command.ok) return command;
  const { shoppingCartId, pizzaId, quantity, specialWishes } = command.value;
  const lineItem = LineItem.create(pizzaId, quantity);
  if (!lineItem.ok) return lineItem;
  const added = app.shoppingCartService.addPizzaToShoppingCart(command.value);
  if (!added.ok) return added;
  // GAP: m7/c1 - there is no place to store the special wishes, so say that they are lost.
  if (specialWishes !== undefined) app.log("note: the special wishes were not stored (see QUESTIONS.md, m7/c1)");
  return showShoppingCart(app, shoppingCartId);
}

const placeOrderCommand = object({
  shoppingCartId: id(ShoppingCartId),
  deliveryAddress: object({ street: text, postalCode: text, city: text }),
});

/** Parses m7/c2. It answers with the Order Status, which has the new order ID. */
export function placeOrder(app: Application, input: string): Answer {
  const command = parseJson(input, placeOrderCommand);
  if (!command.ok) return command;
  const orderId = app.orderService.placeOrder(command.value);
  return orderId.ok ? showOrderStatus(app, orderId.value) : orderId;
}

const pizzaBakedFields = object({ orderId: id(OrderId), pizzaId: id(PizzaId) });

/** Inbound Event Adapter: the Kitchen sends m7/e3 through stdin. */
export function pizzaBaked(app: Application, input: string): Answer {
  const fields = parseJson(input, pizzaBakedFields);
  if (!fields.ok) return fields;
  return app.recordEveryBakedPizza.onPizzaBaked(immutable<PizzaBaked>({ type: "Pizza Baked", ...fields.value }));
}

const shoppingCartLookup = object({ shoppingCartId: id(ShoppingCartId) });

export function shoppingCart(app: Application, input: string): Answer {
  const lookup = parseJson(input, shoppingCartLookup);
  return lookup.ok ? showShoppingCart(app, lookup.value.shoppingCartId) : lookup;
}

const orderStatusLookup = object({ orderId: id(OrderId) });

export function orderStatus(app: Application, input: string): Answer {
  const lookup = parseJson(input, orderStatusLookup);
  return lookup.ok ? showOrderStatus(app, lookup.value.orderId) : lookup;
}
