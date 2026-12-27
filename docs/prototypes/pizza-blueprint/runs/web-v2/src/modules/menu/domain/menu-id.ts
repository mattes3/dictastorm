import { Id } from "../../../shared/id.ts";

export class MenuId extends Id {
  protected declare readonly brand: "Menu";
  /** There is exactly one Menu, so its ID is fixed and never leaves the application. */
  static readonly only = new MenuId("menu");
}
