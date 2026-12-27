import type { DomainEvent, Outcome } from "../domain/domain-event.ts";
import { ok, type Rejection, type Result } from "../domain/result.ts";

export interface Transaction {
  run<T>(work: () => T): T;
}

export interface EventBus {
  publish(event: DomainEvent): void;
}

/**
 * Runs the work in one transaction and publishes the events after it.
 * After a Rejection nothing is published; the work returns it before it stores anything.
 * Finding the aggregates is inside the transaction too, so that no update gets lost.
 */
export function runOperation<T>(
  transaction: Transaction,
  eventBus: EventBus,
  work: () => Outcome<T, DomainEvent>,
): Result<T, Rejection> {
  const outcome = transaction.run(work);
  if (!outcome.ok) return outcome;
  for (const event of outcome.value.events) eventBus.publish(event);
  return ok(outcome.value.value);
}
