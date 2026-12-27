import type { Application } from "../../application";
import type { MenuReadModel } from "../../modules/menu/application/menu-read-model";
import type { OrderStatusReadModel } from "../../modules/order/application/order-status-read-model";
import type { OrderId } from "../../modules/order/domain/order";
import type { ShoppingCartReadModel } from "../../modules/shopping-cart/application/shopping-cart-read-model";
import type { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart";
import { fail, notFound, ok, type NotFound, type Result } from "../../shared/result";

/** Shows m4/r1 */
export function showMenu(app: Application): Result<MenuReadModel, never> {
  return ok(app.menuReadModel.find());
}

/** Shows m7/r2 */
export function showShoppingCart(app: Application, id: ShoppingCartId): Result<ShoppingCartReadModel, NotFound> {
  const cart = app.shoppingCartReadModels.find(id);
  return cart ? ok(cart) : fail(notFound(`Shopping Cart ${id.value}`));
}

/** Shows m7/r3 */
export function showOrderStatus(app: Application, id: OrderId): Result<OrderStatusReadModel, NotFound> {
  const status = app.orderStatusReadModels.find(id);
  return status ? ok(status) : fail(notFound(`Order ${id.value}`));
}
