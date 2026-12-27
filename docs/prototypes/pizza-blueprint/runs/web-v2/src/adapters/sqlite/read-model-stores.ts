import type { Database } from "bun:sqlite";
import type { MenuReadModel, MenuReadModelStore } from "../../modules/menu/application/menu-read-model.ts";
import { PizzaId, type PizzaSize } from "../../modules/menu/domain/pizza.ts";
import type {
  OrderStatusReadModel,
  OrderStatusReadModelStore,
} from "../../modules/order/application/order-status-read-model.ts";
import type { OrderId } from "../../modules/order/domain/order-id.ts";
import type {
  ShoppingCartReadModel,
  ShoppingCartReadModelStore,
} from "../../modules/shopping-cart/application/shopping-cart-read-model.ts";
import { LineItem } from "../../modules/shopping-cart/domain/line-item.ts";
import type { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart-id.ts";
import { immutable } from "../../shared/immutable.ts";
import { Money } from "../../shared/money.ts";
import { unwrap } from "../../shared/result.ts";
import { Documents } from "./documents.ts";

interface MoneyDocument {
  cents: number;
  currency: string;
}

const toMoney = ({ cents, currency }: MoneyDocument) => unwrap(Money.create(cents, currency));
const fromMoney = ({ cents, currency }: Money): MoneyDocument => ({ cents, currency });

interface MenuDocument {
  pizzas: { pizzaId: string; name: string; price: MoneyDocument; size: PizzaSize }[];
}

export class SqliteMenuReadModelStore implements MenuReadModelStore {
  private static readonly onlyId = "menu";
  private readonly documents: Documents<MenuDocument>;

  constructor(database: Database) {
    this.documents = new Documents(database, "menu_read_model");
  }

  get(): MenuReadModel {
    const document = this.documents.find(SqliteMenuReadModelStore.onlyId) ?? { pizzas: [] };
    return immutable({
      pizzas: document.pizzas.map(({ pizzaId, name, price, size }) => ({
        pizzaId: new PizzaId(pizzaId),
        name,
        price: toMoney(price),
        size,
      })),
    });
  }

  save(menu: MenuReadModel): void {
    this.documents.save(SqliteMenuReadModelStore.onlyId, {
      pizzas: menu.pizzas.map(({ pizzaId, name, price, size }) => ({
        pizzaId: pizzaId.value,
        name,
        price: fromMoney(price),
        size,
      })),
    });
  }
}

interface ShoppingCartDocument {
  lines: { pizzaId: string; quantity: number }[];
  total: MoneyDocument;
}

export class SqliteShoppingCartReadModelStore implements ShoppingCartReadModelStore {
  private readonly documents: Documents<ShoppingCartDocument>;

  constructor(database: Database) {
    this.documents = new Documents(database, "shopping_cart_read_model");
  }

  find(id: ShoppingCartId): ShoppingCartReadModel | undefined {
    const document = this.documents.find(id.value);
    if (!document) return undefined;
    return immutable({
      lines: document.lines.map((line) => unwrap(LineItem.create(new PizzaId(line.pizzaId), line.quantity))),
      total: toMoney(document.total),
    });
  }

  save(id: ShoppingCartId, cart: ShoppingCartReadModel): void {
    this.documents.save(id.value, {
      lines: cart.lines.map(({ pizzaId, quantity }) => ({ pizzaId: pizzaId.value, quantity })),
      total: fromMoney(cart.total),
    });
  }
}

export class SqliteOrderStatusReadModelStore implements OrderStatusReadModelStore {
  private readonly documents: Documents<{ orderId: string; status: OrderStatusReadModel["status"] }>;

  constructor(database: Database) {
    this.documents = new Documents(database, "order_status_read_model");
  }

  find(id: OrderId): OrderStatusReadModel | undefined {
    const document = this.documents.find(id.value);
    return document && immutable({ orderId: id, status: document.status });
  }

  save({ orderId, status }: OrderStatusReadModel): void {
    this.documents.save(orderId.value, { orderId: orderId.value, status });
  }
}
