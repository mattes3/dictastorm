import type { DomainEvent } from "./domain-event.ts";

export interface Transaction {
  /** Everything `work` stores is stored together, or not at all if it throws. */
  run(work: () => void): void;
}

export interface EventPublisher {
  publish(events: readonly DomainEvent[]): void;
}

export interface Log {
  error(message: string, cause?: unknown): void;
}
