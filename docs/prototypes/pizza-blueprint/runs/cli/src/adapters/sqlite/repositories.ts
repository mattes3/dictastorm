import type { Database } from "bun:sqlite";
import type { MenuRepository } from "../../modules/menu/domain/menu-repository.ts";
import { Menu, MenuId } from "../../modules/menu/domain/menu.ts";
import { Pizza, PizzaId } from "../../modules/menu/domain/pizza.ts";
import { OrderLine } from "../../modules/order/domain/order-line.ts";
import type { OrderRepository } from "../../modules/order/domain/order-repository.ts";
import { Order, OrderId } from "../../modules/order/domain/order.ts";
import { LineItem } from "../../modules/shopping-cart/domain/line-item.ts";
import type { ShoppingCartRepository } from "../../modules/shopping-cart/domain/shopping-cart-repository.ts";
import { ShoppingCart, ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart.ts";
import type { Id } from "../../shared/id.ts";
import { Money } from "../../shared/money.ts";
import { Documents } from "./database.ts";

class SqliteRepository<A extends { readonly id: I }, I extends Id> {
  private readonly documents: Documents<A>;

  constructor(database: Database, table: string, fromJson: (json: any) => A) {
    this.documents = new Documents(database, table, fromJson);
  }

  findById(id: I): A | undefined {
    return this.documents.find(id);
  }

  add(aggregate: A): void {
    this.documents.put(aggregate.id, aggregate);
  }

  remove(id: I): void {
    this.documents.remove(id);
  }
}

export class SqliteMenuRepository extends SqliteRepository<Menu, MenuId> implements MenuRepository {
  constructor(database: Database) {
    super(
      database,
      "menus",
      (json) =>
        new Menu(
          new MenuId(json.id),
          json.pizzas.map(
            (pizza: any) =>
              new Pizza(
                new PizzaId(pizza.pizzaId),
                pizza.name,
                new Money(pizza.price.cents, pizza.price.currency),
                pizza.size,
              ),
          ),
        ),
    );
  }
}

export class SqliteShoppingCartRepository
  extends SqliteRepository<ShoppingCart, ShoppingCartId>
  implements ShoppingCartRepository
{
  constructor(database: Database) {
    super(
      database,
      "shopping_carts",
      (json) =>
        new ShoppingCart(
          new ShoppingCartId(json.id),
          json.lineItems.map((item: any) => new LineItem(new PizzaId(item.pizzaId), item.quantity)),
        ),
    );
  }
}

export class SqliteOrderRepository extends SqliteRepository<Order, OrderId> implements OrderRepository {
  constructor(database: Database) {
    super(
      database,
      "orders",
      (json) =>
        new Order(
          new OrderId(json.id),
          json.lines.map((line: any) => new OrderLine(new PizzaId(line.pizzaId), line.quantity)),
          json.deliveryAddress,
        ),
    );
  }
}
