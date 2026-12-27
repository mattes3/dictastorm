import type { Database } from "bun:sqlite";
import type { MenuReadModel, MenuReadModelStore } from "../../modules/menu/application/menu-read-model.ts";
import { PizzaId, type PizzaSize } from "../../modules/menu/domain/pizza.ts";
import type { OrderStatusStore, StoredOrderStatus } from "../../modules/order/application/order-status.ts";
import { OrderId } from "../../modules/order/domain/order.ts";
import type {
  ShoppingCartReadModel,
  ShoppingCartReadModelStore,
} from "../../modules/shopping-cart/application/shopping-cart-read-model.ts";
import { LineItem } from "../../modules/shopping-cart/domain/line-item.ts";
import type { ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart.ts";
import { immutable } from "../../shared/domain/immutable.ts";
import { Money } from "../../shared/domain/money.ts";
import { JsonTable } from "./database.ts";

interface MoneyDocument {
  cents: number;
  currency: string;
}

function toMoneyDocument({ cents, currency }: Money): MoneyDocument {
  return { cents, currency };
}

function toMoney({ cents, currency }: MoneyDocument): Money {
  return new Money(cents, currency);
}

const THE_ONLY_ONE = "menu";

export class SqliteMenuReadModelStore implements MenuReadModelStore {
  private readonly table: JsonTable<{
    pizzas: { pizzaId: string; name: string; price: MoneyDocument; size: PizzaSize }[];
  }>;

  constructor(database: Database) {
    this.table = new JsonTable(database, "menu_read_model");
  }

  get(): MenuReadModel {
    const pizzas = this.table.find(THE_ONLY_ONE)?.pizzas ?? [];
    return immutable({
      pizzas: pizzas.map(({ pizzaId, name, price, size }) => ({
        pizzaId: new PizzaId(pizzaId),
        name,
        price: toMoney(price),
        size,
      })),
    });
  }

  save(menu: MenuReadModel): void {
    this.table.put(THE_ONLY_ONE, {
      pizzas: menu.pizzas.map(({ pizzaId, name, price, size }) => ({
        pizzaId: pizzaId.value,
        name,
        price: toMoneyDocument(price),
        size,
      })),
    });
  }
}

export class SqliteShoppingCartReadModelStore implements ShoppingCartReadModelStore {
  private readonly table: JsonTable<{
    lines: { pizzaId: string; quantity: number }[];
    total: MoneyDocument;
  }>;

  constructor(database: Database) {
    this.table = new JsonTable(database, "shopping_cart_read_model");
  }

  find(id: ShoppingCartId): ShoppingCartReadModel | undefined {
    const document = this.table.find(id.value);
    return (
      document &&
      immutable({
        lines: document.lines.map((line) => new LineItem(new PizzaId(line.pizzaId), line.quantity)),
        total: toMoney(document.total),
      })
    );
  }

  save(id: ShoppingCartId, shoppingCart: ShoppingCartReadModel): void {
    this.table.put(id.value, {
      lines: shoppingCart.lines.map(({ pizzaId, quantity }) => ({ pizzaId: pizzaId.value, quantity })),
      total: toMoneyDocument(shoppingCart.total),
    });
  }
}

export class SqliteOrderStatusStore implements OrderStatusStore {
  private readonly table: JsonTable<{
    orderId: string;
    status: StoredOrderStatus["status"];
    notYetBaked: string[];
  }>;

  constructor(database: Database) {
    this.table = new JsonTable(database, "order_status_read_model");
  }

  find(id: OrderId): StoredOrderStatus | undefined {
    const document = this.table.find(id.value);
    return (
      document &&
      immutable({
        orderId: new OrderId(document.orderId),
        status: document.status,
        notYetBaked: document.notYetBaked.map((pizzaId) => new PizzaId(pizzaId)),
      })
    );
  }

  save({ orderId, status, notYetBaked }: StoredOrderStatus): void {
    this.table.put(orderId.value, {
      orderId: orderId.value,
      status,
      notYetBaked: notYetBaked.map((pizzaId) => pizzaId.value),
    });
  }
}
