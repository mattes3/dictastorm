import type { EventBus } from "../../shared/application/run-operation.ts";
import type { DomainEvent } from "../../shared/domain/domain-event.ts";

export class InProcessEventBus implements EventBus {
  private readonly subscribers = new Map<string, ((event: DomainEvent) => void)[]>();

  subscribe<E extends DomainEvent>(type: E["type"], subscriber: (event: E) => void): void {
    const subscribers = this.subscribers.get(type) ?? [];
    // The type of an event decides its shape, so the cast is safe.
    subscribers.push(subscriber as (event: DomainEvent) => void);
    this.subscribers.set(type, subscribers);
  }

  /**
   * The transaction is over when an event is published. So a subscriber that fails is logged with the
   * event and doesn't make the operation look failed, nor does it keep the event from the others.
   */
  publish(event: DomainEvent): void {
    for (const subscriber of this.subscribers.get(event.type) ?? []) {
      try {
        subscriber(event);
      } catch (error) {
        console.error(`A subscriber failed on ${JSON.stringify(event)}`, error);
      }
    }
  }
}
