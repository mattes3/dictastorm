// Interim EventBus: processes a Model in this process, in the background, as `kick()` did
// before. pg-boss replaces it (ADR 0006). It publishes only after the transaction has committed,
// so the processing reads what the transaction wrote, and a rollback publishes nothing. Like
// pg-boss's `stately` policy, at most one processing runs per Model and one more waits.

import type { AsyncResult } from "ts-results-es";
import type { ModelError } from "../../application/model-service";
import type { EventBus } from "../../application/ports";
import type { ModelRef } from "../../domain/repositories";

/**
 * The job handler: processes the Model's queue and handles what stopped it, once. What throws is
 * left to the caller, as pg-boss would retry it (ADR 0010).
 */
async function processJob(processModel: (ref: ModelRef) => AsyncResult<void, ModelError>, ref: ModelRef) {
    const processed = await processModel(ref);
    if (processed.isOk()) return;
    const key = `${ref.room}/${ref.model}`;
    switch (processed.error.kind) {
        case "notFound":
            console.warn(`Processing ${key} stopped: the Model is gone`);
            return;
        case "versionConflict":
            // The Statements stay queued: the next event or restart picks them up again.
            console.warn(`Processing ${key} stopped: the Model kept changing at the same moment`);
            return;
        default:
            return processed.error satisfies never;
    }
}

export function inProcessEventBus(processModel: (ref: ModelRef) => AsyncResult<void, ModelError>) {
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
                    await processJob(processModel, ref).catch((e) => console.error(`Processing ${key} failed:`, e));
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
