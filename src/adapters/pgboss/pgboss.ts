// pg-boss decides which process works on which Model (ADR 0006). The EventBus publishes inside
// the open transaction, so a rollback leaves no job. One "process Model" queue, policy `stately`,
// holds at most one waiting and one running job per Model, keyed `<room>/<model>`.

import type { SQL } from "bun";
import { fromBunSql, PgBoss } from "pg-boss";
import type { ModelService } from "../../application/model-service";
import type { EventBus } from "../../application/ports";
import type { ModelRef } from "../../domain/repositories";
import type { EventBusFor } from "../postgres/transactions";

export const PROCESS_MODEL = "process-model";

/** The events that put a Model's queue to work. */
const PROCESS_EVENTS = ["statementDictated", "statementRetried", "statementRemoved"] as const;
type ProcessEvent = (typeof PROCESS_EVENTS)[number];

export const singletonKey = (ref: ModelRef) => `${ref.room}/${ref.model}`;

/**
 * Starts pg-boss on the shared Bun.sql pool: it migrates its own schema, and the "process Model"
 * queue is created and subscribed to its events. Every process does this; all of it is idempotent.
 */
export async function startPgBoss(sql: SQL): Promise<PgBoss> {
    const boss = new PgBoss({ db: fromBunSql(sql), useListenNotify: true });
    boss.on("error", (e) => console.error("pg-boss:", e));
    await boss.start();
    await boss.createQueue(PROCESS_MODEL, {
        policy: "stately",
        // A process killed mid-Statement stops its heartbeat: the job is retried, maybe elsewhere.
        heartbeatSeconds: 30,
        expireInSeconds: 1800,
        notify: true,
    });
    for (const event of PROCESS_EVENTS) await boss.subscribe(event, PROCESS_MODEL);
    return boss;
}

/**
 * The EventBus for one open transaction. pg-boss inserts the job through the transaction's own
 * connection. Into a taken `stately` slot it inserts nothing, without an error: the waiting job
 * will process the Statement too.
 */
export function pgBossEventBus(boss: PgBoss): EventBusFor {
    return (tx) => {
        const db = fromBunSql(tx);
        const publish = (event: ProcessEvent) => (ref: ModelRef) =>
            boss.publish(event, { room: ref.room, model: ref.model }, { singletonKey: singletonKey(ref), db });
        return {
            fireStatementDictated: publish("statementDictated"),
            fireStatementRetried: publish("statementRetried"),
            fireStatementRemoved: publish("statementRemoved"),
            // Nothing draws the Model in the background yet: the page draws it on each request.
            fireModelChanged: async () => {},
        } satisfies EventBus;
    };
}

type ProcessModel = ModelService["processModel"];

/**
 * The job handler: processes the Model's queue and handles what stopped it. A failed Statement
 * is not a failed job. pg-boss retries a job only when it throws or its process dies (ADR 0006,
 * ADR 0010).
 */
async function processModelJob(processModel: ProcessModel, ref: ModelRef): Promise<void> {
    const processed = await processModel(ref);
    if (processed.isOk()) return;
    const key = singletonKey(ref);
    switch (processed.error.kind) {
        case "notFound":
            console.warn(`Processing ${key} stopped: the Model is gone`);
            return;
        case "versionConflict":
            // The Statements stay queued: the next event picks them up again.
            console.warn(`Processing ${key} stopped: the Model kept changing at the same moment`);
            return;
        default:
            return processed.error satisfies never;
    }
}

/**
 * Sends a "process Model" job for each Model with work, so that no Statement waits for an event
 * that already came and went. Every process does this at startup: where a job already waits, the
 * `stately` slot is taken and nothing is sent.
 */
export async function processModelsWithWork(boss: PgBoss, refs: ModelRef[]): Promise<void> {
    for (const ref of refs) {
        await boss.send(PROCESS_MODEL, { room: ref.room, model: ref.model }, { singletonKey: singletonKey(ref) });
    }
}

/**
 * Registers this process's workers for the "process Model" queue: each works on one Model at a
 * time. NOTIFY wakes them for a new job. A job that waited while another ran for its Model gets
 * no NOTIFY when that one ends, so polling finds it within a few seconds.
 */
export async function workOnModels(boss: PgBoss, processModel: ProcessModel, workers = 10): Promise<void> {
    const options = { localConcurrency: workers, notifyPollingIntervalSeconds: 5 };
    await boss.work<ModelRef>(PROCESS_MODEL, options, async (jobs) => {
        for (const job of jobs) await processModelJob(processModel, { room: job.data.room, model: job.data.model });
    });
}
