import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { AsyncResult, Err, None, Ok, Some } from "ts-results-es";
import { adminService } from "../../application/admin-service";
import { modelService } from "../../application/model-service";
import type { EventBus } from "../../application/ports";
import { roomService } from "../../application/room-service";
import { DEFAULT_CONTEXT } from "../../domain/bounded-contexts";
import { applyChanges, type Change, emptyModel } from "../../domain/model";
import type { ModelRef } from "../../domain/repositories";
import { newRoom } from "../../domain/room";
import { complete, emptyState, fail, recordTimes, type State, startProcessing, submit } from "../../domain/state";
import { AUDIT, ITEM, NUMBERS, ORDERS, threeModels } from "../../domain/stock-item-models";
import { type Diagram, diagramsOf, drawingSource, insideDiagram, VIEWS } from "../../domain/views";
import { migrate } from "./migrate";
import {
    apiKeyRepository,
    drawingRepository,
    modelRepository,
    modelsInOpenRooms,
    modelsWithWork,
    roomOverviewRepository,
    roomRepository,
} from "./repositories";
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
    const { room, walls, boundedContexts } = newRoom(id, "Pizza Shop");
    await roomRepository(sql).create(room, walls, boundedContexts);
    const model = await roomRepository(sql).takeModelNumber(id);
    await modelRepository(sql).create({ room: id, model }, { wall: 1, boundedContext: 1 }, emptyState());
    return { room: id, model };
}

/** The Model as it is stored now; a test fails if it is not found. */
const stored = async (ref: ModelRef) => (await modelRepository(sql).find(ref)).unwrap().unwrap();

const dictated = (state: State, id: string, text: string) => submit(state, { id, text, modeler: "Ann" });

describe("the migrations", () => {
    test("run again, change nothing", async () => {
        await migrate(sql);
        const [row] = await sql`SELECT count(*)::int AS n FROM schema_migrations`;
        expect(row.n).toBe(18);
    });

    test("give a Statement that failed before failures had kinds its kind, and the no-API-Key message its new words", async () => {
        const old = await testDatabase({ upTo: 4 });
        try {
            const { sql } = old;
            await sql`INSERT INTO rooms (id, name, next_wall, next_model) VALUES ('r', 'Pizza Shop', 2, 2)`;
            await sql`INSERT INTO walls (room, number, name, position) VALUES ('r', 1, 'default', 1)`;
            await sql`INSERT INTO models (room, number, wall, position, model, version)
                      VALUES ('r', 1, 1, 1, ${emptyModel()}, 1)`;
            const failed = [
                ["main", "Dictastorm has no API Key to ask Claude with."],
                ["rooms", "This Room has no API Key. Paste one, and this Model goes on by itself."],
                ["own", "Claude's answer was cut off"],
            ];
            for (const [i, [id, error]] of failed.entries()) {
                await sql`INSERT INTO statements (room, model, id, position, text, modeler, status, error)
                          VALUES ('r', 1, ${id}, ${i}, 'x', 'Ann', 'failed', ${error})`;
            }
            await sql`INSERT INTO statements (room, model, id, position, text, modeler, status)
                      VALUES ('r', 1, 'waiting', 3, 'x', 'Ann', 'pending')`;

            await migrate(sql);

            // Statements from before they remembered the open diagram count as dictated in a View.
            expect(await sql`SELECT DISTINCT inside FROM statements`).toEqual([{ inside: null }]);
            expect(await sql`SELECT id, failure, error FROM statements ORDER BY position`).toEqual([
                {
                    id: "main",
                    failure: "noApiKey",
                    error: "This Room has no API Key. Paste one, and this Model goes on by itself.",
                },
                {
                    id: "rooms",
                    failure: "noApiKey",
                    error: "This Room has no API Key. Paste one, and this Model goes on by itself.",
                },
                { id: "own", failure: "statement", error: "Claude's answer was cut off" },
                { id: "waiting", failure: null, error: null },
            ]);
        } finally {
            await old.drop();
        }
    });
});

describe("the migration for the admin pages", () => {
    test("gives each Room that is already there a number, and its Statements no recorded time", async () => {
        const old = await testDatabase({ upTo: 7 });
        try {
            const { sql } = old;
            for (const room of ["r1", "r2"]) {
                await sql`INSERT INTO rooms (id, name, next_wall, next_model) VALUES (${room}, ${room}, 2, 2)`;
                await sql`INSERT INTO walls (room, number, name, position) VALUES (${room}, 1, 'default', 1)`;
                await sql`INSERT INTO models (room, number, wall, position, model, version)
                          VALUES (${room}, 1, 1, 1, ${emptyModel()}, 1)`;
            }
            await sql`INSERT INTO statements (room, model, id, position, text, modeler, status)
                      VALUES ('r1', 1, 'a', 0, 'x', 'Ann', 'done')`;

            await migrate(sql);

            const { room, walls, boundedContexts } = newRoom("r3", "r3");
            await roomRepository(sql).create(room, walls, boundedContexts);
            const rooms = (await roomOverviewRepository(sql).rooms()).unwrap();
            expect(rooms.map((r) => r.number).sort()).toEqual([1, 2, 3]);
            expect(rooms.find((r) => r.name === "r1")).toMatchObject({ statementCount: 1, lastActivity: null });
        } finally {
            await old.drop();
        }
    });
});

describe("the migration for Bounded Contexts", () => {
    test("gives every Room a Default context with all its Models, on each Wall and taken off", async () => {
        const old = await testDatabase({ upTo: 9 });
        try {
            const { sql } = old;
            await sql`INSERT INTO rooms (id, name, next_wall, next_model) VALUES ('r1', 'Pizza Shop', 3, 4), ('r2', 'New', 2, 1)`;
            await sql`INSERT INTO walls (room, number, name, position)
                      VALUES ('r1', 1, 'default', 1), ('r1', 2, 'Ideas', 2), ('r2', 1, 'default', 1)`;
            await sql`INSERT INTO models (room, number, wall, position, taken_off_at, model, version)
                      VALUES ('r1', 1, 1, 1, NULL, ${emptyModel()}, 5),
                             ('r1', 2, 2, 1, NULL, ${emptyModel()}, 1),
                             ('r1', 3, 1, 2, now(), ${emptyModel()}, 1)`;

            await migrate(sql);

            const rooms = roomRepository(sql);
            expect((await rooms.boundedContexts("r1")).unwrap()).toEqual([{ ...DEFAULT_CONTEXT, modelCount: 3 }]);
            expect((await rooms.boundedContexts("r2")).unwrap()).toEqual([{ ...DEFAULT_CONTEXT, modelCount: 0 }]);
            const models = (await modelRepository(sql).inRoom("r1")).unwrap();
            expect(models.map((m) => [m.number, m.boundedContext, m.takenOff])).toEqual([
                [1, DEFAULT_CONTEXT, false],
                [2, DEFAULT_CONTEXT, false],
                [3, DEFAULT_CONTEXT, true],
            ]);
            expect((await modelRepository(sql).find({ room: "r1", model: 1 })).unwrap().unwrap().version).toBe(5);
            expect(await rooms.takeBoundedContextNumber("r1")).toBe(2);
            expect(await rooms.takeModuleNumber("r1")).toBe(1);
        } finally {
            await old.drop();
        }
    });
});

describe("the Bounded Contexts of a Room", () => {
    const service = () =>
        roomService({
            transactions: postgresTransactions(sql, () => ({}) as EventBus),
            newRoomId: () => "",
            changeProposer: { checkApiKey: () => new AsyncResult(Promise.reject(new Error("not asked"))) },
        });

    test("are kept with their names and numbers of Models, taken off or not", async () => {
        const ref = await aRoom();
        const other = await aRoom();
        const rooms = service();
        const warehouse = (await rooms.addBoundedContext(ref.room, "Lager")).unwrap();
        (await rooms.addBoundedContext(ref.room, "Ordering")).unwrap();
        (await rooms.renameBoundedContext(warehouse, "Warehouse")).unwrap();
        (await rooms.chooseBoundedContext(ref, warehouse.boundedContext)).unwrap();
        (await rooms.takeOff(ref)).unwrap();
        (await rooms.removeBoundedContext({ room: ref.room, boundedContext: 1 })).unwrap();

        expect((await rooms.boundedContexts(ref.room)).unwrap()).toEqual([
            { number: 2, name: "Warehouse", modelCount: 1 },
            { number: 3, name: "Ordering", modelCount: 0 },
        ]);
        expect((await rooms.boundedContexts(other.room)).unwrap()).toEqual([{ ...DEFAULT_CONTEXT, modelCount: 1 }]);
        expect(await stored(ref)).toMatchObject({ boundedContext: 2, version: 1 });
    });

    test("are kept with their Modules, which a Model brings along", async () => {
        const ref = await aRoom();
        const rooms = service();
        const first = { room: ref.room, boundedContext: 1 };
        const names = ["Outbound", "Inbound", "Lager"];
        for (const name of names) (await rooms.addModule(first, name)).unwrap();
        (await rooms.removeModule({ ...first, module: 2 })).unwrap();
        (await rooms.renameModule({ ...first, module: 3 }, "Storage")).unwrap();
        const warehouse = (await rooms.addBoundedContext(ref.room, "Warehouse")).unwrap();
        (await rooms.addModule(warehouse, "Storage")).unwrap();

        const modules = [
            { number: 1, name: "Outbound" },
            { number: 3, name: "Storage" },
        ];
        expect((await rooms.boundedContexts(ref.room)).unwrap()).toEqual([
            { ...DEFAULT_CONTEXT, modelCount: 1, modules },
            { number: 2, name: "Warehouse", modelCount: 0, modules: [{ number: 4, name: "Storage" }] },
        ]);
        const inRoom = (await modelRepository(sql).inRoom(ref.room)).unwrap();
        expect(inRoom[0]!.boundedContext).toEqual({ ...DEFAULT_CONTEXT, modules });

        (await rooms.chooseBoundedContext(ref, 2)).unwrap();
        (await rooms.removeBoundedContext(first)).unwrap();
        expect(await sql`SELECT number FROM modules WHERE room = ${ref.room}`).toHaveLength(1);
        await roomRepository(sql).erase(ref.room);
        expect(await sql`SELECT number FROM modules WHERE room = ${ref.room}`).toHaveLength(0);
    });

    test("with a Module of the same name added twice at the same moment have it once", async () => {
        const ref = { room: (await aRoom()).room, boundedContext: 1 };
        const added = await Promise.all([service().addModule(ref, "Storage"), service().addModule(ref, "STORAGE")]);
        expect(added.filter((a) => a.isOk())).toHaveLength(1);
    });

    test("added, chosen and removed at the same moment take turns", async () => {
        const ref = await aRoom();
        const rooms = service();
        const added = await Promise.all([
            rooms.addBoundedContext(ref.room, "Warehouse"),
            rooms.addBoundedContext(ref.room, "WAREHOUSE"),
        ]);
        expect(added.filter((a) => a.isOk())).toHaveLength(1);
        expect(added.find((a) => a.isErr())?.unwrapErr()).toMatchObject({ reason: "taken" });
        const { boundedContext } = added.find((a) => a.isOk())!.unwrap();

        const [chosen, removed] = await Promise.all([
            rooms.chooseBoundedContext(ref, boundedContext),
            rooms.removeBoundedContext({ room: ref.room, boundedContext }),
        ]);
        expect([chosen.isOk(), removed.isOk()].filter(Boolean)).toHaveLength(1);
        expect((await stored(ref)).boundedContext).toBe(chosen.isOk() ? boundedContext : 1);
    });

    test("are the only ones its Models can have: Postgres refuses one of another Room", async () => {
        const ref = await aRoom();
        const other = await aRoom();
        const elsewhere = (await service().addBoundedContext(other.room, "Tickets")).unwrap();
        expect((await service().chooseBoundedContext(ref, elsewhere.boundedContext)).unwrapErr()).toEqual({
            kind: "noBoundedContext",
        });
        const written = modelRepository(sql).setBoundedContext(ref, elsewhere.boundedContext);
        expect(await written.catch((e: Error) => e.message)).toContain("foreign key");
        expect((await stored(ref)).boundedContext).toBe(1);
    });
});

describe("a Room as the Admin sees it", () => {
    test("has its numbers, its last activity and its Models, but not its ID", async () => {
        const own = await testDatabase();
        try {
            const rooms = roomRepository(own.sql);
            const models = modelRepository(own.sql);
            const overviews = roomOverviewRepository(own.sql);
            const id = "x".repeat(22);
            const { room, walls, boundedContexts } = newRoom(id, "Pizza Shop");
            await rooms.create(room, walls, boundedContexts);
            const empty = emptyState();
            const titled = { ...empty, model: { ...empty.model, title: "Order a Pizza" } };
            await models.create({ room: id, model: 1 }, { wall: 1, boundedContext: 1 }, titled);
            await models.create({ room: id, model: 2 }, { wall: 1, boundedContext: 1 }, empty);
            await models.saveHanging({ room: id, model: 2 }, { wall: 1, position: 2, takenOffAt: new Date() });
            const [first, second] = [new Date(Date.UTC(2026, 11, 8, 10)), new Date(Date.UTC(2026, 11, 9, 11))];
            const one = recordTimes(empty, dictated(empty, "a", "a pizza gets ordered"), first);
            const two = recordTimes(one, dictated(one, "b", "it gets baked"), second);
            (await models.save({ room: id, model: 2 }, two, 1)).unwrap();

            const [overview, ...others] = (await overviews.rooms()).unwrap();
            expect(others).toEqual([]);
            expect(overview).toEqual({
                number: 1,
                name: "Pizza Shop",
                createdAt: expect.any(Date),
                closedAt: null,
                restricted: false,
                lastActivity: second,
                wallCount: 1,
                modelCount: 2,
                statementCount: 2,
                hasApiKey: false,
            });
            expect((await rooms.idOf(1)).unwrap()).toEqual(Some(id));
            expect((await rooms.idOf(2)).unwrap()).toBe(None);
            await apiKeyRepository(own.sql).set(id, { key: "sk-ant-x", hint: "sk-a…" }, second);
            expect((await overviews.room(1)).unwrap().unwrap().hasApiKey).toBe(true);
            await apiKeyRepository(own.sql).remove(id);
            expect((await overviews.room(1)).unwrap()).toEqual(Some(overview!));
            expect((await overviews.room(2)).unwrap()).toBe(None);
            expect((await overviews.models(1)).unwrap()).toEqual([
                { number: 1, title: "Order a Pizza", takenOff: false },
                { number: 2, title: null, takenOff: true },
            ]);

            const failed = fail(startProcessing(two, "a"), "a", { kind: "claudeBusy" });
            (await models.save({ room: id, model: 2 }, recordTimes(two, failed, second), 2)).unwrap();
            // From before the time was recorded: one is done, one was interrupted.
            const done = complete(dictated(titled, "c", "a pizza gets sliced"), "c", titled.model, "no change");
            const interrupted = startProcessing(dictated(done, "d", "it gets eaten"), "d");
            (await models.save({ room: id, model: 1 }, interrupted, 1)).unwrap();
            const unfinished = (await overviews.unfinishedStatements()).unwrap();
            const inPizzaShop = { room: 1, model: 2, title: null, since: second };
            expect(unfinished.toSorted((x, y) => x.status.localeCompare(y.status))).toEqual([
                { ...inPizzaShop, status: "failed", failure: "claudeBusy" },
                { ...inPizzaShop, status: "pending", failure: null },
                { room: 1, model: 1, title: "Order a Pizza", status: "processing", failure: null, since: null },
            ]);
        } finally {
            await own.drop();
        }
    });
});

describe("a Model", () => {
    test("comes back with since when each Statement has its status", async () => {
        const ref = await aRoom();
        const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 10, minute));
        const empty = emptyState();
        const waiting = recordTimes(empty, dictated(dictated(empty, "a", "first"), "b", "second"), at(1));
        (await modelRepository(sql).save(ref, waiting, 1)).unwrap();
        const processing = startProcessing(waiting, "a");
        const failed = recordTimes(waiting, fail(processing, "a", { kind: "claudeBusy" }), at(2));
        (await modelRepository(sql).save(ref, failed, 2)).unwrap();
        expect((await stored(ref)).state.statements.map((s) => s.since)).toEqual([at(2), at(1)]);
    });

    test("comes back with the place each Statement was dictated in", async () => {
        const ref = await aRoom();
        const model = applyChanges(emptyModel(), [
            { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
        ]);
        const inside = { id: "a", text: "it has a delivery address", modeler: "Ann", inside: "cart" };
        const state = dictated(submit({ ...emptyState(), model }, inside), "b", "a pizza gets ordered");
        (await modelRepository(sql).save(ref, state, 1)).unwrap();
        // Written once more, as every later change does.
        (await modelRepository(sql).save(ref, startProcessing(state, "a"), 2)).unwrap();
        expect((await stored(ref)).state.statements.map((s) => s.inside)).toEqual(["cart", null]);
    });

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
        expect(await stored(ref)).toEqual({ ...ref, wall: 1, boundedContext: 1, version: 2, state });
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
            Some({
                id: ref.room,
                name: "Pizza Shop",
                nextWall: 2,
                nextModel: 2,
                nextBoundedContext: 2,
                nextModule: 1,
                apiKey: { hint: null, deletedAt: null, refused: false },
                closedAt: null,
                restricted: false,
            }),
        );
        expect((await repo.findWall({ room: ref.room, wall: 1 })).unwrap()).toEqual(
            Some({ number: 1, name: "default", position: 1, order: "alphabetic" as const }),
        );
        expect((await repo.findWall({ room: ref.room, wall: 2 })).unwrap()).toBe(None);
        expect((await repo.find("nothing")).unwrap()).toBe(None);
    });

    test("hands out each Wall number once, and lists its Walls in order, each with its Models but the taken-off ones", async () => {
        const ref = await aRoom();
        const repo = roomRepository(sql);
        expect(await repo.takeWallNumber(ref.room)).toBe(2);
        expect(await repo.takeWallNumber(ref.room)).toBe(3);
        await repo.createWall({ room: ref.room, wall: 3 }, { name: "Ideas", position: 2, order: "newestFirst" });
        const takenOff = await repo.takeModelNumber(ref.room);
        await modelRepository(sql).create(
            { room: ref.room, model: takenOff },
            { wall: 1, boundedContext: 1 },
            emptyState(),
        );
        await sql`UPDATE models SET taken_off_at = now() WHERE room = ${ref.room} AND number = ${takenOff}`;

        expect((await repo.walls(ref.room)).unwrap()).toEqual([
            { number: 1, name: "default", position: 1, order: "alphabetic", modelCount: 1 },
            { number: 3, name: "Ideas", position: 2, order: "newestFirst", modelCount: 0 },
        ]);
        expect((await repo.find(ref.room)).unwrap().unwrap().nextWall).toBe(4);
    });

    test("keeps a Wall's order", async () => {
        const ref = await aRoom();
        const repo = roomRepository(sql);
        await repo.setWallOrder({ room: ref.room, wall: 1 }, "oldestFirst");
        expect((await repo.findWall({ room: ref.room, wall: 1 })).unwrap().unwrap().order).toBe("oldestFirst");
    });

    test("never has two Walls whose names differ only in case: the second name is taken", async () => {
        const ref = await aRoom();
        const repo = roomRepository(sql);
        (
            await repo.createWall({ room: ref.room, wall: 2 }, { name: "Ideas", position: 2, order: "alphabetic" })
        ).unwrap();
        expect(
            (
                await repo.createWall({ room: ref.room, wall: 3 }, { name: "IDEAS", position: 3, order: "alphabetic" })
            ).unwrapErr(),
        ).toEqual({ kind: "invalidWallName", reason: "taken" });
    });

    test("added with the same name by two Modelers at the same moment is added once; the other name is taken", async () => {
        const ref = await aRoom();
        const rooms = roomService({
            transactions: postgresTransactions(sql, () => ({}) as EventBus),
            newRoomId: () => "",
            changeProposer: { checkApiKey: () => new AsyncResult(Promise.reject(new Error("not asked"))) },
        });

        const added = await Promise.all([rooms.addWall(ref.room, "Ideas"), rooms.addWall(ref.room, "ideas")]);

        expect(added.filter((a) => a.isOk())).toHaveLength(1);
        expect(added.find((a) => a.isErr())?.unwrapErr()).toEqual({ kind: "invalidWallName", reason: "taken" });
        expect((await roomRepository(sql).walls(ref.room)).unwrap().map((w) => w.name.toLowerCase())).toEqual([
            "default",
            "ideas",
        ]);
    });

    test("keeps a new name", async () => {
        const ref = await aRoom();
        const repo = roomRepository(sql);
        await repo.rename(ref.room, "Pizza Place");
        expect((await repo.find(ref.room)).unwrap().unwrap().name).toBe("Pizza Place");
    });

    test("keeps a Wall's new name; the Wall may change only the case of its own, but not take another's", async () => {
        const ref = await aRoom();
        const repo = roomRepository(sql);
        const wall1 = { room: ref.room, wall: 1 };
        (
            await repo.createWall({ room: ref.room, wall: 2 }, { name: "Ideas", position: 2, order: "alphabetic" })
        ).unwrap();
        (await repo.renameWall(wall1, "Default")).unwrap();
        expect((await repo.findWall(wall1)).unwrap().unwrap().name).toBe("Default");
        expect((await repo.renameWall(wall1, "IDEAS")).unwrapErr()).toEqual({
            kind: "invalidWallName",
            reason: "taken",
        });
        expect((await repo.findWall(wall1)).unwrap().unwrap().name).toBe("Default");
    });

    test("renamed to the same name by two Modelers at the same moment gets it once; the other name is taken", async () => {
        const ref = await aRoom();
        const rooms = roomService({
            transactions: postgresTransactions(sql, () => ({}) as EventBus),
            newRoomId: () => "",
            changeProposer: { checkApiKey: () => new AsyncResult(Promise.reject(new Error("not asked"))) },
        });
        (await rooms.addWall(ref.room, "Ideas")).unwrap();

        const renamed = await Promise.all([
            rooms.renameWall({ room: ref.room, wall: 1 }, "Payments"),
            rooms.renameWall({ room: ref.room, wall: 2 }, "payments"),
        ]);

        expect(renamed.filter((r) => r.isOk())).toHaveLength(1);
        expect(renamed.find((r) => r.isErr())?.unwrapErr()).toEqual({ kind: "invalidWallName", reason: "taken" });
    });

    test("hands out each Model number once, and new Models hang last on the Wall", async () => {
        const ref = await aRoom();
        const repo = roomRepository(sql);
        expect(await repo.takeModelNumber(ref.room)).toBe(2);
        expect(await repo.takeModelNumber(ref.room)).toBe(3);
        await modelRepository(sql).create({ room: ref.room, model: 3 }, { wall: 1, boundedContext: 1 }, emptyState());
        const positions = await sql`SELECT number, position FROM models WHERE room = ${ref.room} ORDER BY number`;
        expect([...positions]).toEqual([
            { number: 1, position: 1 },
            { number: 3, position: 2 },
        ]);
    });
});

describe("a Room's API Key", () => {
    const KEY = { key: "sk-ant-api03-R2D-the-rest-of-the-key-igAA", hint: "sk-ant-api03-R2D…igAA" };
    const pasted = new Date("2026-12-08T10:00:00Z");
    const days30 = 30 * 24 * 60 * 60 * 1000;

    test("is kept apart from the Room, which reads only its hint", async () => {
        const ref = await aRoom();
        const keys = apiKeyRepository(sql);
        expect((await keys.find(ref.room)).unwrap()).toBe(None);
        await keys.set(ref.room, KEY, pasted);
        expect((await keys.find(ref.room)).unwrap()).toEqual(Some(KEY.key));
        const room = (await roomRepository(sql).find(ref.room)).unwrap().unwrap();
        expect(room).toMatchObject({ apiKey: { hint: KEY.hint, deletedAt: null } });
        expect(JSON.stringify(room)).not.toContain(KEY.key);
    });

    test("replaced by another keeps only the other", async () => {
        const ref = await aRoom();
        const keys = apiKeyRepository(sql);
        await keys.set(ref.room, KEY, pasted);
        await keys.set(ref.room, { key: "sk-ant-api03-Zz9-other-k0Ok", hint: "sk-ant-api03-Zz9…k0Ok" }, pasted);
        expect((await keys.find(ref.room)).unwrap()).toEqual(Some("sk-ant-api03-Zz9-other-k0Ok"));
        expect((await roomRepository(sql).find(ref.room)).unwrap().unwrap().apiKey.hint).toBe("sk-ant-api03-Zz9…k0Ok");
    });

    test("removed is gone, with its hint", async () => {
        const ref = await aRoom();
        const keys = apiKeyRepository(sql);
        await keys.set(ref.room, KEY, pasted);
        await keys.remove(ref.room);
        expect((await keys.find(ref.room)).unwrap()).toBe(None);
        expect((await roomRepository(sql).find(ref.room)).unwrap().unwrap().apiKey.hint).toBeNull();
    });

    test("used a moment less than 30 days ago is kept; unused a moment more is deleted, and when is recorded", async () => {
        const recent = await aRoom();
        const stale = await aRoom();
        const keys = apiKeyRepository(sql);
        await keys.set(recent.room, KEY, pasted);
        await keys.set(stale.room, KEY, pasted);
        const now = new Date(pasted.getTime() + days30 + 1000);
        await keys.markUsed(recent.room, new Date(pasted.getTime() + 2000));

        // Rooms of other tests may lose their keys too: only these two are looked at.
        const deleted = await keys.deleteUnused(new Date(now.getTime() - days30), now);
        expect(deleted).toContain(stale.room);
        expect(deleted).not.toContain(recent.room);

        expect((await keys.find(recent.room)).unwrap()).toEqual(Some(KEY.key));
        expect((await keys.find(stale.room)).unwrap()).toBe(None);
        expect((await roomRepository(sql).find(stale.room)).unwrap().unwrap()).toMatchObject({
            apiKey: { hint: null, deletedAt: now },
        });
        await keys.set(stale.room, KEY, now);
        expect((await roomRepository(sql).find(stale.room)).unwrap().unwrap().apiKey.deletedAt).toBeNull();
    });

    test("refused by Claude is marked on the Room, until another key is set", async () => {
        const ref = await aRoom();
        const keys = apiKeyRepository(sql);
        const room = async () => (await roomRepository(sql).find(ref.room)).unwrap().unwrap();
        await keys.set(ref.room, KEY, pasted);
        expect((await room()).apiKey.refused).toBe(false);
        await keys.markRefused(ref.room, KEY.key);
        expect((await room()).apiKey.refused).toBe(true);
        await keys.set(ref.room, KEY, pasted);
        expect((await room()).apiKey.refused).toBe(false);
    });

    test("refused after another key was set leaves the other key unmarked", async () => {
        const ref = await aRoom();
        const keys = apiKeyRepository(sql);
        await keys.set(ref.room, { key: "sk-ant-api03-Zz9-other-k0Ok", hint: "sk-ant-api03-Zz9…k0Ok" }, pasted);
        await keys.markRefused(ref.room, KEY.key);
        expect((await roomRepository(sql).find(ref.room)).unwrap().unwrap().apiKey.refused).toBe(false);
    });

    test("removed forgets that it was refused", async () => {
        const ref = await aRoom();
        const keys = apiKeyRepository(sql);
        await keys.set(ref.room, KEY, pasted);
        await keys.markRefused(ref.room, KEY.key);
        await keys.remove(ref.room);
        expect((await roomRepository(sql).find(ref.room)).unwrap().unwrap().apiKey.refused).toBe(false);
    });
});

describe("a failed Statement", () => {
    test("comes back with the kind of its failure", async () => {
        const ref = await aRoom();
        let state = startProcessing(dictated(emptyState(), "a", "a pizza gets ordered"), "a");
        state = fail(state, "a", { kind: "outOfCredit", tierSpendCap: true });
        await modelRepository(sql).save(ref, state, 1);
        expect((await stored(ref)).state.statements[0]).toMatchObject({ status: "failed", failure: "outOfCredit" });
    });

    test("stops its Model, which the Room lists among its stopped Models", async () => {
        const ref = await aRoom();
        const models = modelRepository(sql);
        const other = { room: ref.room, model: await roomRepository(sql).takeModelNumber(ref.room) };
        await models.create(other, { wall: 1, boundedContext: 1 }, emptyState());
        const state = fail(startProcessing(dictated(emptyState(), "a", "x"), "a"), "a", { kind: "claudeBusy" });
        await models.save(ref, state, 1);
        await models.save(other, dictated(emptyState(), "b", "y"), 1);

        const stopped = (await models.stoppedInRoom(ref.room)).unwrap();
        expect(stopped.map((m) => m.model)).toEqual([ref.model]);
        expect(stopped[0]?.state).toEqual(state);
    });
});

describe("a Model taken off its Wall", () => {
    test("keeps its Wall and position, is listed newest first with its Title, and hangs back where it was", async () => {
        const ref = await aRoom();
        const models = modelRepository(sql);
        const rooms = roomRepository(sql);
        const second = { room: ref.room, model: await rooms.takeModelNumber(ref.room) };
        await models.create(second, { wall: 1, boundedContext: 1 }, emptyState());
        const titled = applyChanges(emptyState().model, [{ op: "set_title", title: "Pizza Delivery" }]);
        await models.save(second, { ...emptyState(), model: titled }, 1);
        const wall = { room: ref.room, wall: 1 };
        const first = new Date("2026-12-08T10:00:00Z");
        const later = new Date("2026-12-08T11:00:00Z");

        await models.saveHanging(ref, { wall: 1, position: 1, takenOffAt: first });
        await models.saveHanging(second, { wall: 1, position: 2, takenOffAt: later });

        expect((await models.findHanging(second)).unwrap()).toEqual(Some({ wall: 1, position: 2, takenOffAt: later }));
        expect((await models.onWall(wall)).unwrap()).toEqual([]);
        expect((await models.takenOff(wall)).unwrap()).toEqual([
            { number: 2, title: "Pizza Delivery", takenOffAt: later },
            { number: 1, title: null, takenOffAt: first },
        ]);
        expect((await stored(second)).version).toBe(2);

        await models.saveHanging(second, { wall: 1, position: 2, takenOffAt: null });
        expect((await models.onWall(wall)).unwrap().map((m) => m.number)).toEqual([2]);
        expect((await models.takenOff(wall)).unwrap().map((m) => m.number)).toEqual([1]);
        expect((await models.findHanging({ ...ref, model: 9 })).unwrap()).toBe(None);
    });
});

describe("a transaction", () => {
    /** Records what the EventBus fired. */
    function recordingBus() {
        const log: string[] = [];
        const eventBusFor = () =>
            ({
                fireStatementDictated: async (ref: ModelRef) => void log.push(`dictated ${ref.model}`),
            }) as unknown as EventBus;
        return { log, transactions: postgresTransactions(sql, eventBusFor) };
    }

    test("that returns Ok commits, and lets the EventBus publish inside it", async () => {
        const ref = await aRoom();
        const { log, transactions } = recordingBus();
        await transactions.run(({ models, eventBus }) =>
            models.save(ref, dictated(emptyState(), "a", "first"), 1).map(() => eventBus.fireStatementDictated(ref)),
        );
        expect(log).toEqual(["dictated 1"]);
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
            fireOriginalChanged: quiet,
            fireRoomReopened: quiet,
            forgetRoom: quiet,
        };
        let ids = 0;
        const models = modelService({
            transactions: postgresTransactions(sql, () => eventBus),
            changeProposer: {
                propose: () => new AsyncResult(Promise.reject(new Error("not asked"))),
                checkApiKey: () => new AsyncResult(Promise.reject(new Error("not asked"))),
            },
            diagramRenderer: { render: () => new AsyncResult(Promise.reject(new Error("not asked"))) },
            newStatementId: () => `s${++ids}`,
        });

        const results = await Promise.all([models.dictate(ref, "a", "Ann"), models.dictate(ref, "b", "Bea")]);

        expect(results.every((r) => r.isOk())).toBe(true);
        const saved = await stored(ref);
        expect(saved.state.statements.map((s) => s.text).sort()).toEqual(["a", "b"]);
        expect(saved.version).toBe(3);
    });
});

describe("Agent Questions", () => {
    const ANNA = { id: "anna", name: "Anna's Claude" };
    const BEN = { id: "ben", name: "Ben's Claude" };
    const quiet = async () => {};
    const eventBus: EventBus = {
        fireStatementDictated: quiet,
        fireStatementRetried: quiet,
        fireStatementRemoved: quiet,
        fireModelChanged: quiet,
        fireOriginalChanged: quiet,
        fireRoomReopened: quiet,
        forgetRoom: quiet,
    };
    const notAsked = () => new AsyncResult<never, never>(Promise.reject(new Error("not asked")));
    const service = () =>
        modelService({
            transactions: postgresTransactions(sql, () => eventBus),
            changeProposer: { propose: notAsked, checkApiKey: notAsked },
            diagramRenderer: { render: notAsked },
            newStatementId: () => crypto.randomUUID(),
        });
    const mayEnter = () => Ok.EMPTY.toAsyncResult();

    test("are stored with their place, and a State without any has none", async () => {
        const ref = await aRoom();
        expect((await stored(ref)).state.agentQuestions).toEqual([]);
        const models = service();
        (await models.ask(ref, { agent: ANNA, text: " Who? ", element: null }, mayEnter)).unwrap();
        (await models.dictate(ref, "first", "Ann")).unwrap();
        (await models.ask(ref, { agent: BEN, text: "Why?", element: null }, mayEnter)).unwrap();
        (await models.removeHotSpot(ref, 1)).unwrap();
        const { state } = await stored(ref);
        const question = { hotSpot: "agent-question-1", statementsBefore: 0, removed: true };
        expect(state.agentQuestions).toEqual([
            { ...question, number: 1, agent: ANNA, text: " Who? " },
            { number: 2, agent: BEN, text: "Why?", hotSpot: "agent-question-2", statementsBefore: 1, removed: false },
        ]);
        expect(state.model.elements.map((e) => e.label)).toEqual(["Why?"]);
        const [withStatements] = (await modelRepository(sql).withStatements(ref.room, [ref.model])).unwrap();
        expect(withStatements?.agentQuestions).toEqual(state.agentQuestions);
        const failed = fail(state, state.statements[0]!.id, { kind: "claudeBusy" });
        (await modelRepository(sql).save(ref, failed, (await stored(ref)).version)).unwrap();
        (await models.remove(ref, state.statements[0]!.id)).unwrap();
        expect((await stored(ref)).state.agentQuestions.map((q) => q.statementsBefore)).toEqual([0, 0]);
    });

    test("that several agents ask about one Model at the same moment are all kept, while Modelers dictate", async () => {
        const ref = await aRoom();
        // Two services, as in two processes.
        const [one, two] = [service(), service()];
        const results = await Promise.all([
            ...[1, 2, 3, 4].flatMap((n) => [
                one.ask(ref, { agent: ANNA, text: `Anna ${n}`, element: null }, mayEnter).promise,
                two.ask(ref, { agent: BEN, text: `Ben ${n}`, element: null }, mayEnter).promise,
            ]),
            one.dictate(ref, "a", "Ann").promise,
        ]);
        // Not the Statement: dictating waits for no turn, and may be asked to try again after 3 conflicts.
        expect(results.slice(0, 8).every((r) => r.isOk())).toBe(true);
        const { state } = await stored(ref);
        const texts = [1, 2, 3, 4].flatMap((n) => [`Anna ${n}`, `Ben ${n}`]).sort();
        expect(state.agentQuestions.map((q) => q.text).sort()).toEqual(texts);
        expect(state.model.elements.map((e) => e.label).sort()).toEqual(texts);
    });

    test("never get an agent a sixth open one, also when it asks in several Models at the same moment", async () => {
        const first = await aRoom();
        const models = [first];
        for (const model of [2, 3, 4]) {
            await modelRepository(sql).create({ ...first, model }, { wall: 1, boundedContext: 1 }, emptyState());
            models.push({ ...first, model });
        }
        const results = await Promise.all(
            [...models, ...models].map(
                (ref) => service().ask(ref, { agent: ANNA, text: "Who?", element: null }, mayEnter).promise,
            ),
        );
        expect(results.filter((r) => r.isOk())).toHaveLength(5);
        for (const r of results) if (r.isErr()) expect(r.error).toMatchObject({ kind: "agentQuestionRefused" });
        expect((await modelRepository(sql).askedBy(first.room, ANNA.id)).unwrap()).toHaveLength(5);
        expect((await modelRepository(sql).askedBy(first.room, BEN.id)).unwrap()).toEqual([]);
    });
});

describe("two Statements at the same time in two Models that show one Component", () => {
    test("leave every drawing up to date", async () => {
        const { room } = await aRoom();
        const at = (model: number): ModelRef => ({ room, model });
        await apiKeyRepository(sql).set(room, { key: "sk-ant-api03-key", hint: "…-key" }, new Date());
        for (const { number, model } of threeModels()) {
            await modelRepository(sql).create(at(number), { wall: 1, boundedContext: 1 }, { ...emptyState(), model });
        }
        // As with pg-boss, an event is there only once its transaction has committed.
        await sql`CREATE TABLE fired (id serial PRIMARY KEY, model integer)`;
        const eventBusFor = (tx: SQL): EventBus => {
            const quiet = async () => {};
            const fire = async ({ model }: ModelRef) => void (await tx`INSERT INTO fired (model) VALUES (${model})`);
            return {
                fireStatementDictated: quiet,
                fireStatementRetried: quiet,
                fireStatementRemoved: quiet,
                fireModelChanged: fire,
                fireOriginalChanged: fire,
                fireRoomReopened: quiet,
                forgetRoom: quiet,
            };
        };
        const bothAsked = Promise.withResolvers<void>();
        const labels = ["Put Stock Aside", "Put Stock Right"];
        let asked = 0;
        const models = modelService({
            transactions: postgresTransactions(sql, eventBusFor),
            changeProposer: {
                // Claude answers both at the same moment.
                propose: (_key, { statement }) =>
                    Ok.EMPTY.toAsyncResult().map(async () => {
                        if (++asked === 2) bothAsked.resolve();
                        await bothAsked.promise;
                        const [id, label] = statement.split(": ") as [string, string];
                        const changes: Change[] = [{ op: "rename_element", id, label }];
                        return { summary: "Renamed the Command", language: "en", changes };
                    }),
                checkApiKey: () => new AsyncResult(Promise.reject(new Error("not asked"))),
            },
            diagramRenderer: { render: (puml) => Ok(`<svg>${puml}</svg>`).toAsyncResult() },
            newStatementId: () => crypto.randomUUID(),
        });
        const draw = async (model: number) => (await models.drawModel(at(model), { lastAttempt: true })).unwrap();
        for (const number of NUMBERS) await draw(number);
        (await models.dictate(at(ORDERS), `c: ${labels[0]}`, "Ann")).unwrap();
        (await models.dictate(at(AUDIT), `count: ${labels[1]}`, "Ben")).unwrap();

        // The projection draws while the Statements are being processed, and then what is left.
        const drawFired = async () => {
            const fired: { model: number }[] = await sql`DELETE FROM fired RETURNING model`;
            for (const { model } of fired) await draw(model);
        };
        let isProcessing = true;
        const processed = Promise.all([models.processModel(at(ORDERS)), models.processModel(at(AUDIT))]).finally(() => {
            isProcessing = false;
        });
        while (isProcessing) await drawFired();
        for (const result of await processed) result.unwrap();
        await drawFired();

        for (const number of NUMBERS) {
            const { model } = (await models.read(at(number))).unwrap().state;
            for (const diagram of diagramsOf(model)) {
                const drawing = (await models.drawing(at(number), diagram)).unwrap().unwrap();
                expect(drawing.hash).toBe(drawingSource(model, diagram).hash);
            }
            const inside = (await models.drawing(at(number), insideDiagram(ITEM[number]!))).unwrap().unwrap();
            for (const label of labels) expect(inside.svg).toContain(label);
        }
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

describe("a drawing", () => {
    const drawingOf = async (ref: ModelRef) => (await drawingRepository(sql).find(ref, "time")).unwrap();

    test("comes back as saved, per View, and is not there before", async () => {
        const ref = await aRoom();
        const drawings = drawingRepository(sql);
        expect(await drawingOf(ref)).toEqual(None);

        await drawings.save(ref, "time", 3, { svg: "<svg>3</svg>", hash: "h3" });
        await drawings.save(ref, "responsibility", 3, { svg: null, hash: null });

        expect(await drawingOf(ref)).toEqual(Some({ version: 3, hash: "h3", svg: "<svg>3</svg>", error: null }));
        expect((await drawings.find(ref, "responsibility")).unwrap()).toEqual(
            Some({ version: 3, hash: null, svg: null, error: null }),
        );
    });

    test("is never replaced by one of an older version, but may be by one of the same version", async () => {
        const ref = await aRoom();
        const drawings = drawingRepository(sql);
        await drawings.save(ref, "time", 5, { svg: "<svg>5</svg>", hash: "h5" });

        await drawings.save(ref, "time", 4, { svg: "<svg>4</svg>", hash: "h4" });
        await drawings.save(ref, "time", 4, { error: "late" });
        expect(await drawingOf(ref)).toEqual(Some({ version: 5, hash: "h5", svg: "<svg>5</svg>", error: null }));

        await drawings.save(ref, "time", 5, { svg: "<svg>again</svg>", hash: "again" });
        expect(await drawingOf(ref)).toEqual(Some({ version: 5, hash: "again", svg: "<svg>again</svg>", error: null }));
    });

    test("after a failure keeps the last good SVG, with the error and the new version, until a good one comes", async () => {
        const ref = await aRoom();
        const drawings = drawingRepository(sql);
        await drawings.save(ref, "time", 2, { svg: "<svg>2</svg>", hash: "h2" });

        await drawings.save(ref, "time", 3, { error: "PlantUML server: timeout" });
        expect(await drawingOf(ref)).toEqual(
            Some({ version: 3, hash: "h2", svg: "<svg>2</svg>", error: "PlantUML server: timeout" }),
        );

        await drawings.save(ref, "time", 4, { svg: "<svg>4</svg>", hash: "h4" });
        expect(await drawingOf(ref)).toEqual(Some({ version: 4, hash: "h4", svg: "<svg>4</svg>", error: null }));
    });

    test("goes away with its diagram, unless it is of a newer version", async () => {
        const ref = await aRoom();
        const other = await aRoom();
        const drawings = drawingRepository(sql);
        for (const diagram of ["time", "inside/k1", "inside/k2"] as const) {
            await drawings.save(ref, diagram, 2, { svg: "<svg/>", hash: "h" });
        }
        await drawings.save(ref, "inside/k3", 4, { svg: "<svg/>", hash: "h" });
        await drawings.save(other, "inside/k2", 2, { svg: "<svg/>", hash: "h" });

        await drawings.keepOnly(ref, ["time", "responsibility", "inside/k1"], 3);

        const there = async (of: ModelRef, diagram: Diagram) => (await drawings.find(of, diagram)).unwrap().isSome();
        expect(await there(ref, "time")).toBe(true);
        expect(await there(ref, "inside/k1")).toBe(true);
        expect(await there(ref, "inside/k2")).toBe(false);
        expect(await there(ref, "inside/k3")).toBe(true);
        expect(await there(other, "inside/k2")).toBe(true);
    });

    test("is read through a transaction's repositories, and without one", async () => {
        const ref = await aRoom();
        const transactions = postgresTransactions(sql, () => ({}) as EventBus);
        await transactions.run(
            ({ drawings }) =>
                new AsyncResult(drawings.save(ref, "time", 2, { svg: "<svg/>", hash: "h" }).then(() => Ok.EMPTY)),
        );
        const read = await transactions.read(({ drawings }) => drawings.find(ref, "time"));
        expect(read.unwrap().unwrap().version).toBe(2);
    });
});

describe("the drawings stored before they had a hash", () => {
    test("keep showing, under a URL of their own, until they are drawn again", async () => {
        const own = await testDatabase({ upTo: 5 });
        try {
            await own.sql`INSERT INTO rooms (id, name, next_wall, next_model) VALUES ('r', 'Pizza Shop', 2, 3)`;
            await own.sql`INSERT INTO walls (room, number, name, position) VALUES ('r', 1, 'default', 1)`;
            await own.sql`INSERT INTO models (room, number, wall, position, model, version)
                VALUES ('r', 1, 1, 1, ${emptyModel()}, 7)`;
            await own.sql`INSERT INTO drawings (room, model, view, version, svg, error) VALUES
                ('r', 1, 'time', 7, '<svg>7</svg>', NULL), ('r', 1, 'responsibility', 7, NULL, NULL)`;

            await migrate(own.sql);

            const ref = { room: "r", model: 1 };
            const drawings = drawingRepository(own.sql);
            expect((await drawings.find(ref, "time")).unwrap()).toEqual(
                Some({ version: 7, hash: "version-7", svg: "<svg>7</svg>", error: null }),
            );
            expect((await drawings.find(ref, "responsibility")).unwrap()).toEqual(
                Some({ version: 7, hash: null, svg: null, error: null }),
            );
        } finally {
            await own.drop();
        }
    });
});

describe("a Wall", () => {
    /**
     * Model 2 on Wall 1 with a Title and a processed, a failed and a waiting Statement; Model 3 on
     * Wall 2; Model 4 taken off.
     */
    async function aFullWall(): Promise<ModelRef> {
        const ref = await aRoom();
        const models = modelRepository(sql);
        const rooms = roomRepository(sql);
        await sql`INSERT INTO walls (room, number, name, position) VALUES (${ref.room}, 2, 'Ideas', 2)`;
        const second = { room: ref.room, model: await rooms.takeModelNumber(ref.room) };
        await models.create(second, { wall: 1, boundedContext: 1 }, emptyState());
        let state = dictated(dictated(emptyState(), "a", "a pizza gets ordered"), "b", "it gets baked");
        state = startProcessing(state, "a");
        const model = applyChanges(state.model, [{ op: "set_title", title: "Pizza Delivery" }]);
        state = fail(startProcessing(complete(state, "a", model, "Named it"), "b"), "b", {
            kind: "statement",
            reason: "Claude is busy",
        });
        state = dictated(state, "c", "it gets delivered");
        await models.save(second, state, 1);
        await models.create(
            { room: ref.room, model: await rooms.takeModelNumber(ref.room) },
            { wall: 2, boundedContext: 1 },
            emptyState(),
        );
        const takenOff = await rooms.takeModelNumber(ref.room);
        await models.create({ room: ref.room, model: takenOff }, { wall: 1, boundedContext: 1 }, emptyState());
        await sql`UPDATE models SET taken_off_at = now() WHERE room = ${ref.room} AND number = ${takenOff}`;
        return ref;
    }

    test("has its Models in the order they were made, each with its version, Model and Statements but the failed ones", async () => {
        const ref = await aFullWall();
        const modelsOnWall = (await modelRepository(sql).onWall({ room: ref.room, wall: 1 })).unwrap();
        expect(modelsOnWall.map((m) => [m.number, m.version, m.model.title, m.statementCount])).toEqual([
            [1, 1, null, 0],
            [2, 2, "Pizza Delivery", 2],
        ]);
        expect((await modelRepository(sql).onWall({ room: ref.room, wall: 2 })).unwrap().map((m) => m.number)).toEqual([
            3,
        ]);
    });

    test("has its Models' drawings, without their SVGs", async () => {
        const ref = await aFullWall();
        const drawings = drawingRepository(sql);
        await drawings.save(ref, "time", 3, { svg: "<svg>3</svg>", hash: "h3" });
        await drawings.save(ref, "responsibility", 3, { svg: null, hash: null });
        await drawings.save({ room: ref.room, model: 2 }, "time", 2, { error: "PlantUML server: timeout" });
        await drawings.save({ room: ref.room, model: 3 }, "time", 1, {
            svg: "<svg>other Wall</svg>",
            hash: "hother-Wall",
        });

        const drawingsOnWall = (await drawings.onWall({ room: ref.room, wall: 1 })).unwrap();

        expect(drawingsOnWall).toHaveLength(3);
        expect(drawingsOnWall).toContainEqual({
            model: 1,
            view: "time",
            drawing: { hash: "h3", error: null },
        });
        expect(drawingsOnWall).toContainEqual({
            model: 1,
            view: "responsibility",
            drawing: { hash: null, error: null },
        });
        expect(drawingsOnWall).toContainEqual({
            model: 2,
            view: "time",
            drawing: { hash: null, error: "PlantUML server: timeout" },
        });
    });
});

describe("the Models in open Rooms", () => {
    test("are all of them, whether drawn, never drawn or taken off their Wall", async () => {
        const drawn = await aRoom();
        const undrawn = await aRoom();
        const takenOff = await aRoom();
        for (const view of VIEWS) await drawingRepository(sql).save(drawn, view, 1, { svg: null, hash: null });
        await sql`UPDATE models SET taken_off_at = now() WHERE room = ${takenOff.room}`;

        const found = await modelsInOpenRooms(sql);

        for (const ref of [drawn, undrawn, takenOff]) expect(found).toContainEqual(ref);
    });
});

describe("moving state.json into First Room Ever", () => {
    // The marker is one per database, so these tests have a database of their own.
    let own: Awaited<ReturnType<typeof testDatabase>>;
    beforeAll(async () => {
        own = await testDatabase();
    });
    afterAll(() => own.drop());

    const quiet = async () => {};
    const eventBus: EventBus = {
        fireStatementDictated: quiet,
        fireStatementRetried: quiet,
        fireStatementRemoved: quiet,
        fireModelChanged: quiet,
        fireOriginalChanged: quiet,
        fireRoomReopened: quiet,
        forgetRoom: quiet,
    };
    const file = { model: { ...emptyModel(), title: "Pizza Shop" }, statements: [] };

    test("by two processes starting at once makes one Room, and both get its ID", async () => {
        // A pool of its own for each process.
        const [first, second] = [new SQL(own.url), new SQL(own.url)];
        const processIn = (pool: SQL, id: string) =>
            roomService({
                transactions: postgresTransactions(pool, () => eventBus),
                newRoomId: () => id,
                changeProposer: { checkApiKey: () => new AsyncResult(Promise.reject(new Error("not asked"))) },
            });

        const moves = await Promise.all([
            processIn(first, "first".padEnd(22, "x")).importFirstRoom(file),
            processIn(second, "second".padEnd(22, "x")).importFirstRoom(file),
        ]);
        await Promise.all([first.close(), second.close()]);

        const results = moves.map((m) => m.unwrap());
        expect(results.filter((r) => r.moved)).toHaveLength(1);
        expect(new Set(results.map((r) => r.room)).size).toBe(1);
        const rows = await own.sql`SELECT id, name FROM rooms`;
        expect([...rows]).toEqual([{ id: results[0]?.room, name: "First Room Ever" }]);
        const room = results[0]!.room!;
        expect((await modelRepository(own.sql).find({ room, model: 1 })).unwrap().unwrap()).toMatchObject({
            wall: 1,
            version: 1,
            state: { model: file.model, statements: [] },
        });
    });
});

describe("the Models of a Room", () => {
    test("are those of this Room, by number, also one that is taken off its Wall", async () => {
        const first = await aRoom();
        await aRoom();
        const models = modelRepository(sql);
        const second = { room: first.room, model: await roomRepository(sql).takeModelNumber(first.room) };
        await models.create(second, { wall: 1, boundedContext: 1 }, emptyState());
        await models.saveHanging(first, { wall: 1, position: 1, takenOffAt: new Date() });
        expect((await models.inRoom(first.room)).unwrap()).toEqual([
            { number: 1, boundedContext: DEFAULT_CONTEXT, model: emptyModel(), takenOff: true },
            { number: 2, boundedContext: DEFAULT_CONTEXT, model: emptyModel(), takenOff: false },
        ]);
    });

    test("come with their Statements or the numbers of them, the Model being the one after the last processed one", async () => {
        const first = await aRoom();
        const models = modelRepository(sql);
        const second = { room: first.room, model: await roomRepository(sql).takeModelNumber(first.room) };
        await models.create(second, { wall: 1, boundedContext: 1 }, emptyState());
        const said = (state: State, id: string) =>
            startProcessing(submit(state, { id, text: `text of ${id}`, modeler: "Ada" }), id);
        const titled = (title: string) => ({ ...emptyModel(), title });
        const once = complete(said(emptyState(), "a"), "a", titled("Before"), "Added it");
        const twice = complete(said(once, "b"), "b", titled("After"), "Renamed it");
        const { version } = (await models.find(first)).unwrap().unwrap();
        (await models.save(first, submit(twice, { id: "c", text: "waits", modeler: "Ben" }), version)).unwrap();
        await models.saveHanging(second, { wall: 1, position: 2, takenOffAt: new Date() });

        const statement = { modeler: "Ada", status: "done" };
        const inRoom = (await models.inRoom(first.room)).unwrap();
        expect((await models.withStatements(first.room, [1])).unwrap()).toEqual([
            {
                ...inRoom[0]!,
                model: titled("After"),
                statements: [
                    { ...statement, text: "text of a", summary: "Added it", modelBefore: emptyModel() },
                    { ...statement, text: "text of b", summary: "Renamed it", modelBefore: titled("Before") },
                    { text: "waits", modeler: "Ben", status: "pending", summary: null, modelBefore: null },
                ] as never,
                agentQuestions: [],
            },
            { ...inRoom[1]!, statements: [], agentQuestions: [] },
        ]);
        expect((await models.withCounts(first.room)).unwrap()).toEqual([
            { number: 1, title: "After", wall: 1, takenOff: false, processed: 2, unprocessed: 1 },
            { number: 2, title: null, wall: 1, takenOff: true, processed: 0, unprocessed: 0 },
        ]);
    });

    test("change one after the other for those who take turns, while a Statement can still be dictated", async () => {
        const ref = await aRoom();
        const transactions = postgresTransactions(sql, () => ({}) as EventBus);
        const order: string[] = [];
        const go = Promise.withResolvers<void>();
        const inTurn = Promise.withResolvers<void>();
        const turn = (name: string, during: () => Promise<void>) =>
            transactions.run(({ rooms }) =>
                Ok.EMPTY.toAsyncResult().map(async () => {
                    await rooms.takeTurn(ref.room);
                    order.push(`${name} begins`);
                    await during();
                    order.push(`${name} ends`);
                }),
            );
        const first = turn("first", async () => {
            inTurn.resolve();
            await go.promise;
        });
        await inTurn.promise;
        const second = turn("second", async () => {});
        (await modelRepository(sql).save(ref, dictated(emptyState(), "a", "a pizza gets ordered"), 1)).unwrap();
        order.push("dictated");
        go.resolve();
        await Promise.all([first, second]);
        expect(order).toEqual(["first begins", "dictated", "first ends", "second begins", "second ends"]);
    });

    test("wait while one is held: the write that waited is the one with the conflict", async () => {
        const ref = await aRoom();
        const transactions = postgresTransactions(sql, () => ({}) as EventBus);
        const isHeld = Promise.withResolvers<void>();
        const go = Promise.withResolvers<void>();
        const holding = transactions.run(({ models }) =>
            Ok.EMPTY.toAsyncResult()
                .map(() => models.hold(ref))
                .map(async () => {
                    isHeld.resolve();
                    await go.promise;
                })
                .andThen(() => models.save(ref, dictated(emptyState(), "a", "a pizza gets ordered"), 1)),
        );
        await isHeld.promise;
        let isAnswered = false;
        const other = modelRepository(sql)
            .save(ref, dictated(emptyState(), "b", "a pizza gets baked"), 1)
            .promise.then((saved) => {
                isAnswered = true;
                return saved;
            });
        await Bun.sleep(50);
        expect(isAnswered).toBe(false);
        go.resolve();
        expect((await holding).unwrap().version).toBe(2);
        expect((await other).unwrapErr()).toEqual({ kind: "versionConflict" });
    });

    test("are read as last written after waiting to hold one, its Statements too", async () => {
        const ref = await aRoom();
        const transactions = postgresTransactions(sql, () => ({}) as EventBus);
        const isWritten = Promise.withResolvers<void>();
        const go = Promise.withResolvers<void>();
        const writing = transactions.run(({ models }) =>
            models.save(ref, dictated(emptyState(), "a", "a pizza gets ordered"), 1).map(async () => {
                isWritten.resolve();
                await go.promise;
            }),
        );
        await isWritten.promise;
        const holding = transactions.run(({ models }) =>
            Ok.EMPTY.toAsyncResult()
                .map(() => models.hold(ref))
                .andThen(() => models.find(ref)),
        );
        const found = holding.promise;
        await Bun.sleep(50);
        go.resolve();
        (await writing).unwrap();
        const stored = (await found).unwrap().unwrap();
        expect(stored.version).toBe(2);
        expect(stored.state.statements.map((s) => s.text)).toEqual(["a pizza gets ordered"]);
    });
});

describe("erasing a Model", () => {
    const SVG = { svg: "<svg/>", hash: "h" };
    const none = async () => {};
    const transactions = () => postgresTransactions(sql, () => ({ fireOriginalChanged: none }) as unknown as EventBus);
    /** The number the admin pages know the Room by. */
    const numberOf = async (ref: ModelRef): Promise<number> => {
        const [row] = await sql`SELECT admin_number AS n FROM rooms WHERE id = ${ref.room}`;
        return row.n;
    };
    /** A Model that is taken off, with a Statement and a drawing. */
    async function aTakenOffModel(): Promise<ModelRef> {
        const ref = await aRoom();
        (await modelRepository(sql).save(ref, dictated(emptyState(), "a", "a pizza gets ordered"), 1)).unwrap();
        await drawingRepository(sql).save(ref, "time", 2, SVG);
        await modelRepository(sql).saveHanging(ref, { wall: 1, position: 1, takenOffAt: new Date() });
        return ref;
    }
    /** Begins a transaction that does `work`, and keeps it open until `end` is called. */
    async function begun(work: Parameters<ReturnType<typeof transactions>["run"]>[0]) {
        const isDone = Promise.withResolvers<void>();
        const go = Promise.withResolvers<void>();
        const ended = transactions().run((tx) =>
            work(tx).map(async () => {
                isDone.resolve();
                await go.promise;
            }),
        ).promise;
        await isDone.promise;
        return {
            end: () => {
                go.resolve();
                return ended;
            },
        };
    }
    const roomServiceHere = () =>
        roomService({ transactions: transactions(), newRoomId: () => "", changeProposer: {} as never });

    test("leaves nothing of it behind, and touches no other Model", async () => {
        const ref = await aTakenOffModel();
        const other = { room: ref.room, model: await roomRepository(sql).takeModelNumber(ref.room) };
        await modelRepository(sql).create(
            other,
            { wall: 1, boundedContext: 1 },
            dictated(emptyState(), "b", "a pizza gets baked"),
        );
        await drawingRepository(sql).save(other, "time", 1, SVG);
        const number = await numberOf(ref);
        (await adminService({ transactions: transactions() }).eraseModel(number, 1, "Untitled")).unwrap();
        expect(await sql`SELECT number FROM models WHERE room = ${ref.room}`).toEqual([{ number: 2 }]);
        expect(await sql`SELECT model FROM statements WHERE room = ${ref.room}`).toEqual([{ model: 2 }]);
        expect(await sql`SELECT model FROM drawings WHERE room = ${ref.room}`).toEqual([{ model: 2 }]);
        expect(await roomRepository(sql).takeModelNumber(ref.room)).toBe(3);
    });

    test("waits for a Modeler who is hanging it back, and is then refused", async () => {
        const ref = await aTakenOffModel();
        const number = await numberOf(ref);
        const hangingBack = await begun(({ models }) =>
            Ok.EMPTY.toAsyncResult()
                .map(() => models.hold(ref))
                .map(() => models.saveHanging(ref, { wall: 1, position: 1, takenOffAt: null })),
        );
        const erasing = adminService({ transactions: transactions() }).eraseModel(number, 1, "Untitled").promise;
        await Bun.sleep(50);
        (await hangingBack.end()).unwrap();
        expect((await erasing).unwrapErr()).toEqual({ kind: "onItsWall" });
        expect((await stored(ref)).version).toBe(2);
    });

    test("that comes first makes hanging it back and dictating into it find nothing", async () => {
        const ref = await aTakenOffModel();
        const erasing = await begun(({ models }) =>
            Ok.EMPTY.toAsyncResult()
                .map(() => models.hold(ref))
                .map(() => models.erase(ref)),
        );
        const hangingBack = roomServiceHere().hangBack(ref).promise;
        const dictating = modelService({
            transactions: transactions(),
            changeProposer: {} as never,
            diagramRenderer: {} as never,
            newStatementId: () => "c",
        }).dictate(ref, "a pizza gets eaten", "Ann").promise;
        await Bun.sleep(50);
        (await erasing.end()).unwrap();
        expect((await hangingBack).unwrapErr()).toEqual({ kind: "notFound" });
        expect((await dictating).unwrapErr()).toEqual({ kind: "notFound" });
    });

    test("waits for its drawings that are being stored, and those stored after it find nothing", async () => {
        const ref = await aTakenOffModel();
        const number = await numberOf(ref);
        const isLocked = Promise.withResolvers<void>();
        const go = Promise.withResolvers<void>();
        const storing = transactions().run(({ models, drawings }) =>
            models.keepFromErasing(ref).map(async () => {
                await drawings.save(ref, "time", 3, SVG);
                isLocked.resolve();
                await go.promise;
                await drawings.save(ref, "responsibility", 3, SVG);
            }),
        ).promise;
        await isLocked.promise;
        const erasing = adminService({ transactions: transactions() }).eraseModel(number, 1, "Untitled").promise;
        await Bun.sleep(50);
        go.resolve();
        (await storing).unwrap();
        (await erasing).unwrap();
        expect(await sql`SELECT model FROM drawings WHERE room = ${ref.room}`).toEqual([]);
        const late = transactions().run(({ models }) => models.keepFromErasing(ref));
        expect((await late).unwrapErr()).toEqual({ kind: "notFound" });
    });

    test("doesn't make storing a drawing wait for a Statement that is being saved", async () => {
        const ref = await aTakenOffModel();
        const saving = await begun(({ models }) => Ok.EMPTY.toAsyncResult().map(() => models.hold(ref)));
        (await transactions().run(({ models }) => models.keepFromErasing(ref))).unwrap();
        (await saving.end()).unwrap();
    });
});
