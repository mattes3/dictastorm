import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import type { PgBoss } from "pg-boss";
import { AsyncResult, Err, Ok } from "ts-results-es";
import { fakeDiagramRenderer } from "../../application/fakes";
import { modelService } from "../../application/model-service";
import type { ChangeProposer, Transactions } from "../../application/ports";
import type { ModelRef } from "../../domain/repositories";
import { newRoom } from "../../domain/room";
import { emptyState, startProcessing, submit } from "../../domain/state";
import { modelRepository, modelsWithWork, roomRepository } from "../postgres/repositories";
import { testDatabase } from "../postgres/test-database";
import { postgresTransactions } from "../postgres/transactions";
import {
    PROCESS_MODEL,
    pgBossEventBus,
    processModelsWithWork,
    singletonKey,
    startPgBoss,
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
beforeEach(() => boss.deleteAllJobs(PROCESS_MODEL));
afterEach(async () => {
    for (const stop of toStop.splice(0)) await stop();
});
afterAll(async () => {
    await boss.stop({ graceful: false });
    await drop();
});

let rooms = 0;
/** A new Room with its empty Model 1, under a fresh ID. */
async function aRoom(): Promise<ModelRef> {
    const id = `room${String(++rooms).padStart(18, "0")}`;
    const { room, walls } = newRoom(id, "Pizza Shop");
    await roomRepository(sql).create(room, walls);
    await modelRepository(sql).create({ room: id, model: 1 }, 1, emptyState());
    return { room: id, model: 1 };
}

/** The Model's "process Model" jobs that wait or run. */
const jobsFor = (ref: ModelRef) => boss.findJobs<ModelRef>(PROCESS_MODEL, { key: singletonKey(ref), queued: true });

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
});

describe("at startup", () => {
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
        hostApiKey: "sk-test",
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
