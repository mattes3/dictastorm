import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { SQL } from "bun";
import { AsyncResult, Err, None, Ok, Some } from "ts-results-es";
import { modelService } from "../../application/model-service";
import type { EventBus } from "../../application/ports";
import { applyChanges } from "../../domain/model";
import type { ModelRef } from "../../domain/repositories";
import { newRoom } from "../../domain/room";
import { complete, emptyState, type State, startProcessing, submit } from "../../domain/state";
import { migrate } from "./migrate";
import { modelRepository, modelsWithWork, roomRepository } from "./repositories";
import { testDatabase } from "./test-database";
import { postgresTransactions } from "./transactions";

let sql: SQL;
let drop: () => Promise<void>;
beforeAll(async () => ({ sql, drop } = await testDatabase()));
afterAll(() => drop());

let rooms = 0;
/** A new Room with its empty Model 1, under a fresh ID. */
async function aRoom(): Promise<ModelRef> {
    const id = `room${String(++rooms).padStart(18, "0")}`;
    const { room, walls } = newRoom(id, "Pizza Shop");
    await roomRepository(sql).create(room, walls);
    await modelRepository(sql).create({ room: id, model: 1 }, 1, emptyState());
    return { room: id, model: 1 };
}

/** The Model as it is stored now; a test fails if it is not found. */
const stored = async (ref: ModelRef) => (await modelRepository(sql).find(ref)).unwrap().unwrap();

const dictated = (state: State, id: string, text: string) => submit(state, { id, text, modeler: "Ann" });

describe("the migrations", () => {
    test("run again, change nothing", async () => {
        await migrate(sql);
        const [row] = await sql`SELECT count(*)::int AS n FROM schema_migrations`;
        expect(row.n).toBe(1);
    });
});

describe("a Model", () => {
    test("comes back with its Statements in order, their Modelers and Undo snapshots", async () => {
        const ref = await aRoom();
        const models = modelRepository(sql);
        let state = dictated(dictated(emptyState(), "a", "a pizza gets ordered"), "b", "it gets baked");
        state = startProcessing(state, "a");
        const model = applyChanges(state.model, [
            { op: "add_element", id: "ordered", kind: "domain_event", label: "Pizza Ordered" },
        ]);
        state = complete(state, "a", model, "Added Pizza Ordered");

        const saved = (await models.save(ref, state, 1)).unwrap();

        expect(saved.version).toBe(2);
        expect(await stored(ref)).toEqual({ ...ref, wall: 1, version: 2, state });
    });

    test("saved from a version another write has passed is a conflict, and stays as that write left it", async () => {
        const ref = await aRoom();
        const models = modelRepository(sql);
        const first = dictated(emptyState(), "a", "first");
        await models.save(ref, first, 1);
        expect((await models.save(ref, dictated(emptyState(), "b", "second"), 1)).unwrapErr()).toEqual({
            kind: "versionConflict",
        });
        expect((await stored(ref)).state).toEqual(first);
    });

    test("loses the Statements a change took out", async () => {
        const ref = await aRoom();
        const models = modelRepository(sql);
        const two = dictated(dictated(emptyState(), "a", "first"), "b", "second");
        await models.save(ref, two, 1);
        const one = { ...two, statements: two.statements.slice(1) };
        await models.save(ref, one, 2);
        expect((await stored(ref)).state).toEqual(one);
    });

    test("that does not exist is not found", async () => {
        const ref = await aRoom();
        expect((await modelRepository(sql).find({ ...ref, model: 2 })).unwrap()).toBe(None);
    });
});

describe("a Room", () => {
    test("comes back with its Wall", async () => {
        const ref = await aRoom();
        const repo = roomRepository(sql);
        expect((await repo.find(ref.room)).unwrap()).toEqual(
            Some({ id: ref.room, name: "Pizza Shop", nextWall: 2, nextModel: 2 }),
        );
        expect((await repo.findWall(ref.room, 1)).unwrap()).toEqual(Some({ number: 1, name: "default", position: 1 }));
        expect((await repo.findWall(ref.room, 2)).unwrap()).toBe(None);
        expect((await repo.find("nothing")).unwrap()).toBe(None);
    });

    test("hands out each Model number once, and new Models hang last on the Wall", async () => {
        const ref = await aRoom();
        const repo = roomRepository(sql);
        expect(await repo.takeModelNumber(ref.room)).toBe(2);
        expect(await repo.takeModelNumber(ref.room)).toBe(3);
        await modelRepository(sql).create({ room: ref.room, model: 3 }, 1, emptyState());
        const positions = await sql`SELECT number, position FROM models WHERE room = ${ref.room} ORDER BY number`;
        expect([...positions]).toEqual([
            { number: 1, position: 1 },
            { number: 3, position: 2 },
        ]);
    });
});

describe("a transaction", () => {
    /** Records what the EventBus fired and when the transaction committed. */
    function recordingBus() {
        const log: string[] = [];
        const eventBusFor = () => ({
            eventBus: {
                fireStatementDictated: async (ref: ModelRef) => void log.push(`dictated ${ref.model}`),
            } as unknown as EventBus,
            afterCommit: () => log.push("committed"),
        });
        return { log, transactions: postgresTransactions(sql, eventBusFor) };
    }

    test("that returns Ok commits, and then lets the EventBus publish", async () => {
        const ref = await aRoom();
        const { log, transactions } = recordingBus();
        await transactions.run(({ models, eventBus }) =>
            models.save(ref, dictated(emptyState(), "a", "first"), 1).map(() => eventBus.fireStatementDictated(ref)),
        );
        expect(log).toEqual(["dictated 1", "committed"]);
        expect((await stored(ref)).version).toBe(2);
    });

    test("that returns Err rolls back and gives the Err back", async () => {
        const ref = await aRoom();
        const { log, transactions } = recordingBus();
        const result = await transactions.run(({ models }) =>
            models
                .save(ref, dictated(emptyState(), "a", "first"), 1)
                .andThen(() => Err({ kind: "versionConflict" as const })),
        );
        expect(result.unwrapErr()).toEqual({ kind: "versionConflict" });
        expect(log).toEqual([]);
        expect(await stored(ref)).toMatchObject({ version: 1, state: emptyState() });
    });

    test("that throws rolls back and throws", async () => {
        const ref = await aRoom();
        const { transactions } = recordingBus();
        const failing = transactions.run(({ models }) =>
            models.save(ref, dictated(emptyState(), "a", "first"), 1).map(() => {
                throw new Error("the database went away");
            }),
        ).promise;
        expect(failing).rejects.toThrow("the database went away");
        await failing.catch(() => {});
        expect((await stored(ref)).version).toBe(1);
    });
});

describe("two Statements dictated into one Model at the same moment", () => {
    test("are both kept: the write that comes second reads again and saves again", async () => {
        const ref = await aRoom();
        const quiet = async () => {};
        const eventBus: EventBus = {
            fireStatementDictated: quiet,
            fireStatementRetried: quiet,
            fireStatementRemoved: quiet,
            fireModelChanged: quiet,
        };
        let ids = 0;
        const models = modelService({
            transactions: postgresTransactions(sql, () => ({ eventBus, afterCommit: () => {} })),
            changeProposer: { propose: () => new AsyncResult(Promise.reject(new Error("not asked"))) },
            diagramRenderer: { render: () => new AsyncResult(Promise.reject(new Error("not asked"))) },
            newStatementId: () => `s${++ids}`,
            hostApiKey: null,
        });

        const results = await Promise.all([models.dictate(ref, "a", "Ann"), models.dictate(ref, "b", "Bea")]);

        expect(results.every((r) => r.isOk())).toBe(true);
        const saved = await stored(ref);
        expect(saved.state.statements.map((s) => s.text).sort()).toEqual(["a", "b"]);
        expect(saved.version).toBe(3);
    });
});

describe("the Models with work", () => {
    test("are those with a Statement waiting or being processed", async () => {
        const waiting = await aRoom();
        const idle = await aRoom();
        const models = modelRepository(sql);
        await models.save(waiting, dictated(emptyState(), "a", "first"), 1);
        await models.save(idle, emptyState(), 1);
        const found = await modelsWithWork(sql);
        expect(found).toContainEqual(waiting);
        expect(found).not.toContainEqual(idle);
    });
});
