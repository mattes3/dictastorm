import type { Database } from "bun:sqlite";
import { Menu, MenuId, type MenuRepository } from "../../modules/menu/domain/menu.ts";
import { Pizza, PizzaId, type PizzaSize } from "../../modules/menu/domain/pizza.ts";
import {
  Order,
  OrderId,
  OrderLine,
  type DeliveryAddress,
  type OrderRepository,
} from "../../modules/order/domain/order.ts";
import { LineItem } from "../../modules/shopping-cart/domain/line-item.ts";
import {
  ShoppingCart,
  ShoppingCartId,
  type ShoppingCartRepository,
} from "../../modules/shopping-cart/domain/shopping-cart.ts";
import { Money } from "../../shared/domain/money.ts";
import { JsonTable } from "./database.ts";

interface LineDocument {
  pizzaId: string;
  quantity: number;
}

function toLineDocument(line: { readonly pizzaId: PizzaId; readonly quantity: number }): LineDocument {
  return { pizzaId: line.pizzaId.value, quantity: line.quantity };
}

interface MenuDocument {
  id: string;
  pizzas: { id: string; name: string; price: { cents: number; currency: string }; size: PizzaSize }[];
}

export class SqliteMenuRepository implements MenuRepository {
  private readonly table: JsonTable<MenuDocument>;

  constructor(database: Database) {
    this.table = new JsonTable(database, "menus");
  }

  findById(id: MenuId): Menu | undefined {
    const document = this.table.find(id.value);
    return (
      document &&
      new Menu(
        new MenuId(document.id),
        document.pizzas.map(
          ({ id, name, price, size }) =>
            new Pizza(new PizzaId(id), name, new Money(price.cents, price.currency), size),
        ),
      )
    );
  }

  add(menu: Menu): void {
    this.table.put(menu.id.value, {
      id: menu.id.value,
      pizzas: menu.pizzas.map(({ id, name, price, size }) => ({
        id: id.value,
        name,
        price: { cents: price.cents, currency: price.currency },
        size,
      })),
    });
  }

  remove(id: MenuId): void {
    this.table.remove(id.value);
  }
}

interface ShoppingCartDocument {
  id: string;
  lineItems: LineDocument[];
}

export class SqliteShoppingCartRepository implements ShoppingCartRepository {
  private readonly table: JsonTable<ShoppingCartDocument>;

  constructor(database: Database) {
    this.table = new JsonTable(database, "shopping_carts");
  }

  findById(id: ShoppingCartId): ShoppingCart | undefined {
    const document = this.table.find(id.value);
    return (
      document &&
      new ShoppingCart(
        new ShoppingCartId(document.id),
        document.lineItems.map((item) => new LineItem(new PizzaId(item.pizzaId), item.quantity)),
      )
    );
  }

  add(shoppingCart: ShoppingCart): void {
    this.table.put(shoppingCart.id.value, {
      id: shoppingCart.id.value,
      lineItems: shoppingCart.lineItems.map(toLineDocument),
    });
  }

  remove(id: ShoppingCartId): void {
    this.table.remove(id.value);
  }
}

interface OrderDocument {
  id: string;
  lines: LineDocument[];
  deliveryAddress: DeliveryAddress;
}

export class SqliteOrderRepository implements OrderRepository {
  private readonly table: JsonTable<OrderDocument>;

  constructor(database: Database) {
    this.table = new JsonTable(database, "orders");
  }

  findById(id: OrderId): Order | undefined {
    const document = this.table.find(id.value);
    return (
      document &&
      new Order(
        new OrderId(document.id),
        document.lines.map((line) => new OrderLine(new PizzaId(line.pizzaId), line.quantity)),
        document.deliveryAddress,
      )
    );
  }

  add(order: Order): void {
    this.table.put(order.id.value, {
      id: order.id.value,
      lines: order.lines.map(toLineDocument),
      deliveryAddress: order.deliveryAddress,
    });
  }

  remove(id: OrderId): void {
    this.table.remove(id.value);
  }
}
