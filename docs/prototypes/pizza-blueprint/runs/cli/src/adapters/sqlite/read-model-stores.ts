import type { Database } from "bun:sqlite";
import type { MenuReadModel, MenuReadModelStore } from "../../modules/menu/application/menu-read-model.ts";
import { THE_MENU } from "../../modules/menu/domain/menu.ts";
import { PizzaId } from "../../modules/menu/domain/pizza.ts";
import type { OrderStatusRecord, OrderStatusStore } from "../../modules/order/application/order-status-read-model.ts";
import { OrderId } from "../../modules/order/domain/order.ts";
import type {
  ShoppingCartReadModel,
  ShoppingCartReadModelStore,
} from "../../modules/shopping-cart/application/shopping-cart-read-model.ts";
import { LineItem } from "../../modules/shopping-cart/domain/line-item.ts";
import type { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart.ts";
import { Money } from "../../shared/money.ts";
import { Documents } from "./database.ts";

const money = (json: any) => new Money(json.cents, json.currency);

export class SqliteMenuReadModelStore implements MenuReadModelStore {
  private readonly documents: Documents<MenuReadModel>;

  constructor(database: Database) {
    this.documents = new Documents(database, "menu_read_model", (json) => ({
      pizzas: json.pizzas.map((pizza: any) => ({
        pizzaId: new PizzaId(pizza.pizzaId),
        name: pizza.name,
        price: money(pizza.price),
        size: pizza.size,
      })),
    }));
  }

  get(): MenuReadModel {
    return this.documents.find(THE_MENU) ?? { pizzas: [] };
  }

  put(menu: MenuReadModel): void {
    this.documents.put(THE_MENU, menu);
  }
}

export class SqliteShoppingCartReadModelStore implements ShoppingCartReadModelStore {
  private readonly documents: Documents<ShoppingCartReadModel>;

  constructor(database: Database) {
    this.documents = new Documents(database, "shopping_cart_read_model", (json) => ({
      lines: json.lines.map((line: any) => new LineItem(new PizzaId(line.pizzaId), line.quantity)),
      total: money(json.total),
    }));
  }

  find(id: ShoppingCartId): ShoppingCartReadModel | undefined {
    return this.documents.find(id);
  }

  put(id: ShoppingCartId, cart: ShoppingCartReadModel): void {
    this.documents.put(id, cart);
  }
}

export class SqliteOrderStatusStore implements OrderStatusStore {
  private readonly documents: Documents<OrderStatusRecord>;

  constructor(database: Database) {
    this.documents = new Documents(database, "order_status_read_model", (json) => ({
      readModel: { orderId: new OrderId(json.readModel.orderId), status: json.readModel.status },
      toBake: json.toBake.map((id: string) => new PizzaId(id)),
    }));
  }

  find(id: OrderId): OrderStatusRecord | undefined {
    return this.documents.find(id);
  }

  put(record: OrderStatusRecord): void {
    this.documents.put(record.readModel.orderId, record);
  }
}
