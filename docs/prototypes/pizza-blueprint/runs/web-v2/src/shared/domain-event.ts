export interface DomainEvent {
  readonly type: string;
}

/** What an operation of an aggregate results in: a value, and the Domain Events it hands over. */
export interface Outcome<T, E extends DomainEvent> {
  readonly value: T;
  readonly events: readonly E[];
}
