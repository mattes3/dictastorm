import type { Menu, MenuId } from "./menu.ts";

/** m4/k1/repository */
export interface MenuRepository {
  findById(id: MenuId): Menu | undefined;
  add(menu: Menu): void;
  remove(id: MenuId): void;
}
