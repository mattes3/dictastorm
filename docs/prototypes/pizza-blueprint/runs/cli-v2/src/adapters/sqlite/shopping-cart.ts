import type { Database } from "bun:sqlite";
import { PizzaId } from "../../modules/menu/domain/pizza";
import type {
  ShoppingCartReadModel,
  ShoppingCartReadModelStore,
} from "../../modules/shopping-cart/application/shopping-cart-read-model";
import { LineItem } from "../../modules/shopping-cart/domain/line-item";
import { ShoppingCart, ShoppingCartId } from "../../modules/shopping-cart/domain/shopping-cart";
import type { ShoppingCartRepository } from "../../modules/shopping-cart/domain/shopping-cart-repository";
import { immutable } from "../../shared/immutable";
import { Money } from "../../shared/money";
import { unwrap } from "../../shared/result";
import { DocumentTable } from "./database";

type LineItemDocument = { pizzaId: string; quantity: number };

const toLineItem = (line: LineItemDocument) => unwrap(LineItem.create(new PizzaId(line.pizzaId), line.quantity));

export class SqliteShoppingCartRepository implements ShoppingCartRepository {
  private readonly table: DocumentTable<{ shoppingCartId: string; lineItems: LineItemDocument[] }>;

  constructor(database: Database) {
    this.table = new DocumentTable(database, "shopping_cart");
  }

  findById(id: ShoppingCartId): ShoppingCart | undefined {
    const document = this.table.find(id.value);
    if (!document) return undefined;
    return unwrap(ShoppingCart.create(new ShoppingCartId(document.shoppingCartId), document.lineItems.map(toLineItem)));
  }

  add(cart: ShoppingCart): void {
    this.table.put(cart.id.value, { shoppingCartId: cart.id, lineItems: cart.lineItems });
  }

  remove(id: ShoppingCartId): void {
    this.table.remove(id.value);
  }
}

export class SqliteShoppingCartReadModelStore implements ShoppingCartReadModelStore {
  private readonly table: DocumentTable<{
    lines: LineItemDocument[];
    total: { cents: number; currency: string };
  }>;

  constructor(database: Database) {
    this.table = new DocumentTable(database, "shopping_cart_read_model");
  }

  find(id: ShoppingCartId): ShoppingCartReadModel | undefined {
    const document = this.table.find(id.value);
    if (!document) return undefined;
    return immutable({
      lines: document.lines.map(toLineItem),
      total: unwrap(Money.create(document.total.cents, document.total.currency)),
    });
  }

  save(id: ShoppingCartId, cart: ShoppingCartReadModel): void {
    this.table.put(id.value, cart);
  }
}
