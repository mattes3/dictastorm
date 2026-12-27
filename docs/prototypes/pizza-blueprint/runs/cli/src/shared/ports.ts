import type { DomainEvent } from "./domain-event.ts";

export interface EventPublisher {
  /** Resolves when all subscribers are done. */
  publish(events: readonly DomainEvent[]): Promise<void>;
}

export interface Transaction {
  /** Runs the work in one transaction. If it throws, nothing is stored. */
  run<T>(work: () => T): T;
}
