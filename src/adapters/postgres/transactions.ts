// `Transactions` on Bun.sql (ADR 0007, ADR 0010). Bun.sql rolls back only when the callback
// throws, so an `Err` is thrown as a private exception inside and turned back into it outside.

import type { SQL } from "bun";
import { AsyncResult, Err } from "ts-results-es";
import type { EventBus, InTransaction, Transactions } from "../../application/ports";
import { modelRepository, roomRepository } from "./repositories";

/**
 * The EventBus for one transaction, bound to it. `afterCommit` runs once the transaction has
 * committed, for an EventBus that cannot publish inside it.
 */
export type EventBusFor = (tx: SQL) => { eventBus: EventBus; afterCommit: () => void };

/** The private exception that carries an `Err` out of `sql.begin`, so that Bun.sql rolls back. */
class RollBack {
    constructor(readonly error: unknown) {}
}

export function postgresTransactions(sql: SQL, eventBusFor: EventBusFor): Transactions {
    return {
        run<T, E>(work: (tx: InTransaction) => AsyncResult<T, E>): AsyncResult<T, E> {
            let afterCommit = () => {};
            const committed = sql.begin(async (tx) => {
                const bound = eventBusFor(tx);
                afterCommit = bound.afterCommit;
                return work({
                    models: modelRepository(tx),
                    rooms: roomRepository(tx),
                    eventBus: bound.eventBus,
                }).mapErr((error): never => {
                    throw new RollBack(error);
                });
            });
            return new AsyncResult(
                committed.then(
                    (result) => {
                        afterCommit();
                        return result;
                    },
                    (thrown: unknown) => {
                        if (thrown instanceof RollBack) return Err(thrown.error as E);
                        throw thrown;
                    },
                ),
            );
        },

        read(work) {
            return work({ models: modelRepository(sql), rooms: roomRepository(sql) });
        },
    };
}
