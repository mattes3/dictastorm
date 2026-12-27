import type { DomainEvent } from "../../shared/domain-event.ts";
import type { EventPublisher } from "../../shared/ports.ts";

type Subscriber<E extends DomainEvent> = (event: E) => Promise<void>;

export class InProcessEventBus implements EventPublisher {
  private readonly subscribers = new Map<string, Subscriber<any>[]>();

  subscribe<E extends DomainEvent>(type: E["type"], subscriber: Subscriber<E>): void {
    this.subscribers.set(type, [...(this.subscribers.get(type) ?? []), subscriber]);
  }

  /** One failing subscriber doesn't keep the event from the others. */
  async publish(events: readonly DomainEvent[]): Promise<void> {
    const failures: string[] = [];
    for (const event of events) {
      for (const subscriber of this.subscribers.get(event.type) ?? []) {
        try {
          await subscriber(event);
        } catch (error) {
          failures.push(`${event.type}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    if (failures.length > 0) {
      throw new Error(`The change is stored, but passing on its Domain Events failed. ${failures.join("; ")}`);
    }
  }
}
