import type { BakePizza } from "../../modules/bake-every-ordered-pizza/application/bake-pizza.ts";
import type { KitchenGateway } from "../../modules/bake-every-ordered-pizza/application/kitchen-gateway.ts";
import { OutboxFile } from "./outbox-file.ts";

export class OutboxKitchenGateway implements KitchenGateway {
  private readonly file: OutboxFile;

  constructor(outboxDirectory: string) {
    this.file = new OutboxFile(outboxDirectory, "kitchen.jsonl");
  }

  bakePizza({ orderId, pizzaId, quantity }: BakePizza): void {
    this.file.write({ type: "Bake Pizza", orderId, pizzaId, quantity });
  }
}
