// pg-boss decides which process works on which Model (ADR 0006). The EventBus publishes inside
// the open transaction, so a rollback leaves no job. Two queues, "process Model" and "draw Model"
// (ADR 0009), each with policy `stately`, hold at most one waiting and one running job per Model,
// keyed `<room>/<model>`. Daily schedules delete the API Keys unused for 30 days, and erase the Rooms closed
// for 30 days.

import type { SQL } from "bun";
import { fromBunSql, PgBoss } from "pg-boss";
import type { AdminService } from "../../application/admin-service";
import type { ModelService } from "../../application/model-service";
import type { EventBus } from "../../application/ports";
import type { RoomService } from "../../application/room-service";
import type { ModelRef } from "../../domain/repositories";
import { DAILY_JOBS_HOUR } from "../../domain/room";
import { forLog } from "../for-log";
import type { EventBusFor } from "../postgres/transactions";

export const PROCESS_MODEL = "process-model";
export const DRAW_MODEL = "draw-model";
export const DELETE_UNUSED_API_KEYS = "delete-unused-api-keys";
export const ERASE_CLOSED_ROOMS = "erase-closed-rooms";

/** Every day at the same hour. pg-boss reads it as UTC. */
const DAILY = `0 ${DAILY_JOBS_HOUR} * * *`;

/** The events that put a Model's queue to work. */
const PROCESS_EVENTS = ["statementDictated", "statementRetried", "statementRemoved", "roomReopened"] as const;
/** The events that have a Model's diagrams drawn again: it changed itself, a Model it refers to did
 * (ADR 0015), or its Room is open again, because nothing is drawn in a closed one. */
const DRAW_EVENTS = ["modelChanged", "originalChanged", "roomReopened"] as const;
type Event = (typeof PROCESS_EVENTS)[number] | (typeof DRAW_EVENTS)[number];

export const singletonKey = (ref: ModelRef) => `${ref.room}/${ref.model}`;

/**
 * Starts pg-boss on the shared Bun.sql pool: it migrates its own schema, and both queues are
 * created and subscribed to their events. Every process does this; all of it is idempotent.
 */
export async function startPgBoss(sql: SQL): Promise<PgBoss> {
    const boss = new PgBoss({ db: fromBunSql(sql), useListenNotify: true });
    boss.on("error", (e) => console.error("pg-boss:", forLog(e)));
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
            fireRoomReopened: publish("roomReopened"),
            forgetRoom: (room) => deleteJobsOf(boss, room, db),
        } satisfies EventBus;
    };
}

/**
 * Deletes every job of the Room, waiting, running or done: pg-boss keeps a done job for days, and it holds
 * the Room's ID. A worker that still runs one finds no Model and ends.
 */
async function deleteJobsOf(boss: PgBoss, room: string, db: ReturnType<typeof fromBunSql>): Promise<void> {
    for (const queue of [PROCESS_MODEL, DRAW_MODEL]) {
        // One page at a time, until none is left.
        for (;;) {
            const jobs = await boss.findJobs(queue, { data: { room }, db });
            if (jobs.length === 0) break;
            await boss.deleteJob(
                queue,
                jobs.map((j) => j.id),
                { db },
            );
        }
    }
}

type ProcessModel = ModelService["processModel"];

/**
 * The job handler: processes the Model's queue and handles what stopped it. A failed Statement
 * is not a failed job. pg-boss retries a job only when it throws or its process dies (ADR 0006,
 * ADR 0010).
 */
export async function processModelJob(processModel: ProcessModel, ref: ModelRef): Promise<void> {
    const processed = await processModel(ref);
    if (processed.isOk()) return;
    // No line here names the Room: its ID is its link.
    switch (processed.error.kind) {
        case "notFound":
            // The Admin may have erased the Model (#116).
            console.warn("Processing a Model stopped: it is gone");
            return;
        case "roomClosed":
            // What waits goes on when the Admin reopens the Room.
            console.warn("Processing a Model stopped: the Admin closed its Room");
            return;
        case "versionConflict":
            // The Statements stay queued: the next event picks them up again.
            console.warn("Processing a Model stopped: it kept changing at the same moment");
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
        case "roomClosed":
            console.warn("Drawing a Model stopped: the Admin closed its Room");
            return;
        case "renderFailed":
            throw new Error(`Drawing a Model failed: ${drawn.error.message}`);
        default:
            return drawn.error satisfies never;
    }
}

/**
 * Sends a draw Model job for each Model, all in one insert. Every process does this at startup for the Models
 * of open Rooms, because a new version of Dictastorm may draw them differently (ADR 0009). The job asks PlantUML
 * only for diagrams whose hash differs. Where a job already waits, the `stately` slot is taken and nothing is sent.
 */
export async function drawModels(boss: PgBoss, refs: ModelRef[]): Promise<void> {
    await boss.insert(
        DRAW_MODEL,
        refs.map((ref) => ({ data: { room: ref.room, model: ref.model }, singletonKey: singletonKey(ref) })),
    );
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

type EraseDueRooms = AdminService["eraseDueRooms"];

/**
 * Erases the Rooms closed for 30 days, once a day (#115), as `deleteUnusedApiKeysDaily` deletes API Keys.
 * The log names a Room by its number on the admin pages: its ID and its name are gone too.
 */
export async function eraseClosedRoomsDaily(boss: PgBoss, eraseDueRooms: EraseDueRooms): Promise<void> {
    await boss.createQueue(ERASE_CLOSED_ROOMS, { policy: "singleton", notify: true });
    await boss.schedule(ERASE_CLOSED_ROOMS, DAILY);
    await boss.work(ERASE_CLOSED_ROOMS, { notifyPollingIntervalSeconds: 60 }, async () => {
        const erased = (await eraseDueRooms(new Date())).unwrap();
        for (const number of erased) console.log(`Erased Room ${number}, closed for 30 days`);
    });
}
