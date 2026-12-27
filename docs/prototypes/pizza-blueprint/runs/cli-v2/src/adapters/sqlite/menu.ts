import type { Database } from "bun:sqlite";
import type { MenuReadModel, MenuReadModelStore } from "../../modules/menu/application/menu-read-model";
import { Menu, MenuId } from "../../modules/menu/domain/menu";
import type { MenuRepository } from "../../modules/menu/domain/menu-repository";
import { Pizza, PizzaId, type PizzaSize } from "../../modules/menu/domain/pizza";
import { immutable } from "../../shared/immutable";
import { Money } from "../../shared/money";
import { unwrap } from "../../shared/result";
import { DocumentTable } from "./database";

type MenuDocument = {
  pizzas: { pizzaId: string; name: string; price: { cents: number; currency: string }; size: PizzaSize }[];
};

const toMoney = (price: { cents: number; currency: string }) => unwrap(Money.create(price.cents, price.currency));

export class SqliteMenuRepository implements MenuRepository {
  private readonly table: DocumentTable<MenuDocument>;

  constructor(database: Database) {
    this.table = new DocumentTable(database, "menu");
  }

  findById(id: MenuId): Menu | undefined {
    const document = this.table.find(id.value);
    if (!document) return undefined;
    const pizzas = document.pizzas.map((p) => new Pizza(new PizzaId(p.pizzaId), p.name, toMoney(p.price), p.size));
    return unwrap(Menu.create(pizzas));
  }

  add(menu: Menu): void {
    this.table.put(menu.id.value, { pizzas: menu.pizzas });
  }

  remove(id: MenuId): void {
    this.table.remove(id.value);
  }
}

export class SqliteMenuReadModelStore implements MenuReadModelStore {
  private readonly table: DocumentTable<MenuDocument>;

  constructor(database: Database) {
    this.table = new DocumentTable(database, "menu_read_model");
  }

  find(): MenuReadModel {
    const pizzas = this.table.find(MenuId.only.value)?.pizzas ?? [];
    return immutable({
      pizzas: pizzas.map((p) => ({
        pizzaId: new PizzaId(p.pizzaId),
        name: p.name,
        price: toMoney(p.price),
        size: p.size,
      })),
    });
  }

  save(menu: MenuReadModel): void {
    this.table.put(MenuId.only.value, menu);
  }
}
