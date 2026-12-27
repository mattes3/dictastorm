import type { PizzaPutOnMenu } from "../../modules/menu/domain/events";
import type { OrderBaked, OrderPlaced } from "../../modules/order/domain/events";
import type { PizzaAdded } from "../../modules/shopping-cart/domain/events";
import type { EventPublisher } from "../../shared/application";

export type PublishedEvent = PizzaPutOnMenu | PizzaAdded | OrderPlaced | OrderBaked;

/** Event bus in the same process. It calls the subscribers directly, so they finish before the program ends. */
export class InProcessEventBus implements EventPublisher<PublishedEvent> {
  private readonly subscribers: ((event: PublishedEvent) => void)[] = [];

  subscribe<Type extends PublishedEvent["type"]>(
    type: Type,
    handle: (event: Extract<PublishedEvent, { type: Type }>) => void,
  ): void {
    this.subscribers.push((event) => {
      if (event.type === type) handle(event as Extract<PublishedEvent, { type: Type }>);
    });
  }

  /** A subscriber that throws doesn't keep the event from the others. The error is thrown at the end. */
  publish(events: readonly PublishedEvent[]): void {
    const errors: unknown[] = [];
    for (const event of events) {
      for (const subscriber of this.subscribers) {
        try {
          subscriber(event);
        } catch (error) {
          errors.push(error);
        }
      }
    }
    if (errors.length > 0) {
      throw new AggregateError(errors, `Stored, but an event wasn't handled: ${errors.map(String).join("; ")}`);
    }
  }
}
