import type { DomainEvent } from "../../shared/domain-event.ts";
import type { EventPublisher, Log } from "../../shared/ports.ts";

/** Hands published Domain Events to their subscribers inside this process. */
export class InProcessEventBus implements EventPublisher {
  private readonly subscribers = new Map<string, ((event: DomainEvent) => void)[]>();

  constructor(private readonly log: Log) {}

  subscribe<E extends DomainEvent>(type: E["type"], subscriber: (event: E) => void): void {
    const subscribers = this.subscribers.get(type) ?? [];
    this.subscribers.set(type, [...subscribers, subscriber as (event: DomainEvent) => void]);
  }

  /**
   * The transaction is already over, so a failing subscriber can't undo anything. The failure is
   * logged with the whole event, and the other subscribers still get the event.
   */
  publish(events: readonly DomainEvent[]): void {
    for (const event of events) {
      for (const subscriber of this.subscribers.get(event.type) ?? []) {
        try {
          subscriber(event);
        } catch (error) {
          this.log.error(`A subscriber failed on ${JSON.stringify(event)}`, error);
        }
      }
    }
  }
}
