import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type {
  BakePizza,
  KitchenGateway,
} from "../../modules/bake-every-ordered-pizza/application/bake-every-ordered-pizza-service.ts";
import type { OrderPlaced } from "../../modules/order/domain/order.ts";

/** Writes each message as a line of JSON to a file in the outbox folder. */
export class Outbox {
  constructor(private readonly folder: string) {}

  write(file: string, message: object): void {
    mkdirSync(this.folder, { recursive: true });
    appendFileSync(join(this.folder, file), `${JSON.stringify(message)}\n`);
  }
}

/** Gateway to the Kitchen (m7/s1): outbox/kitchen.jsonl */
export class OutboxKitchenGateway implements KitchenGateway {
  constructor(private readonly outbox: Outbox) {}

  bakePizza({ orderId, pizzaId, quantity }: BakePizza): void {
    this.outbox.write("kitchen.jsonl", { type: "Bake Pizza", orderId, pizzaId, quantity });
  }
}

/** Outbound Event Adapter for m7/e2, to the Model Delivery: outbox/delivery.jsonl */
export class DeliveryEventAdapter {
  constructor(private readonly outbox: Outbox) {}

  onOrderPlaced(event: OrderPlaced): void {
    this.outbox.write("delivery.jsonl", event);
  }
}
