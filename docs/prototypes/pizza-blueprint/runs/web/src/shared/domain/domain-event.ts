import type { Rejection, Result } from "./result.ts";

export interface DomainEvent {
  readonly type: string;
}

/** What an operation of an aggregate returns: the changed aggregate and the events it hands over. */
export type Outcome<T, E extends DomainEvent> = Result<
  { readonly value: T; readonly events: readonly E[] },
  Rejection
>;
