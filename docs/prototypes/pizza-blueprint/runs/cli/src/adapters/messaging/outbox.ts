import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { BakePizza, KitchenGateway } from "../../modules/bake-every-ordered-pizza/application/kitchen-gateway.ts";
import type { OrderPlaced } from "../../modules/order/domain/events.ts";

/** Each receiver has one file, each message is one line of JSON. */
export class Outbox {
  constructor(private readonly folder: string) {}

  write(receiver: string, message: { readonly type: string }): void {
    mkdirSync(this.folder, { recursive: true });
    appendFileSync(join(this.folder, `${receiver}.jsonl`), `${JSON.stringify(message)}\n`);
  }
}

/** Gateway to the System m7/s1 */
export class OutboxKitchenGateway implements KitchenGateway {
  constructor(private readonly outbox: Outbox) {}

  async bakePizza(command: BakePizza): Promise<void> {
    this.outbox.write("kitchen", { type: "Bake Pizza", ...command });
  }
}

/** Outbound Event Adapter: m7/e2 goes to the Model Delivery, which is outside this program. */
export class DeliveryEventAdapter {
  constructor(private readonly outbox: Outbox) {}

  async orderPlaced(event: OrderPlaced): Promise<void> {
    this.outbox.write("delivery", event);
  }
}
