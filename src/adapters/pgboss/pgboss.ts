// pg-boss decides which process works on which Model (ADR 0006). The EventBus publishes inside
// the open transaction, so a rollback leaves no job. Two queues, "process Model" and "draw Model"
// (ADR 0009), each with policy `stately`, hold at most one waiting and one running job per Model,
// keyed `<room>/<model>`. A daily schedule deletes the API Keys unused for 30 days.

import type { SQL } from "bun";
import { fromBunSql, PgBoss } from "pg-boss";
import type { ModelService } from "../../application/model-service";
import type { EventBus } from "../../application/ports";
import type { RoomService } from "../../application/room-service";
import type { ModelRef } from "../../domain/repositories";
import type { EventBusFor } from "../postgres/transactions";

export const PROCESS_MODEL = "process-model";
export const DRAW_MODEL = "draw-model";
export const DELETE_UNUSED_API_KEYS = "delete-unused-api-keys";

/** Every day at 03:00 UTC. */
const DAILY = "0 3 * * *";

/** The events that put a Model's queue to work. */
const PROCESS_EVENTS = ["statementDictated", "statementRetried", "statementRemoved"] as const;
/** The events that have a Model's diagrams drawn again: it changed itself, or a Model it refers to did (ADR 0015). */
const DRAW_EVENTS = ["modelChanged", "originalChanged"] as const;
type Event = (typeof PROCESS_EVENTS)[number] | (typeof DRAW_EVENTS)[number];

export const singletonKey = (ref: ModelRef) => `${ref.room}/${ref.model}`;

/**
 * Starts pg-boss on the shared Bun.sql pool: it migrates its own schema, and both queues are
 * created and subscribed to their events. Every process does this; all of it is idempotent.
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
    await boss.createQueue(DRAW_MODEL, {
        policy: "stately",
        // PlantUML may be down for a moment: 3 retries, after about 2, 4 and 8 s.
        retryLimit: 3,
        retryDelay: 2,
        retryBackoff: true,
        expireInSeconds: 300,
        notify: true,
    });
    for (const event of DRAW_EVENTS) await boss.subscribe(event, DRAW_MODEL);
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
        const publish = (event: Event) => (ref: ModelRef) =>
            boss.publish(event, { room: ref.room, model: ref.model }, { singletonKey: singletonKey(ref), db });
        return {
            fireStatementDictated: publish("statementDictated"),
            fireStatementRetried: publish("statementRetried"),
            fireStatementRemoved: publish("statementRemoved"),
            fireModelChanged: publish("modelChanged"),
            fireOriginalChanged: publish("originalChanged"),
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
            // Without its Room's ID, which is a link: the Admin may have erased the Model (#116).
            console.warn("Processing a Model stopped: it is gone");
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

type DrawModel = ModelService["drawModel"];

/** What a draw Model job tells its handler: the Model, and how often it was tried already. */
export interface DrawJob {
    data: ModelRef;
    retryCount: number;
    retryLimit: number;
}

/**
 * The draw Model job handler. PlantUML failing before the last attempt throws, so that pg-boss
 * retries the job; the last attempt stores the failure instead (ADR 0009, ADR 0010).
 */
export async function drawModelJob(drawModel: DrawModel, job: DrawJob): Promise<void> {
    const ref = { room: job.data.room, model: job.data.model };
    const drawn = await drawModel(ref, { lastAttempt: job.retryCount >= job.retryLimit });
    if (drawn.isOk()) return;
    switch (drawn.error.kind) {
        case "notFound":
            console.warn("Drawing a Model stopped: it is gone");
            return;
        case "renderFailed":
            throw new Error(`Drawing ${singletonKey(ref)} failed: ${drawn.error.message}`);
        default:
            return drawn.error satisfies never;
    }
}

/** Sends a draw Model job for each Model that has no drawing yet. Every process does this at startup. */
export async function drawModelsWithoutDrawings(boss: PgBoss, refs: ModelRef[]): Promise<void> {
    for (const ref of refs) {
        await boss.send(DRAW_MODEL, { room: ref.room, model: ref.model }, { singletonKey: singletonKey(ref) });
    }
}

/** Registers this process's workers for the draw Model queue: each draws one Model at a time. */
export async function workOnDrawings(boss: PgBoss, drawModel: DrawModel, workers = 4): Promise<void> {
    const options = { localConcurrency: workers, notifyPollingIntervalSeconds: 5, includeMetadata: true } as const;
    await boss.work<ModelRef, unknown, typeof options>(DRAW_MODEL, options, async (jobs) => {
        for (const job of jobs) await drawModelJob(drawModel, job);
    });
}

type DeleteUnusedApiKeys = RoomService["deleteUnusedApiKeys"];

/**
 * Deletes the API Keys unused for 30 days once a day (#24). pg-boss sends the scheduled job once,
 * however many processes schedule it, and one of them works on it. A key is deleted at the time
 * the job runs.
 */
export async function deleteUnusedApiKeysDaily(boss: PgBoss, deleteUnusedApiKeys: DeleteUnusedApiKeys): Promise<void> {
    await boss.createQueue(DELETE_UNUSED_API_KEYS, { policy: "singleton", notify: true });
    await boss.schedule(DELETE_UNUSED_API_KEYS, DAILY);
    await boss.work(DELETE_UNUSED_API_KEYS, { notifyPollingIntervalSeconds: 60 }, async () => {
        const deleted = (await deleteUnusedApiKeys(new Date())).unwrap();
        if (deleted.length > 0) console.log(`Deleted the API Keys of ${deleted.length} Rooms, unused for 30 days`);
    });
}
