import type { PutPizzaOnMenu } from "../../modules/menu/application/commands.ts";
import { PIZZA_SIZES, PizzaId } from "../../modules/menu/domain/pizza.ts";
import type { PlaceOrder } from "../../modules/order/application/commands.ts";
import type { PizzaBaked } from "../../modules/order/domain/events.ts";
import { type DeliveryAddress, OrderId } from "../../modules/order/domain/order.ts";
import type { AddPizzaToShoppingCart } from "../../modules/shopping-cart/application/commands.ts";
import { LineItem } from "../../modules/shopping-cart/domain/line-item.ts";
import { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart.ts";
import { NotDescribed } from "../../shared/errors.ts";
import { Money } from "../../shared/money.ts";
import { choice, type Decoder, map, object, text, where, wholeNumber } from "./decoder.ts";

const pizzaId = map(text, (value) => new PizzaId(value));
const shoppingCartId = map(text, (value) => new ShoppingCartId(value));
const orderId = map(text, (value) => new OrderId(value));

const currency = where(text, (value) => /^[A-Z]{3}$/.test(value), "a currency code like EUR");
const money = map(
  object<{ cents: number; currency: string }>({ cents: wholeNumber, currency }),
  (value) => new Money(value.cents, value.currency),
);

export const putPizzaOnMenu = object<PutPizzaOnMenu>({
  name: text,
  price: money,
  size: choice(PIZZA_SIZES),
});

const addPizzaFields = object<Omit<AddPizzaToShoppingCart, "specialWishes">>({
  shoppingCartId,
  pizzaId,
  quantity: where(wholeNumber, LineItem.isQuantity, "at least 1"),
});

export const addPizzaToShoppingCart: Decoder<AddPizzaToShoppingCart> = (value, path) => {
  // GAP: m7/c1 "special wishes" - without a type they can't be read. Dropping them would lose what the Customer asked for.
  if (typeof value === "object" && value !== null && "specialWishes" in value) {
    throw new NotDescribed('the type of "special wishes" (QUESTIONS.md, m7/c1)');
  }
  return addPizzaFields(value, path);
};

export const placeOrder = object<PlaceOrder>({
  shoppingCartId,
  deliveryAddress: object<DeliveryAddress>({ street: text, postalCode: text, city: text }),
});

export const pizzaBaked: Decoder<PizzaBaked> = map(
  object<Omit<PizzaBaked, "type">>({ orderId, pizzaId }),
  (fields) => Object.freeze({ type: "Pizza Baked" as const, ...fields }),
);

export const shoppingCartLookup = object<{ shoppingCartId: ShoppingCartId }>({ shoppingCartId });
export const orderStatusLookup = object<{ orderId: OrderId }>({ orderId });
