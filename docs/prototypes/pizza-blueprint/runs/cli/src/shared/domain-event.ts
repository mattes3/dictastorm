export interface DomainEvent {
  readonly type: string;
}

/** What an operation of an aggregate gives back when it isn't rejected. */
export interface Outcome<T, E extends DomainEvent> {
  readonly value: T;
  readonly events: readonly E[];
}
