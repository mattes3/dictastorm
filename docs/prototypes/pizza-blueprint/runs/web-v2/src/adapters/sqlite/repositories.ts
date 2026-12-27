import type { Database } from "bun:sqlite";
import type { MenuId } from "../../modules/menu/domain/menu-id.ts";
import type { MenuRepository } from "../../modules/menu/domain/menu-repository.ts";
import { Menu } from "../../modules/menu/domain/menu.ts";
import { Pizza, PizzaId, type PizzaSize } from "../../modules/menu/domain/pizza.ts";
import type { DeliveryAddress } from "../../modules/order/domain/delivery-address.ts";
import type { OrderId } from "../../modules/order/domain/order-id.ts";
import { OrderLine } from "../../modules/order/domain/order-line.ts";
import type { OrderRepository } from "../../modules/order/domain/order-repository.ts";
import { Order } from "../../modules/order/domain/order.ts";
import { LineItem } from "../../modules/shopping-cart/domain/line-item.ts";
import type { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart-id.ts";
import type { ShoppingCartRepository } from "../../modules/shopping-cart/domain/shopping-cart-repository.ts";
import { ShoppingCart } from "../../modules/shopping-cart/domain/shopping-cart.ts";
import { Money } from "../../shared/money.ts";
import { unwrap } from "../../shared/result.ts";
import { Documents } from "./documents.ts";

interface MenuDocument {
  pizzas: { pizzaId: string; name: string; price: { cents: number; currency: string }; size: PizzaSize }[];
}

export class SqliteMenuRepository implements MenuRepository {
  private readonly documents: Documents<MenuDocument>;

  constructor(database: Database) {
    this.documents = new Documents(database, "menu");
  }

  findById(id: MenuId): Menu | undefined {
    const document = this.documents.find(id.value);
    if (!document) return undefined;
    return Menu.restore(
      document.pizzas.map(
        ({ pizzaId, name, price, size }) =>
          new Pizza(new PizzaId(pizzaId), name, unwrap(Money.create(price.cents, price.currency)), size),
      ),
    );
  }

  add(menu: Menu): void {
    this.documents.save(menu.id.value, {
      pizzas: menu.pizzas.map(({ id, name, price: { cents, currency }, size }) => ({
        pizzaId: id.value,
        name,
        price: { cents, currency },
        size,
      })),
    });
  }

  remove(id: MenuId): void {
    this.documents.remove(id.value);
  }
}

interface ShoppingCartDocument {
  lineItems: { pizzaId: string; quantity: number }[];
}

export class SqliteShoppingCartRepository implements ShoppingCartRepository {
  private readonly documents: Documents<ShoppingCartDocument>;

  constructor(database: Database) {
    this.documents = new Documents(database, "shopping_cart");
  }

  findById(id: ShoppingCartId): ShoppingCart | undefined {
    const document = this.documents.find(id.value);
    if (!document) return undefined;
    return ShoppingCart.restore(
      id,
      document.lineItems.map((item) => unwrap(LineItem.create(new PizzaId(item.pizzaId), item.quantity))),
    );
  }

  add(cart: ShoppingCart): void {
    this.documents.save(cart.id.value, {
      lineItems: cart.lineItems.map(({ pizzaId, quantity }) => ({ pizzaId: pizzaId.value, quantity })),
    });
  }

  remove(id: ShoppingCartId): void {
    this.documents.remove(id.value);
  }
}

interface OrderDocument {
  lines: { pizzaId: string; quantity: number; baked: boolean }[];
  deliveryAddress: DeliveryAddress;
}

export class SqliteOrderRepository implements OrderRepository {
  private readonly documents: Documents<OrderDocument>;

  constructor(database: Database) {
    this.documents = new Documents(database, "order");
  }

  findById(id: OrderId): Order | undefined {
    const document = this.documents.find(id.value);
    if (!document) return undefined;
    return Order.restore(
      id,
      document.lines.map((line) => new OrderLine(new PizzaId(line.pizzaId), line.quantity, line.baked)),
      document.deliveryAddress,
    );
  }

  add(order: Order): void {
    this.documents.save(order.id.value, {
      lines: order.lines.map(({ pizzaId, quantity, baked }) => ({ pizzaId: pizzaId.value, quantity, baked })),
      deliveryAddress: order.deliveryAddress,
    });
  }

  remove(id: OrderId): void {
    this.documents.remove(id.value);
  }
}
