import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { SQL } from "bun";
import type { PgBoss } from "pg-boss";
import { AsyncResult, Err, Ok } from "ts-results-es";
import { fakeDiagramRenderer } from "../../application/fakes";
import { modelService } from "../../application/model-service";
import type { ChangeProposer, Transactions } from "../../application/ports";
import { applyChanges, emptyModel } from "../../domain/model";
import type { ModelRef } from "../../domain/repositories";
import { newRoom } from "../../domain/room";
import { emptyState, startProcessing, submit } from "../../domain/state";
import { drawingSource, VIEWS } from "../../domain/views";
import {
    apiKeyRepository,
    drawingRepository,
    modelRepository,
    modelsInOpenRooms,
    modelsWithWork,
    roomRepository,
} from "../postgres/repositories";
import { testDatabase } from "../postgres/test-database";
import { postgresTransactions } from "../postgres/transactions";
import {
    DELETE_UNUSED_API_KEYS,
    DRAW_MODEL,
    deleteUnusedApiKeysDaily,
    drawModelJob,
    drawModels,
    ERASE_CLOSED_ROOMS,
    eraseClosedRoomsDaily,
    PROCESS_MODEL,
    pgBossEventBus,
    processModelJob,
    processModelsWithWork,
    singletonKey,
    startPgBoss,
    workOnDrawings,
    workOnModels,
} from "./pgboss";

let sql: SQL;
let url: string;
let drop: () => Promise<void>;
let boss: PgBoss;
let transactions: Transactions;
/** The other processes a test started, stopped after it. */
const toStop: (() => Promise<void>)[] = [];

beforeAll(async () => {
    ({ sql, url, drop } = await testDatabase());
    boss = await startPgBoss(sql);
    transactions = postgresTransactions(sql, pgBossEventBus(boss));
});
// The tests share one queue: no test sees the jobs of another.
beforeEach(async () => {
    await boss.deleteAllJobs(PROCESS_MODEL);
    await boss.deleteAllJobs(DRAW_MODEL);
});
afterEach(async () => {
    for (const stop of toStop.splice(0)) await stop();
});
afterAll(async () => {
    await boss.stop({ graceful: false });
    await drop();
});

let rooms = 0;
/** A new Room with its API Key and its empty Model 1, under a fresh ID. */
async function aRoom(): Promise<ModelRef> {
    const id = `room${String(++rooms).padStart(18, "0")}`;
    const { room, walls, boundedContexts } = newRoom(id, "Pizza Shop");
    await roomRepository(sql).create(room, walls, boundedContexts);
    await apiKeyRepository(sql).set(id, { key: "sk-test", hint: "sk-t…" }, new Date());
    const model = await roomRepository(sql).takeModelNumber(id);
    await modelRepository(sql).create({ room: id, model }, { wall: 1, boundedContext: 1 }, emptyState());
    return { room: id, model };
}

/** The Model's "process Model" jobs that wait or run. */
const jobsFor = (ref: ModelRef) => boss.findJobs<ModelRef>(PROCESS_MODEL, { key: singletonKey(ref), queued: true });

/** The Model's "draw Model" jobs that wait or run. */
const drawJobsFor = (ref: ModelRef) => boss.findJobs<ModelRef>(DRAW_MODEL, { key: singletonKey(ref), queued: true });

/** Fires modelChanged in a transaction of its own, which `outcome` commits or rolls back. */
const fireChanged = (ref: ModelRef, outcome: "commit" | "rollback" = "commit") =>
    transactions.run(({ eventBus }) =>
        new AsyncResult(eventBus.fireModelChanged(ref).then(() => Ok.EMPTY)).andThen(() =>
            outcome === "commit" ? Ok.EMPTY : Err({ kind: "versionConflict" as const }),
        ),
    );

/** Fires statementDictated in a transaction of its own, which `outcome` commits or rolls back. */
const fireDictated = (ref: ModelRef, outcome: "commit" | "rollback" = "commit") =>
    transactions.run(({ eventBus }) =>
        new AsyncResult(eventBus.fireStatementDictated(ref).then(() => Ok.EMPTY)).andThen(() =>
            outcome === "commit" ? Ok.EMPTY : Err({ kind: "versionConflict" as const }),
        ),
    );

async function eventually(check: () => Promise<boolean>, seconds = 15): Promise<void> {
    const until = Date.now() + seconds * 1000;
    while (!(await check())) {
        if (Date.now() > until) throw new Error("gave up waiting");
        await Bun.sleep(50);
    }
}

describe("the EventBus", () => {
    test("leaves one job for the Model, keyed by Room and Model, when the transaction commits", async () => {
        const ref = await aRoom();
        await fireDictated(ref);
        const jobs = await jobsFor(ref);
        expect(jobs.map((j) => j.data)).toEqual([ref]);
    });

    test("leaves no job when the transaction rolls back", async () => {
        const ref = await aRoom();
        expect((await fireDictated(ref, "rollback")).isErr()).toBe(true);
        expect(await jobsFor(ref)).toEqual([]);
    });

    test("publishes into a taken slot without an error, and the transaction still commits", async () => {
        const ref = await aRoom();
        await fireDictated(ref);
        const result = await transactions.run(({ models, eventBus }) =>
            models.save(ref, submit(emptyState(), { id: "a", text: "a", modeler: "Ann" }), 1).map(async (saved) => {
                await eventBus.fireStatementRetried(ref);
                await eventBus.fireStatementRemoved(ref);
                return saved;
            }),
        );
        expect(result.isOk()).toBe(true);
        expect((await modelRepository(sql).find(ref)).unwrap().unwrap().version).toBe(2);
        expect(await jobsFor(ref)).toHaveLength(1);
    });

    test("leaves one draw Model job for modelChanged, and none when the transaction rolls back", async () => {
        const ref = await aRoom();
        const other = await aRoom();
        await fireChanged(ref);
        await fireChanged(ref);
        await fireChanged(other, "rollback");
        expect((await drawJobsFor(ref)).map((j) => j.data)).toEqual([ref]);
        expect(await jobsFor(ref)).toEqual([]);
        expect(await drawJobsFor(other)).toEqual([]);
    });
});

describe("a Room that is reopened", () => {
    test("gets one job for each of its Models in both queues, for what waited while it was closed", async () => {
        const ref = await aRoom();
        await transactions.run(({ eventBus }) => Ok.EMPTY.toAsyncResult().map(() => eventBus.fireRoomReopened(ref)));
        expect((await jobsFor(ref)).map((j) => j.data)).toEqual([ref]);
        expect((await drawJobsFor(ref)).map((j) => j.data)).toEqual([ref]);
    });
});

describe("a Room that is erased", () => {
    /** Every job of the Room, waiting, running or done. */
    const allJobsOf = async ({ room }: ModelRef) =>
        (await Promise.all([PROCESS_MODEL, DRAW_MODEL].map((q) => boss.findJobs(q, { data: { room } })))).flat();
    const forget = (ref: ModelRef, outcome: "commit" | "rollback" = "commit") =>
        transactions.run(({ eventBus }) =>
            new AsyncResult(eventBus.forgetRoom(ref.room).then(() => Ok.EMPTY)).andThen(() =>
                outcome === "commit" ? Ok.EMPTY : Err({ kind: "notFound" as const }),
            ),
        );

    test("leaves no job behind, whether it waits, runs or is done, and those of other Rooms stay", async () => {
        const ref = await aRoom();
        const other = await aRoom();
        await fireDictated(ref);
        const [done] = await boss.fetch<ModelRef>(PROCESS_MODEL);
        await boss.complete(PROCESS_MODEL, done!.id);
        await fireDictated(ref);
        const [running] = await boss.fetch<ModelRef>(PROCESS_MODEL);
        await fireDictated(ref);
        await fireChanged(ref);
        await fireChanged(other);
        expect(await allJobsOf(ref)).toHaveLength(4);

        await forget(ref, "rollback");
        expect(await allJobsOf(ref)).toHaveLength(4);
        await forget(ref);

        expect(await allJobsOf(ref)).toEqual([]);
        expect(await allJobsOf(other)).toHaveLength(1);
        // The worker of the running job finishes without an error, and brings nothing back.
        await boss.complete(PROCESS_MODEL, running!.id);
        expect(await allJobsOf(ref)).toEqual([]);
    });
});

describe("at startup", () => {
    test("leaves one draw Model job for a Model that refers to one that changed", async () => {
        const ref = await aRoom();
        await transactions.run(({ eventBus }) => Ok.EMPTY.toAsyncResult().map(() => eventBus.fireOriginalChanged(ref)));
        expect((await drawJobsFor(ref)).map((j) => j.data)).toEqual([ref]);
        expect(await jobsFor(ref)).toEqual([]);
    });

    test("each Model gets one draw Model job, drawn before or not, however many processes start", async () => {
        const undrawn = await aRoom();
        const drawn = await aRoom();
        for (const view of VIEWS) await drawingRepository(sql).save(drawn, view, 1, { svg: null, hash: null });

        await drawModels(boss, await modelsInOpenRooms(sql));
        await drawModels(boss, await modelsInOpenRooms(sql));

        expect((await drawJobsFor(undrawn)).map((j) => j.data)).toEqual([undrawn]);
        expect((await drawJobsFor(drawn)).map((j) => j.data)).toEqual([drawn]);
    });

    test("a drawing of an older version of Dictastorm is drawn again, and one that is still right is not", async () => {
        const outdated = await aRoom();
        const current = await aRoom();
        const modelWith = (label: string) =>
            applyChanges(emptyModel(), [{ op: "add_element", id: "e1", kind: "domain_event", label }]);
        const drawings = drawingRepository(sql);
        const refs = [outdated, current];
        for (const [ref, label] of [
            [outdated, "Pizza Ordered"],
            [current, "Pizza Baked"],
        ] as const) {
            const model = modelWith(label);
            const waiting = submit({ ...emptyState(), model }, { id: "a", text: "a", modeler: "Ann" });
            (await modelRepository(sql).save(ref, waiting, 1)).unwrap();
            const hash = ref === outdated ? "old" : drawingSource(model, "time").hash;
            await drawings.save(ref, "time", 2, { svg: "<svg>old</svg>", hash });
            await drawings.save(ref, "responsibility", 2, { svg: null, hash: null });
        }
        const stored = async () =>
            Promise.all(refs.map(async (ref) => (await modelRepository(sql).find(ref)).unwrap().unwrap()));
        const before = await stored();
        const rendered: string[] = [];
        const renderer = fakeDiagramRenderer();
        const { drawModel } = modelService({
            transactions,
            changeProposer: recordingProposer([]),
            diagramRenderer: {
                render(puml) {
                    rendered.push(puml);
                    return renderer.render(puml);
                },
            },
            newStatementId: () => crypto.randomUUID(),
        });

        await drawModels(boss, refs);
        for (const job of await boss.fetch<ModelRef>(DRAW_MODEL, { batchSize: 2, includeMetadata: true })) {
            await drawModelJob(drawModel, job);
        }

        expect(rendered).toEqual([drawingSource(modelWith("Pizza Ordered"), "time").puml]);
        const [redrawn, kept] = await Promise.all(
            refs.map(async (ref) => (await drawings.find(ref, "time")).unwrap().unwrap()),
        );
        expect(redrawn).toMatchObject({ version: 2, hash: drawingSource(modelWith("Pizza Ordered"), "time").hash });
        expect(redrawn!.svg).not.toBe("<svg>old</svg>");
        expect(kept!.svg).toBe("<svg>old</svg>");
        // The Models keep their version and their Statements.
        expect(await stored()).toEqual(before);
    });

    test("each Model with work gets one job, whether it had one or not, however many processes start", async () => {
        const withoutJob = await aRoom();
        const withJob = await aRoom();
        const idle = await aRoom();
        const waiting = submit(emptyState(), { id: "a", text: "a", modeler: "Ann" });
        (await modelRepository(sql).save(withoutJob, waiting, 1)).unwrap();
        (await modelRepository(sql).save(withJob, waiting, 1)).unwrap();
        await fireDictated(withJob);

        await processModelsWithWork(boss, await modelsWithWork(sql));
        await processModelsWithWork(boss, await modelsWithWork(sql));

        expect(await jobsFor(withoutJob)).toHaveLength(1);
        expect(await jobsFor(withJob)).toHaveLength(1);
        expect(await jobsFor(idle)).toEqual([]);
    });
});

describe("the process Model queue", () => {
    test("never starts the waiting job while another runs for the same Model", async () => {
        const ref = await aRoom();
        const other = await aRoom();
        await fireDictated(ref);
        const [running] = await boss.fetch<ModelRef>(PROCESS_MODEL);
        expect(running?.data).toEqual(ref);

        await fireDictated(ref);
        await fireDictated(other);
        expect((await boss.fetch<ModelRef>(PROCESS_MODEL, { batchSize: 5 })).map((j) => j.data)).toEqual([other]);

        await boss.complete(PROCESS_MODEL, running!.id);
        expect((await boss.fetch<ModelRef>(PROCESS_MODEL)).map((j) => j.data)).toEqual([ref]);
    });
});

/** A ChangeProposer that adds one Domain Event per Statement, a little slowly, and records the calls. */
function recordingProposer(calls: string[]): ChangeProposer {
    return {
        propose(_apiKey, { statement }) {
            calls.push(statement);
            const id = `e${calls.length}`;
            const proposal = {
                summary: `Added ${statement}`,
                language: "en",
                changes: [{ op: "add_element" as const, id, kind: "domain_event" as const, label: statement }],
            };
            return new AsyncResult(Bun.sleep(30).then(() => Ok(proposal)));
        },
        checkApiKey: () => Ok.EMPTY.toAsyncResult(),
    };
}

/** Another Dictastorm process on the same database: its own pool, its own pg-boss, its own workers. */
async function aProcess(calls: string[]) {
    const ownSql = new SQL(url);
    const ownBoss = await startPgBoss(ownSql);
    toStop.push(async () => {
        await ownBoss.stop({ graceful: false });
        await ownSql.close();
    });
    const models = modelService({
        transactions: postgresTransactions(ownSql, pgBossEventBus(ownBoss)),
        changeProposer: recordingProposer(calls),
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => crypto.randomUUID(),
    });
    return { models, boss: ownBoss };
}

const statuses = async (ref: ModelRef) =>
    (await modelRepository(sql).find(ref))
        .unwrap()
        .unwrap()
        .state.statements.map((s) => s.status);

describe("two processes on one database", () => {
    test("process the Statements dictated through either once each, in order", async () => {
        const ref = await aRoom();
        const calls: string[] = [];
        const one = await aProcess(calls);
        const two = await aProcess(calls);
        await workOnModels(one.boss, one.models.processModel, 2);
        await workOnModels(two.boss, two.models.processModel, 2);

        for (const [i, process] of [one, two, one, two, one].entries()) {
            (await process.models.dictate(ref, `Statement ${i + 1}`, "Ann")).unwrap();
        }

        await eventually(async () => (await statuses(ref)).every((s) => s === "done"));
        const texts = ["Statement 1", "Statement 2", "Statement 3", "Statement 4", "Statement 5"];
        expect(calls).toEqual(texts);
        const { model } = (await modelRepository(sql).find(ref)).unwrap().unwrap().state;
        expect(model.elements.map((e) => e.label)).toEqual(texts);
    }, 20_000);

    test("a Statement left processing by a process that died is finished by another, once its job is retried", async () => {
        const ref = await aRoom();
        const calls: string[] = [];
        const dying = await aProcess(calls);
        const surviving = await aProcess(calls);

        (await dying.models.dictate(ref, "a pizza gets ordered", "Ann")).unwrap();
        // The dying process claims the job and the Statement, then stops before Claude answers.
        const [job] = await dying.boss.fetch<ModelRef>(PROCESS_MODEL);
        await sql.begin(async (tx) => {
            const found = (await modelRepository(tx).find(ref)).unwrap().unwrap();
            const claimed = startProcessing(found.state, found.state.statements[0]!.id);
            (await modelRepository(tx).save(ref, claimed, found.version)).unwrap();
        });
        expect(await statuses(ref)).toEqual(["processing"]);

        await workOnModels(surviving.boss, surviving.models.processModel, 1);
        // What pg-boss does once the job's heartbeat stops: the job fails and is retried.
        await surviving.boss.fail(PROCESS_MODEL, job!.id);

        await eventually(async () => (await statuses(ref)).every((s) => s === "done"));
        expect(calls).toEqual(["a pizza gets ordered"]);
    }, 20_000);
});

describe("the draw Model queue", () => {
    test("is retried 3 times with backoff", async () => {
        expect(await boss.getQueue(DRAW_MODEL)).toMatchObject({ policy: "stately", retryLimit: 3, retryBackoff: true });
    });

    test("draws the Model once a Statement is processed", async () => {
        const ref = await aRoom();
        const process = await aProcess([]);
        await workOnModels(process.boss, process.models.processModel, 1);
        await workOnDrawings(process.boss, process.models.drawModel, 1);

        (await process.models.dictate(ref, "a pizza gets ordered", "Ann")).unwrap();

        const drawing = async () => (await drawingRepository(sql).find(ref, "time")).unwrap();
        await eventually(async () => (await drawing()).isSome());
        const version = (await modelRepository(sql).find(ref)).unwrap().unwrap().version;
        expect((await drawing()).unwrap()).toMatchObject({ version, error: null });
        expect((await drawing()).unwrap().svg).toStartWith("<svg>");
    }, 20_000);
});

describe("a draw Model job", () => {
    /** PlantUML fails, so drawModel fails, except on the last attempt, which stores the failure. */
    const failsUntilTheLastAttempt = (_ref: ModelRef, { lastAttempt }: { lastAttempt: boolean }) =>
        (lastAttempt
            ? Ok.EMPTY
            : Err({ kind: "renderFailed" as const, message: "PlantUML server: timeout" })
        ).toAsyncResult();

    test("throws while PlantUML fails before the last attempt, so that pg-boss retries it", async () => {
        const ref = await aRoom();
        const job = { data: ref, retryCount: 1, retryLimit: 3 };
        const failed = drawModelJob(failsUntilTheLastAttempt, job);
        await expect(failed).rejects.toThrow("Drawing a Model failed: PlantUML server: timeout");
    });

    test("tells the last attempt so, which stores the failure instead", async () => {
        const ref = await aRoom();
        const job = { data: ref, retryCount: 3, retryLimit: 3 };
        expect(await drawModelJob(failsUntilTheLastAttempt, job)).toBeUndefined();
    });

    test("of a Model that is gone ends quietly, without its Room's ID in the log", async () => {
        const warned = spyOn(console, "warn").mockImplementation(() => {});
        const job = { data: { room: "gone", model: 1 }, retryCount: 0, retryLimit: 3 };
        const gone = () => Err({ kind: "notFound" as const }).toAsyncResult();
        expect(await drawModelJob(gone, job)).toBeUndefined();
        expect(warned.mock.calls).toEqual([["Drawing a Model stopped: it is gone"]]);
        warned.mockRestore();
    });
});

describe("a process Model job", () => {
    test("whose Model kept changing ends with a warning, without its Room's ID", async () => {
        const warned = spyOn(console, "warn").mockImplementation(() => {});
        const changing = () => Err({ kind: "versionConflict" as const }).toAsyncResult();
        expect(await processModelJob(changing, { room: "changing", model: 1 })).toBeUndefined();
        expect(warned.mock.calls).toEqual([["Processing a Model stopped: it kept changing at the same moment"]]);
        warned.mockRestore();
    });
});

describe("a job of a closed Room", () => {
    test("ends quietly, without the Room's ID in the log", async () => {
        const warned = spyOn(console, "warn").mockImplementation(() => {});
        const closed = () => Err({ kind: "roomClosed" as const, closedAt: new Date() }).toAsyncResult();
        const job = { data: { room: "closed", model: 1 }, retryCount: 0, retryLimit: 3 };
        expect(await drawModelJob(closed, job)).toBeUndefined();
        expect(await processModelJob(closed, job.data)).toBeUndefined();
        expect(warned.mock.calls).toEqual([
            ["Drawing a Model stopped: the Admin closed its Room"],
            ["Processing a Model stopped: the Admin closed its Room"],
        ]);
        warned.mockRestore();
    });
});

describe("the daily erasing of closed Rooms", () => {
    test("is scheduled once a day, gets the time it runs at, and records the number of each erased Room", async () => {
        const logged = spyOn(console, "log").mockImplementation(() => {});
        const asked: Date[] = [];
        await eraseClosedRoomsDaily(boss, (now) => {
            asked.push(now);
            return Ok([4, 7]).toAsyncResult();
        });
        expect((await boss.getSchedule(ERASE_CLOSED_ROOMS))?.cron).toBe("0 3 * * *");

        const before = Date.now();
        await boss.send(ERASE_CLOSED_ROOMS);
        await eventually(async () => logged.mock.calls.length >= 2);
        expect(asked[0]!.getTime()).toBeGreaterThanOrEqual(before);
        expect(logged.mock.calls).toEqual([
            ["Erased Room 4, closed for 30 days"],
            ["Erased Room 7, closed for 30 days"],
        ]);
        logged.mockRestore();
    }, 20_000);
});

describe("the daily cleanup of API Keys", () => {
    test("is scheduled once a day, and its job deletes the API Keys unused for 30 days at the time it runs", async () => {
        const asked: Date[] = [];
        const deleteUnusedApiKeys = (now: Date) => {
            asked.push(now);
            return Ok(["some-room"]).toAsyncResult();
        };
        await deleteUnusedApiKeysDaily(boss, deleteUnusedApiKeys);
        expect((await boss.getSchedule(DELETE_UNUSED_API_KEYS))?.cron).toBe("0 3 * * *");

        const before = Date.now();
        await boss.send(DELETE_UNUSED_API_KEYS);
        await eventually(async () => asked.length > 0);
        expect(asked[0]!.getTime()).toBeGreaterThanOrEqual(before);
    }, 20_000);
});
