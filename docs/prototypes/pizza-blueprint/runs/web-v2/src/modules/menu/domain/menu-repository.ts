import type { MenuId } from "./menu-id.ts";
import type { Menu } from "./menu.ts";

export interface MenuRepository {
  findById(id: MenuId): Menu | undefined;
  /** Replaces a Menu with the same ID. */
  add(menu: Menu): void;
  remove(id: MenuId): void;
}
