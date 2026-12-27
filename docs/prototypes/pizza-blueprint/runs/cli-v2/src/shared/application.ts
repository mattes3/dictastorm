/** Runs the work in one transaction. If the work throws, nothing is stored. */
export interface Transaction {
  run<T>(work: () => T): T;
}

/** Publishes Domain Events. All subscribers have finished when publish returns. */
export interface EventPublisher<Event> {
  publish(events: readonly Event[]): void;
}
