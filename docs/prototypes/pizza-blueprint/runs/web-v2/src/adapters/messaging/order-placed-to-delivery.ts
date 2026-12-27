import type { OrderPlaced } from "../../modules/order/domain/order-placed.ts";
import type { InProcessEventBus } from "./event-bus.ts";
import { OutboxFile } from "./outbox-file.ts";

/** Outbound Event Adapter: sends Order Placed (m7/e2) to the Model Delivery. */
export function sendOrderPlacedToDelivery(bus: InProcessEventBus, outboxDirectory: string): void {
  const file = new OutboxFile(outboxDirectory, "delivery.jsonl");
  bus.subscribe<OrderPlaced>("Order Placed", ({ type, orderId, lines, deliveryAddress }) =>
    file.write({ type, orderId, lines, deliveryAddress }),
  );
}
