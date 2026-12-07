// `Transactions` on Bun.sql (ADR 0007, ADR 0010). Bun.sql rolls back only when the callback
// throws, so an `Err` is thrown as a private exception inside and turned back into it outside.

import type { SQL } from "bun";
import type { Result } from "ts-results-es";
import type { EventBus, InTransaction, Transactions } from "../../application/ports";
import { modelRepository, roomRepository } from "./repositories";

/**
 * The EventBus for one transaction, bound to it. `afterCommit` runs once the transaction has
 * committed, for an EventBus that cannot publish inside it.
 */
export type EventBusFor = (tx: SQL) => { eventBus: EventBus; afterCommit: () => void };

class RollBack {
    constructor(readonly result: unknown) {}
}

export function postgresTransactions(sql: SQL, eventBusFor: EventBusFor): Transactions {
    return {
        async run<T, E>(work: (tx: InTransaction) => Promise<Result<T, E>>): Promise<Result<T, E>> {
            let afterCommit = () => {};
            try {
                const result: Result<T, E> = await sql.begin(async (tx) => {
                    const bound = eventBusFor(tx);
                    afterCommit = bound.afterCommit;
                    const result = await work({
                        models: modelRepository(tx),
                        rooms: roomRepository(tx),
                        eventBus: bound.eventBus,
                    });
                    if (result.isErr()) throw new RollBack(result);
                    return result;
                });
                afterCommit();
                return result;
            } catch (e) {
                if (e instanceof RollBack) return e.result as Result<T, E>;
                throw e;
            }
        },

        read(work) {
            return work({ models: modelRepository(sql), rooms: roomRepository(sql) });
        },
    };
}
