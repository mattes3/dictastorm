// Interim EventBus: processes a Model in this process, in the background, as `kick()` did
// before. pg-boss replaces it (ADR 0006). It publishes only after the transaction has committed,
// so the processing reads what the transaction wrote, and a rollback publishes nothing. Like
// pg-boss's `stately` policy, at most one processing runs per Model and one more waits.

import type { EventBus } from "../../application/ports";
import type { ModelRef } from "../../domain/repositories";

export function inProcessEventBus(processModel: (ref: ModelRef) => Promise<void>) {
    const running = new Map<string, { again: boolean }>();

    function start(ref: ModelRef): void {
        const key = `${ref.room}/${ref.model}`;
        const run = running.get(key);
        if (run) {
            run.again = true;
            return;
        }
        const state = { again: false };
        running.set(key, state);
        void (async () => {
            try {
                do {
                    state.again = false;
                    await processModel(ref).catch((e) => console.error(`Processing ${key} failed:`, e));
                } while (state.again);
            } finally {
                running.delete(key);
            }
        })();
    }

    return {
        /** Processes the Model now, e.g. for a queue an earlier process left behind. */
        process: start,
        forTransaction(): { eventBus: EventBus; afterCommit: () => void } {
            const toProcess: ModelRef[] = [];
            const process = async (ref: ModelRef) => void toProcess.push(ref);
            return {
                eventBus: {
                    fireStatementDictated: process,
                    fireStatementRetried: process,
                    fireStatementRemoved: process,
                    // Nothing draws the Model in the background yet: the page draws it on each request.
                    fireModelChanged: async () => {},
                },
                afterCommit: () => toProcess.forEach(start),
            };
        },
    };
}
