import type { PutPizzaOnMenu } from "../../modules/menu/application/menu-service.ts";
import { PIZZA_SIZES, PizzaId } from "../../modules/menu/domain/pizza.ts";
import type { PlaceOrder } from "../../modules/order/application/order-service.ts";
import type { PizzaBaked } from "../../modules/order/application/order-status.ts";
import { OrderId } from "../../modules/order/domain/order.ts";
import type { AddPizzaToShoppingCart } from "../../modules/shopping-cart/application/shopping-cart-service.ts";
import { LineItem } from "../../modules/shopping-cart/domain/line-item.ts";
import { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart.ts";
import { immutable } from "../../shared/domain/immutable.ts";
import type { Result } from "../../shared/domain/result.ts";
import { Fields, type InvalidData } from "./fields.ts";

/** m4/c1 */
export function parsePutPizzaOnMenu(body: unknown): Result<PutPizzaOnMenu, InvalidData> {
  const fields = Fields.of(body);
  const name = fields.text("name");
  const price = fields.money("price");
  const size = fields.choice("size", PIZZA_SIZES);
  return fields.result(() => immutable({ name, price: price(), size }));
}

/** m7/c1 */
export function parseAddPizzaToShoppingCart(body: unknown): Result<AddPizzaToShoppingCart, InvalidData> {
  const fields = Fields.of(body);
  const shoppingCartId = fields.text("shoppingCartId");
  const pizzaId = fields.text("pizzaId");
  const quantity = fields.wholeNumber("quantity");
  if (!Number.isNaN(quantity) && !LineItem.allowsQuantity(quantity)) {
    fields.problem("quantity", "must be at least 1");
  }
  // GAP: m7/c1 (special wishes: type undecided). Refused, because dropping a wish silently is worse.
  if (fields.has("specialWishes")) {
    fields.problem("specialWishes", "can't be accepted yet, its type is undecided");
  }
  return fields.result(() =>
    immutable({ shoppingCartId: new ShoppingCartId(shoppingCartId), pizzaId: new PizzaId(pizzaId), quantity }),
  );
}

/** m7/c2 */
export function parsePlaceOrder(body: unknown): Result<PlaceOrder, InvalidData> {
  const fields = Fields.of(body);
  const shoppingCartId = fields.text("shoppingCartId");
  const address = fields.group("deliveryAddress");
  const deliveryAddress = {
    street: address.text("street"),
    postalCode: address.text("postalCode"),
    city: address.text("city"),
  };
  return fields.result(() => immutable({ shoppingCartId: new ShoppingCartId(shoppingCartId), deliveryAddress }));
}

/** m7/e3 */
export function parsePizzaBaked(body: unknown): Result<PizzaBaked, InvalidData> {
  const fields = Fields.of(body);
  const orderId = fields.text("orderId");
  const pizzaId = fields.text("pizzaId");
  return fields.result(() =>
    immutable({ type: "Pizza Baked", orderId: new OrderId(orderId), pizzaId: new PizzaId(pizzaId) }),
  );
}
