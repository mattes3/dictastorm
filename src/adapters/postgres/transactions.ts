// `Transactions` on Bun.sql (ADR 0007, ADR 0010). Bun.sql rolls back only when the callback
// throws, so an `Err` is thrown as a private exception inside and turned back into it outside.

import type { SQL } from "bun";
import { AsyncResult, Err } from "ts-results-es";
import type { EventBus, InTransaction, Transactions } from "../../application/ports";
import {
    agentRepository,
    apiKeyRepository,
    drawingRepository,
    invitationRepository,
    modelRepository,
    readOnlyLinkRepository,
    roomOverviewRepository,
    roomRepository,
    visitRepository,
} from "./repositories";

/** The EventBus for one transaction: it publishes through `tx`, so a rollback publishes nothing. */
export type EventBusFor = (tx: SQL) => EventBus;

/** The private exception that carries an `Err` out of `sql.begin`, so that Bun.sql rolls back. */
class RollBack {
    constructor(readonly error: unknown) {}
}

export function postgresTransactions(sql: SQL, eventBusFor: EventBusFor): Transactions {
    return {
        run<T, E>(work: (tx: InTransaction) => AsyncResult<T, E>): AsyncResult<T, E> {
            const committed = sql.begin(async (tx) =>
                work({
                    models: modelRepository(tx),
                    rooms: roomRepository(tx),
                    drawings: drawingRepository(tx),
                    apiKeys: apiKeyRepository(tx),
                    visits: visitRepository(tx),
                    invitations: invitationRepository(tx),
                    readOnlyLinks: readOnlyLinkRepository(tx),
                    agents: agentRepository(tx),
                    eventBus: eventBusFor(tx),
                }).mapErr((error): never => {
                    throw new RollBack(error);
                }),
            );
            return new AsyncResult(
                committed.catch((thrown: unknown) => {
                    if (thrown instanceof RollBack) return Err(thrown.error as E);
                    throw thrown;
                }),
            );
        },

        read(work) {
            return work({
                models: modelRepository(sql),
                rooms: roomRepository(sql),
                drawings: drawingRepository(sql),
                overviews: roomOverviewRepository(sql),
                visits: visitRepository(sql),
                invitations: invitationRepository(sql),
                readOnlyLinks: readOnlyLinkRepository(sql),
                agents: agentRepository(sql),
            });
        },
    };
}
