import { Id } from "../../../shared/id.ts";

export class OrderId extends Id {
  protected declare readonly brand: "Order";

  static create(): OrderId {
    return new OrderId(crypto.randomUUID());
  }
}
