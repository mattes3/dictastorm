import type { PutPizzaOnMenu } from "../../modules/menu/application/put-pizza-on-menu.ts";
import { PizzaId, pizzaSizes } from "../../modules/menu/domain/pizza.ts";
import type { PlaceOrder } from "../../modules/order/application/place-order.ts";
import { OrderId } from "../../modules/order/domain/order-id.ts";
import type { PizzaBaked } from "../../modules/record-every-baked-pizza/application/pizza-baked.ts";
import type { AddPizzaToShoppingCart } from "../../modules/shopping-cart/application/add-pizza-to-shopping-cart.ts";
import { LineItem } from "../../modules/shopping-cart/domain/line-item.ts";
import { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart-id.ts";
import type { Id } from "../../shared/id.ts";
import { immutable } from "../../shared/immutable.ts";
import { Money } from "../../shared/money.ts";
import { invalidData, ok, type Result } from "../../shared/result.ts";

type Fields = Readonly<Record<string, unknown>>;

export function parseJson(text: string): Result<unknown> {
  try {
    return ok(JSON.parse(text));
  } catch {
    return invalidData("the body must be JSON");
  }
}

function parseFields(value: unknown, name: string): Result<Fields> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? ok(value as Fields)
    : invalidData(`${name} must be an object`);
}

/** Every text is required, so a blank one counts as missing. */
function parseText(value: unknown, name: string): Result<string> {
  return typeof value === "string" && value.trim() !== ""
    ? ok(value)
    : invalidData(`${name} must be a text that is not blank`);
}

export function parseId<T extends Id>(type: new (value: string) => T, value: unknown, name: string): Result<T> {
  const text = parseText(value, name);
  return text.ok ? ok(new type(text.value)) : text;
}

function parseMoney(value: unknown, name: string): Result<Money> {
  const fields = parseFields(value, name);
  if (!fields.ok) return fields;
  const { cents, currency } = fields.value;
  if (typeof cents !== "number") return invalidData(`${name}.cents must be a whole number`);
  if (typeof currency !== "string") return invalidData(`${name}.currency must be a currency code`);
  return Money.create(cents, currency);
}

export function parsePutPizzaOnMenu(body: unknown): Result<PutPizzaOnMenu> {
  const fields = parseFields(body, "the body");
  if (!fields.ok) return fields;
  const name = parseText(fields.value.name, "name");
  if (!name.ok) return name;
  const price = parseMoney(fields.value.price, "price");
  if (!price.ok) return price;
  const size = pizzaSizes.find((candidate) => candidate === fields.value.size);
  if (!size) return invalidData(`size must be one of ${pizzaSizes.join(", ")}`);
  return ok(immutable({ name: name.value, price: price.value, size }));
}

export function parseAddPizzaToShoppingCart(cartId: unknown, body: unknown): Result<AddPizzaToShoppingCart> {
  const shoppingCartId = parseId(ShoppingCartId, cartId, "shoppingCartId");
  if (!shoppingCartId.ok) return shoppingCartId;
  const fields = parseFields(body, "the body");
  if (!fields.ok) return fields;
  const pizzaId = parseId(PizzaId, fields.value.pizzaId, "pizzaId");
  if (!pizzaId.ok) return pizzaId;
  if (typeof fields.value.quantity !== "number") return invalidData("quantity must be a whole number");
  const item = LineItem.create(pizzaId.value, fields.value.quantity);
  if (!item.ok) return item;
  const { specialWishes } = fields.value;
  return ok(
    immutable({
      shoppingCartId: shoppingCartId.value,
      pizzaId: item.value.pizzaId,
      quantity: item.value.quantity,
      // GAP: m7/c1 - the type of the special wishes is undecided, so they are passed on unparsed.
      ...(specialWishes === undefined ? {} : { specialWishes }),
    }),
  );
}

export function parsePlaceOrder(body: unknown): Result<PlaceOrder> {
  const fields = parseFields(body, "the body");
  if (!fields.ok) return fields;
  const shoppingCartId = parseId(ShoppingCartId, fields.value.shoppingCartId, "shoppingCartId");
  if (!shoppingCartId.ok) return shoppingCartId;
  const address = parseFields(fields.value.deliveryAddress, "deliveryAddress");
  if (!address.ok) return address;
  const street = parseText(address.value.street, "deliveryAddress.street");
  if (!street.ok) return street;
  const postalCode = parseText(address.value.postalCode, "deliveryAddress.postalCode");
  if (!postalCode.ok) return postalCode;
  const city = parseText(address.value.city, "deliveryAddress.city");
  if (!city.ok) return city;
  return ok(
    immutable({
      shoppingCartId: shoppingCartId.value,
      deliveryAddress: { street: street.value, postalCode: postalCode.value, city: city.value },
    }),
  );
}

export function parsePizzaBaked(body: unknown): Result<PizzaBaked> {
  const fields = parseFields(body, "the body");
  if (!fields.ok) return fields;
  const orderId = parseId(OrderId, fields.value.orderId, "orderId");
  if (!orderId.ok) return orderId;
  const pizzaId = parseId(PizzaId, fields.value.pizzaId, "pizzaId");
  if (!pizzaId.ok) return pizzaId;
  return ok(immutable({ type: "Pizza Baked", orderId: orderId.value, pizzaId: pizzaId.value }));
}
