import { describe, expect, test } from "bun:test";
import { Err, None, Ok } from "ts-results-es";
import type { Failure } from "../domain/failure";
import { applyChanges, type Change, emptyModel } from "../domain/model";
import { DELIVERY, MENU, ORDER, pizzaRoomWithDelivery } from "../domain/pizza-models";
import type { ModelRef } from "../domain/repositories";
import { emptyState, fail, type State, startProcessing, submit } from "../domain/state";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "./fakes";
import { modelService } from "./model-service";
import { roomService } from "./room-service";

const ROOM_ID = "AbCdEfGhIjKlMnOpQr-_09";
const WALL = { room: ROOM_ID, wall: 1 };

function setUp(proposer = fakeChangeProposer([])) {
    const db = fakeDatabase();
    let minutes = 0;
    /** Each call is one minute later than the one before. */
    const now = () => new Date(Date.UTC(2026, 11, 8, 10, minutes++));
    const rooms = roomService({
        transactions: db.transactions,
        newRoomId: () => ROOM_ID,
        now,
        changeProposer: proposer.proposer,
    });
    return { db, rooms, proposer };
}

/** The numbers of the Models hanging on Wall 1, as the Wall shows them. */
async function hangingOnWall(db: ReturnType<typeof fakeDatabase>) {
    const rooms = roomService({
        transactions: db.transactions,
        newRoomId: () => ROOM_ID,
        changeProposer: fakeChangeProposer([]).proposer,
    });
    return (await rooms.modelsOnWall(WALL, "oldestFirst")).unwrap().map((m) => m.number);
}

describe("creating a Room", () => {
    test("keeps its trimmed name and opens on its empty Wall 1", async () => {
        const { db, rooms } = setUp();
        const created = (await rooms.create("  Pizza Shop ")).unwrap();
        expect(created).toEqual({ room: ROOM_ID, wall: 1 });
        expect(db.room(ROOM_ID)?.name).toBe("Pizza Shop");
        expect(db.model({ room: ROOM_ID, model: 1 })).toBeUndefined();
    });

    test("with an empty name creates nothing", async () => {
        const { db, rooms } = setUp();
        expect((await rooms.create("  ")).unwrapErr()).toEqual({ kind: "invalidRoomName", reason: "empty" });
        expect(db.room(ROOM_ID)).toBeUndefined();
    });
});

describe("renaming a Room", () => {
    test("keeps the new name, trimmed", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.rename(ROOM_ID, "  Pizza Place ")).unwrap().name).toBe("Pizza Place");
        expect((await rooms.read(ROOM_ID)).unwrap().name).toBe("Pizza Place");
    });

    test("can't make its name empty, or longer than 80 characters: the old name stays", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.rename(ROOM_ID, "  ")).unwrapErr()).toEqual({ kind: "invalidRoomName", reason: "empty" });
        expect((await rooms.rename(ROOM_ID, "x".repeat(81))).unwrapErr()).toEqual({
            kind: "invalidRoomName",
            reason: "tooLong",
        });
        expect((await rooms.read(ROOM_ID)).unwrap().name).toBe("Pizza Shop");
    });

    test("of an unknown Room is not found", async () => {
        const { rooms } = setUp();
        expect((await rooms.rename(ROOM_ID, "Pizza Place")).unwrapErr()).toEqual({ kind: "notFound" });
    });
});

describe("New", () => {
    test("hangs a new, empty Model on the Wall and leaves the others as they are", async () => {
        const { db, rooms } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.newModel(WALL);
        db.writeBehindTheBack({ room: ROOM_ID, model: 1 }, (s) => ({ ...s, model: { ...s.model, title: "Kept" } }));

        expect((await rooms.newModel(WALL)).unwrap()).toEqual({ room: ROOM_ID, model: 2 });
        expect((await rooms.newModel(WALL)).unwrap()).toEqual({ room: ROOM_ID, model: 3 });
        expect(db.model({ room: ROOM_ID, model: 2 })).toMatchObject({ wall: 1, state: emptyState() });
        expect(db.model({ room: ROOM_ID, model: 1 })?.state.model.title).toBe("Kept");
    });

    test("on an unknown Room or Wall is not found", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.newModel({ room: ROOM_ID, wall: 2 })).unwrapErr()).toEqual({ kind: "notFound" });
        expect((await rooms.newModel({ room: "BbCdEfGhIjKlMnOpQr-_09", wall: 1 })).unwrapErr()).toEqual({
            kind: "notFound",
        });
    });
});

describe("reading a Room", () => {
    test("finds a Room that exists, and nothing else", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.read(ROOM_ID)).unwrap().name).toBe("Pizza Shop");
        expect((await rooms.read("BbCdEfGhIjKlMnOpQr-_09")).unwrapErr()).toEqual({ kind: "notFound" });
    });
});

describe("finding a Wall", () => {
    test("gives the Room and the Wall, for a Wall that exists, and nothing else", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.wall({ room: ROOM_ID, wall: 1 })).unwrap()).toEqual({
            room: {
                id: ROOM_ID,
                name: "Pizza Shop",
                nextWall: 2,
                nextModel: 1,
                nextBoundedContext: 2,
                nextModule: 1,
                apiKey: { hint: null, deletedAt: null, refused: false },
                closedAt: null,
                restricted: false,
            },
            wall: { number: 1, name: "default", position: 1, order: "alphabetic" },
        });
        expect((await rooms.wall({ room: ROOM_ID, wall: 2 })).unwrapErr()).toEqual({ kind: "notFound" });
        expect((await rooms.wall({ room: "BbCdEfGhIjKlMnOpQr-_09", wall: 1 })).unwrapErr()).toEqual({
            kind: "notFound",
        });
    });
});

describe("adding a Wall", () => {
    test("gives it the Room's next Wall number, never one used before, and puts it last", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.addWall(ROOM_ID, "  Ideas ")).unwrap()).toEqual({ room: ROOM_ID, wall: 2 });
        expect((await rooms.addWall(ROOM_ID, "Payments")).unwrap()).toEqual({ room: ROOM_ID, wall: 3 });
        expect((await rooms.wall({ room: ROOM_ID, wall: 2 })).unwrap().wall).toEqual({
            number: 2,
            name: "Ideas",
            position: 2,
            order: "alphabetic",
        });
        expect((await rooms.read(ROOM_ID)).unwrap().nextWall).toBe(4);
    });

    test("with a name the Room has already, in any case, or an empty one, adds nothing", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.addWall(ROOM_ID, "Ideas");
        expect((await rooms.addWall(ROOM_ID, "IDEAS")).unwrapErr()).toEqual({
            kind: "invalidWallName",
            reason: "taken",
        });
        expect((await rooms.addWall(ROOM_ID, " ")).unwrapErr()).toEqual({ kind: "invalidWallName", reason: "empty" });
        expect((await rooms.read(ROOM_ID)).unwrap().nextWall).toBe(3);
        expect((await rooms.walls(ROOM_ID)).unwrap().map((w) => w.name)).toEqual(["default", "Ideas"]);
    });

    test("to an unknown Room is not found", async () => {
        const { rooms } = setUp();
        expect((await rooms.addWall(ROOM_ID, "Ideas")).unwrapErr()).toEqual({ kind: "notFound" });
    });
});

describe("renaming a Wall", () => {
    test("keeps the new name, trimmed, also for default, and leaves its number and place", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.addWall(ROOM_ID, "Ideas");
        expect((await rooms.renameWall(WALL, "  Payments ")).unwrap()).toEqual({
            number: 1,
            name: "Payments",
            position: 1,
            order: "alphabetic",
        });
        expect((await rooms.walls(ROOM_ID)).unwrap().map((w) => w.name)).toEqual(["Payments", "Ideas"]);
    });

    test("may change only the case of its own name", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.renameWall(WALL, "Default")).unwrap().name).toBe("Default");
    });

    test("to another Wall's name, in any case, or an empty one, is refused: the old name stays", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.addWall(ROOM_ID, "Ideas");
        expect((await rooms.renameWall(WALL, "IDEAS")).unwrapErr()).toEqual({
            kind: "invalidWallName",
            reason: "taken",
        });
        expect((await rooms.renameWall(WALL, " ")).unwrapErr()).toEqual({ kind: "invalidWallName", reason: "empty" });
        expect((await rooms.walls(ROOM_ID)).unwrap().map((w) => w.name)).toEqual(["default", "Ideas"]);
    });

    test("of an unknown Wall is not found", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.renameWall({ room: ROOM_ID, wall: 2 }, "Ideas")).unwrapErr()).toEqual({
            kind: "notFound",
        });
    });
});

describe("the Walls of a Room", () => {
    test("stand in their order, each with how many Models hang on it", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.addWall(ROOM_ID, "Ideas");
        await rooms.newModel({ room: ROOM_ID, wall: 2 });
        await rooms.newModel({ room: ROOM_ID, wall: 2 });
        expect((await rooms.walls(ROOM_ID)).unwrap()).toEqual([
            { number: 1, name: "default", position: 1, order: "alphabetic", modelCount: 0 },
            { number: 2, name: "Ideas", position: 2, order: "alphabetic", modelCount: 2 },
        ]);
    });
});

describe("setting a Wall's order", () => {
    test("keeps it for everyone in the Room", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.setWallOrder(WALL, "newestFirst")).unwrap().order).toBe("newestFirst");
        expect((await rooms.wall(WALL)).unwrap().wall.order).toBe("newestFirst");
    });

    test("of an unknown Wall is not found", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.setWallOrder({ room: ROOM_ID, wall: 2 }, "oldestFirst")).unwrapErr()).toEqual({
            kind: "notFound",
        });
    });
});

describe("taking a Model off its Wall", () => {
    /** A Room with Models 1, 2 and 3 on Wall 1; Model 2 has the Title "Pizza Delivery". */
    async function withThreeModels() {
        const setup = setUp();
        await setup.rooms.create("Pizza Shop");
        for (let i = 0; i < 3; i++) await setup.rooms.newModel(WALL);
        setup.db.writeBehindTheBack({ room: ROOM_ID, model: 2 }, (s) => ({
            ...s,
            model: { ...s.model, title: "Pizza Delivery" },
        }));
        return setup;
    }

    test("takes it off the Wall, keeps it with its position, and lists it as taken off", async () => {
        const { db, rooms } = await withThreeModels();
        expect((await rooms.takeOff({ room: ROOM_ID, model: 2 })).unwrap()).toEqual(WALL);
        expect(await hangingOnWall(db)).toEqual([1, 3]);
        expect(db.model({ room: ROOM_ID, model: 2 })).toMatchObject({ wall: 1, position: 2, version: 2 });
        expect((await rooms.takenOff(WALL)).unwrap()).toEqual([
            { number: 2, title: "Pizza Delivery", takenOffAt: new Date(Date.UTC(2026, 11, 8, 10, 0)) },
        ]);
    });

    test("lists the Models taken off, newest first", async () => {
        const { rooms } = await withThreeModels();
        await rooms.takeOff({ room: ROOM_ID, model: 3 });
        await rooms.takeOff({ room: ROOM_ID, model: 1 });
        await rooms.takeOff({ room: ROOM_ID, model: 2 });
        expect((await rooms.takenOff(WALL)).unwrap().map((m) => m.number)).toEqual([2, 1, 3]);
    });

    test("and hanging it back puts it where it hung before", async () => {
        const { db, rooms } = await withThreeModels();
        await rooms.takeOff({ room: ROOM_ID, model: 2 });
        expect((await rooms.hangBack({ room: ROOM_ID, model: 2 })).unwrap()).toEqual(WALL);
        expect(await hangingOnWall(db)).toEqual([1, 2, 3]);
        expect(db.model({ room: ROOM_ID, model: 2 })).toMatchObject({ wall: 1, position: 2 });
        expect((await rooms.takenOff(WALL)).unwrap()).toEqual([]);
    });

    test("fires no modelChanged, neither does hanging it back: the Model is as it was", async () => {
        const { db, rooms } = await withThreeModels();
        await rooms.takeOff({ room: ROOM_ID, model: 2 });
        await rooms.hangBack({ room: ROOM_ID, model: 2 });
        expect(db.fired).toEqual([]);
    });

    test("of an unknown Model is not found", async () => {
        const { rooms } = await withThreeModels();
        const unknown = { room: ROOM_ID, model: 4 };
        expect((await rooms.takeOff(unknown)).unwrapErr()).toEqual({ kind: "notFound" });
        expect((await rooms.hangBack(unknown)).unwrapErr()).toEqual({ kind: "notFound" });
    });
});

describe("the Models on a Wall", () => {
    test("oldest first are its Models in the order they were made, each with its Title and Statements but the failed ones", async () => {
        const { db, rooms } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.newModel(WALL);
        await rooms.newModel(WALL);
        db.writeBehindTheBack({ room: ROOM_ID, model: 2 }, (s) => ({
            ...s,
            model: applyChanges(s.model, [{ op: "set_title", title: "Pizza Delivery" }]),
        }));
        db.writeBehindTheBack({ room: ROOM_ID, model: 1 }, (s) => {
            let next = submit(submit(s, { id: "a", text: "a pizza gets ordered", modeler: "Ann" }), {
                id: "b",
                text: "it gets baked",
                modeler: "Ann",
            });
            next = startProcessing(next, "a");
            next = fail(next, "a", { kind: "statement", reason: "Claude is busy" });
            return submit(next, { id: "c", text: "it gets delivered", modeler: "Ann" });
        });

        const modelsOnWall = (await rooms.modelsOnWall(WALL, "oldestFirst")).unwrap();

        expect(modelsOnWall.map((m) => [m.number, m.version, m.model.title, m.statementCount])).toEqual([
            [1, 2, null, 2],
            [2, 2, "Pizza Delivery", 0],
        ]);
        const alphabetic = (await rooms.modelsOnWall(WALL, "alphabetic")).unwrap();
        expect(alphabetic.map((m) => m.number)).toEqual([2, 1]);
        const newestFirst = (await rooms.modelsOnWall(WALL, "newestFirst")).unwrap();
        expect(newestFirst.map((m) => m.number)).toEqual([2, 1]);
    });

    test("count a processed Statement, and carry each View's drawing without its SVG", async () => {
        const { db, rooms } = setUp();
        await rooms.create("Pizza Shop");
        const ref = (await rooms.newModel(WALL)).unwrap();
        await rooms.setApiKey(ROOM_ID, None, KEY);
        const models = modelService({
            transactions: db.transactions,
            changeProposer: fakeChangeProposer([
                Ok({
                    summary: "Added Pizza Ordered",
                    language: "en",
                    changes: [{ op: "add_element", id: "ordered", kind: "domain_event", label: "Pizza Ordered" }],
                }),
            ]).proposer,
            diagramRenderer: fakeDiagramRenderer(),
            newStatementId: () => "s",
        });
        await models.dictate(ref, "a pizza gets ordered", "Ann");
        await models.processModel(ref);
        expect((await rooms.modelsOnWall(WALL, "oldestFirst")).unwrap()[0]?.drawings.time).toEqual(None);

        await models.drawModel(ref, { lastAttempt: false });

        const [modelOnWall] = (await rooms.modelsOnWall(WALL, "oldestFirst")).unwrap();
        expect(modelOnWall?.statementCount).toBe(1);
        expect(modelOnWall?.drawings.time.unwrap()).toEqual({ hash: expect.any(String), error: null });
        expect(modelOnWall?.drawings.responsibility.unwrap()).toEqual({ hash: null, error: null });
    });

    describe("with counts", () => {
        /** The pizza Models, and empty ones, on Wall 1. */
        async function withPizzaModels() {
            const { db, rooms } = setUp();
            await rooms.create("Pizza Shop");
            for (let i = 0; i < DELIVERY; i++) await rooms.newModel(WALL);
            const write = (models = pizzaRoomWithDelivery()) => {
                for (const { number, model } of models) {
                    db.writeBehindTheBack({ room: ROOM_ID, model: number }, (s) => ({ ...s, model }));
                }
            };
            write();
            const counts = async (number: number) =>
                (await rooms.modelsOnWall(WALL, "oldestFirst", { withCounts: true }))
                    .unwrap()
                    .find((m) => m.number === number)?.counts;
            return { db, rooms, write, counts };
        }

        test("read the Room's Models with one query per poll, however many hang here", async () => {
            const { db } = await withPizzaModels();
            const queries: string[] = [];
            /** Notes the name of each query on its way through. */
            const counting = <T extends object>(repository: T): T =>
                new Proxy(repository, {
                    get(target, name, receiver) {
                        queries.push(String(name));
                        return Reflect.get(target, name, receiver);
                    },
                });
            const rooms = roomService({
                transactions: {
                    ...db.transactions,
                    read: (work) => db.transactions.read((r) => work({ ...r, models: counting(r.models) })),
                },
                newRoomId: () => ROOM_ID,
                changeProposer: fakeChangeProposer([]).proposer,
            });
            const onWall = (await rooms.modelsOnWall(WALL, "oldestFirst", { withCounts: true })).unwrap();
            expect(onWall.every((m) => m.counts)).toBe(true);
            expect(onWall.length).toBeGreaterThan(2);
            expect(queries).toEqual(["onWall", "inRoom"]);
        });

        test("say how many Components, Gaps and Hot Spots each Model has", async () => {
            const { rooms, counts } = await withPizzaModels();
            expect(await counts(ORDER)).toEqual({ components: 2, gaps: 2, hotSpots: 1 });
            expect(await counts(DELIVERY)).toEqual({ components: 0, gaps: 0, hotSpots: 0 });
            expect(await counts(1)).toEqual({ components: 0, gaps: 0, hotSpots: 0 });
            expect((await rooms.modelsOnWall(WALL, "oldestFirst")).unwrap()[0]).not.toHaveProperty("counts");
        });

        test("count what is undecided in an original, also when its Model is taken off", async () => {
            const { rooms, write, counts } = await withPizzaModels();
            await rooms.takeOff({ room: ROOM_ID, model: MENU });
            write(pizzaRoomWithDelivery({ menu: [{ op: "add_field", id: "new", of: "r1", name: "extras" }] }));
            expect(await counts(ORDER)).toEqual({ components: 2, gaps: 3, hotSpots: 1 });
            expect(await counts(MENU)).toBeUndefined();
        });
    });

    test("are none on a new Room's Wall", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.modelsOnWall(WALL, "oldestFirst")).unwrap()).toEqual([]);
    });
});

describe("the Bounded Contexts of a Room", () => {
    const listed = async (rooms: ReturnType<typeof setUp>["rooms"], room = ROOM_ID) =>
        (await rooms.boundedContexts(room)).unwrap();
    /** A Room with the Bounded Contexts "Default context" and, under number 2, "Warehouse", and with one Model. */
    async function withWarehouse() {
        const setup = setUp();
        await setup.rooms.create("Pizza Shop");
        await setup.rooms.newModel(WALL);
        const warehouse = (await setup.rooms.addBoundedContext(ROOM_ID, " Warehouse ")).unwrap();
        return { ...setup, warehouse, ref: { room: ROOM_ID, model: 1 } };
    }

    test("start with the Default context, to which a new Model belongs", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect(await listed(rooms)).toEqual([{ number: 1, name: "Default context", modelCount: 0 }]);
        await rooms.newModel(WALL);
        expect(await listed(rooms)).toEqual([{ number: 1, name: "Default context", modelCount: 1 }]);
    });

    test("come with the Room and with their Models, those taken off too", async () => {
        const { rooms, ref } = await withWarehouse();
        await rooms.newModel(WALL);
        await rooms.chooseBoundedContext(ref, 2);
        await rooms.takeOff(ref);
        const { room, boundedContexts } = (await rooms.boundedContextsWithModels(ROOM_ID)).unwrap();
        expect(room.name).toBe("Pizza Shop");
        expect(boundedContexts.map((b) => [b.name, b.models])).toEqual([
            ["Default context", [{ number: 2, title: null, takenOff: false }]],
            ["Warehouse", [{ number: 1, title: null, takenOff: true }]],
        ]);
    });

    test("aren't found with a Room that doesn't exist", async () => {
        expect((await setUp().rooms.boundedContextsWithModels(ROOM_ID)).unwrapErr()).toEqual({ kind: "notFound" });
    });

    test("can be added, under a number never used before", async () => {
        const { rooms, warehouse } = await withWarehouse();
        expect(warehouse).toEqual({ room: ROOM_ID, boundedContext: 2 });
        await rooms.removeBoundedContext(warehouse);
        expect((await rooms.addBoundedContext(ROOM_ID, "Ordering")).unwrap().boundedContext).toBe(3);
        expect(await listed(rooms)).toEqual([
            { number: 1, name: "Default context", modelCount: 1 },
            { number: 3, name: "Ordering", modelCount: 0 },
        ]);
    });

    test("can be renamed, the Default context too", async () => {
        const { rooms } = await withWarehouse();
        (await rooms.renameBoundedContext({ room: ROOM_ID, boundedContext: 1 }, " Ordering ")).unwrap();
        expect((await listed(rooms)).map((b) => b.name)).toEqual(["Ordering", "Warehouse"]);
    });

    test("keep their names when a new one is refused", async () => {
        const { rooms, warehouse } = await withWarehouse();
        const taken = { kind: "invalidBoundedContextName", reason: "taken" } as const;
        expect((await rooms.addBoundedContext(ROOM_ID, "WAREHOUSE")).unwrapErr()).toEqual(taken);
        expect((await rooms.renameBoundedContext(warehouse, "default context")).unwrapErr()).toEqual(taken);
        expect((await listed(rooms)).map((b) => b.name)).toEqual(["Default context", "Warehouse"]);
    });

    test("can't be removed while a Model belongs to them, also one that is taken off", async () => {
        const { rooms, ref, warehouse } = await withWarehouse();
        (await rooms.chooseBoundedContext(ref, 2)).unwrap();
        await rooms.takeOff(ref);
        expect((await rooms.removeBoundedContext(warehouse)).unwrapErr()).toEqual({
            kind: "notRemovable",
            reason: "hasModels",
        });
        expect((await listed(rooms)).map((b) => b.modelCount)).toEqual([0, 1]);
    });

    test("can be removed down to the last one; a new Model then belongs to the lowest number that is left", async () => {
        const { rooms, ref, warehouse } = await withWarehouse();
        (await rooms.chooseBoundedContext(ref, 2)).unwrap();
        (await rooms.removeBoundedContext({ room: ROOM_ID, boundedContext: 1 })).unwrap();
        expect((await rooms.removeBoundedContext(warehouse)).unwrapErr()).toEqual({
            kind: "notRemovable",
            reason: "last",
        });
        await rooms.newModel(WALL);
        expect(await listed(rooms)).toEqual([{ number: 2, name: "Warehouse", modelCount: 2 }]);
    });

    test("that another Modeler has removed can't be renamed, removed or chosen", async () => {
        const { rooms, ref, warehouse } = await withWarehouse();
        await rooms.removeBoundedContext(warehouse);
        const none = { kind: "noBoundedContext" } as const;
        expect((await rooms.renameBoundedContext(warehouse, "Stock")).unwrapErr()).toEqual(none);
        expect((await rooms.removeBoundedContext(warehouse)).unwrapErr()).toEqual(none);
        expect((await rooms.chooseBoundedContext(ref, 2)).unwrapErr()).toEqual(none);
    });

    test("of an unknown Room are not found", async () => {
        const { rooms } = setUp();
        const nowhere = { room: ROOM_ID, boundedContext: 1 };
        const notFound = { kind: "notFound" } as const;
        expect((await rooms.addBoundedContext(ROOM_ID, "Warehouse")).unwrapErr()).toEqual(notFound);
        expect((await rooms.renameBoundedContext(nowhere, "Warehouse")).unwrapErr()).toEqual(notFound);
        expect((await rooms.removeBoundedContext(nowhere)).unwrapErr()).toEqual(notFound);
        expect((await rooms.chooseBoundedContext({ room: ROOM_ID, model: 1 }, 1)).unwrapErr()).toEqual(notFound);
    });

    describe("divided into Modules", () => {
        const modules = async (rooms: ReturnType<typeof setUp>["rooms"]) =>
            (await listed(rooms)).map((b) => b.modules?.map((m) => [m.number, m.name]));

        test("keep each under a number never used before in the Room", async () => {
            const { rooms, warehouse } = await withWarehouse();
            const storage = (await rooms.addModule(warehouse, " Storage ")).unwrap();
            expect(storage).toEqual({ ...warehouse, module: 1 });
            // The names are unique only within one Bounded Context.
            await rooms.addModule({ room: ROOM_ID, boundedContext: 1 }, "Storage");
            await rooms.addModule(warehouse, "Inbound");
            expect(await modules(rooms)).toEqual([
                [[2, "Storage"]],
                [
                    [1, "Storage"],
                    [3, "Inbound"],
                ],
            ]);
            (await rooms.removeModule({ ...warehouse, module: 3 })).unwrap();
            (await rooms.addModule(warehouse, "Outbound")).unwrap();
            (await rooms.renameModule(storage, "Shelves")).unwrap();
            (await rooms.renameBoundedContext(warehouse, "Lager")).unwrap();
            expect((await modules(rooms))[1]).toEqual([
                [1, "Shelves"],
                [4, "Outbound"],
            ]);
        });

        test("keep their names when a new one is refused", async () => {
            const { rooms, warehouse } = await withWarehouse();
            const storage = (await rooms.addModule(warehouse, "Storage")).unwrap();
            await rooms.addModule(warehouse, "Inbound");
            const refused = (reason: string) => ({ kind: "invalidModuleName", reason }) as never;
            expect((await rooms.addModule(warehouse, "STORAGE")).unwrapErr()).toEqual(refused("taken"));
            expect((await rooms.addModule(warehouse, " ")).unwrapErr()).toEqual(refused("empty"));
            expect((await rooms.renameModule(storage, "x".repeat(81))).unwrapErr()).toEqual(refused("tooLong"));
            expect((await modules(rooms))[1]!.map(([, name]) => name)).toEqual(["Storage", "Inbound"]);
        });

        test("say if the Module or the Bounded Context is gone", async () => {
            const { rooms, warehouse } = await withWarehouse();
            const storage = (await rooms.addModule(warehouse, "Storage")).unwrap();
            const elsewhere = { ...storage, boundedContext: 1 };
            for (const gone of [{ ...storage, module: 9 }, elsewhere]) {
                expect((await rooms.renameModule(gone, "Shelves")).unwrapErr()).toEqual({ kind: "noModule" });
                expect((await rooms.removeModule(gone)).unwrapErr()).toEqual({ kind: "noModule" });
            }
            (await rooms.removeBoundedContext(warehouse)).unwrap();
            expect((await rooms.addModule(warehouse, "Inbound")).unwrapErr()).toEqual({ kind: "noBoundedContext" });
            expect((await rooms.removeModule(storage)).unwrapErr()).toEqual({ kind: "noBoundedContext" });
        });
    });

    describe("chosen for a Model", () => {
        test("can be changed again, and leave its version and its drawings as they are", async () => {
            const { db, rooms, ref } = await withWarehouse();
            const before = db.model(ref)!;
            (await rooms.chooseBoundedContext(ref, 2)).unwrap();
            expect(db.model(ref)).toEqual({ ...before, boundedContext: 2 });
            (await rooms.chooseBoundedContext(ref, 1)).unwrap();
            expect(db.model(ref)).toEqual(before);
            expect(db.fired).toEqual([]);
        });

        test("have both Models drawn again if a Component can no longer use its original (#133)", async () => {
            const { db, rooms, ref } = await withWarehouse();
            const other = (await rooms.newModel(WALL)).unwrap();
            const stock: Change = { op: "add_element", id: "stock", kind: "component", label: "Stock Item" };
            db.writeBehindTheBack(ref, (state) => ({ ...state, model: applyChanges(state.model, [stock]) }));
            db.writeBehindTheBack(other, (state) => {
                const model = applyChanges(state.model, [stock]);
                const reference = { model: ref.model, element: "stock" };
                return { ...state, model: { ...model, elements: model.elements.map((e) => ({ ...e, reference })) } };
            });
            db.fired.length = 0;
            (await rooms.chooseBoundedContext(ref, 2)).unwrap();
            expect(db.fired).toEqual([{ name: "fireOriginalChanged", ref: other }]);
            // Now both are described here, because the reference is gone.
            db.writeBehindTheBack(other, (state) => ({
                ...state,
                model: { ...state.model, elements: state.model.elements.map(({ reference: _, ...e }) => e) },
            }));
            db.fired.length = 0;
            (await rooms.chooseBoundedContext(ref, 1)).unwrap();
            expect(db.fired.map(({ ref }) => (ref as ModelRef).model).toSorted()).toEqual([ref.model, other.model]);
        });

        test("have a Model drawn again that has a System of this name, also when it is renamed", async () => {
            const { db, rooms, ref } = await withWarehouse();
            const other = (await rooms.newModel(WALL)).unwrap();
            db.writeBehindTheBack(ref, (state) => ({
                ...state,
                model: applyChanges(state.model, [
                    { op: "add_element", id: "order", kind: "component", label: "Order" },
                    { op: "add_element", id: "reserve", kind: "command", label: "Reserve Stock" },
                    { op: "add_element", id: "warehouse", kind: "system", label: "Warehouse" },
                    { op: "add_link", from: "reserve", to: "warehouse" },
                ]),
            }));
            const gaps = async () => {
                const wall = (await rooms.modelsOnWall(WALL, "oldestFirst", { withCounts: true })).unwrap();
                return wall.find((m) => m.number === ref.model)!.counts!.gaps;
            };
            const firedBy = async (change: () => Promise<unknown>) => {
                const before = db.fired.length;
                await change();
                return db.fired.slice(before);
            };
            const drawn = [{ name: "fireOriginalChanged", ref }];
            const before = await gaps();

            // The Bounded Context has no Model until now.
            expect(await firedBy(async () => rooms.chooseBoundedContext(other, 2))).toEqual(drawn as typeof db.fired);
            expect(await gaps()).toBe(before + 1);
            const models = modelService({
                transactions: db.transactions,
                changeProposer: fakeChangeProposer([]).proposer,
                diagramRenderer: fakeDiagramRenderer(),
                newStatementId: () => "s1",
            });
            const { elements } = (await models.read(ref)).unwrap().state.model;
            expect(elements.find((e) => e.id === "warehouse")).toMatchObject({ boundedContext: { number: 2 } });
            // It is never stored.
            expect(JSON.stringify(db.model(ref)!.state)).not.toContain("boundedContext");
            const warehouse = { room: ROOM_ID, boundedContext: 2 };
            const renamed = await firedBy(async () => rooms.renameBoundedContext(warehouse, "Stock"));
            expect(renamed).toEqual(drawn as typeof db.fired);
            expect(await gaps()).toBe(before);
            expect(await firedBy(async () => rooms.renameBoundedContext(warehouse, "Storage"))).toEqual([]);
        });

        describe("that others refer to", () => {
            /** Model 1 has the Command "Reserve", to which Model 2 refers. Model 3 refers to nothing. */
            async function withReference() {
                const setup = await withWarehouse();
                const { db, rooms, ref } = setup;
                await rooms.newModel(WALL);
                await rooms.newModel(WALL);
                const add: Change = { op: "add_element", id: "c", kind: "command", label: "Reserve" };
                const refer: Change = { op: "set_reference", id: "c", model: 1, original: "c" };
                const proposal = (...changes: Change[]) => Ok({ summary: "Added Reserve", language: "en", changes });
                const models = modelService({
                    transactions: db.transactions,
                    changeProposer: fakeChangeProposer([proposal(add), proposal(add, refer)]).proposer,
                    diagramRenderer: fakeDiagramRenderer(),
                    newStatementId: () => "s1",
                });
                await rooms.setApiKey(ROOM_ID, None, "sk-test");
                const referring = { ...ref, model: 2 };
                for (const model of [ref, referring]) {
                    await models.dictate(model, "reserve", "Ann");
                    await models.processModel(model);
                }
                db.fired.length = 0;
                const drawn = async () => {
                    (await models.drawModel(referring, { lastAttempt: true })).unwrap();
                    return (await models.drawing(referring, "time")).unwrap().unwrap();
                };
                return { ...setup, referring, drawn };
            }
            const drawAgain = (ref: ModelRef) => ({ name: "fireOriginalChanged" as const, ref });

            test("have these drawn again when they are chosen or renamed, without a new version", async () => {
                const { db, rooms, ref, referring, warehouse, drawn } = await withReference();
                const before = structuredClone(db.model(referring));
                const first = await drawn();
                (await rooms.chooseBoundedContext(ref, 2)).unwrap();
                expect(db.fired).toEqual([drawAgain(referring)]);
                const chosen = await drawn();
                expect(chosen.hash).not.toBe(first.hash);

                db.fired.length = 0;
                (await rooms.renameBoundedContext(warehouse, "Stock")).unwrap();
                expect(db.fired).toEqual([drawAgain(referring)]);
                const renamed = await drawn();
                expect(renamed.hash).not.toBe(chosen.hash);
                expect(renamed.version).toBe(first.version);
                expect(db.model(referring)).toEqual(before);
            });

            test("have the Model itself drawn again if it is the one that refers", async () => {
                const { db, rooms, referring } = await withReference();
                (await rooms.chooseBoundedContext(referring, 2)).unwrap();
                expect(db.fired).toEqual([drawAgain(referring)]);
            });

            test("have nothing drawn again if no drawing shows the difference", async () => {
                const { db, rooms, ref, warehouse } = await withReference();
                (await rooms.chooseBoundedContext(ref, 1)).unwrap();
                (await rooms.renameBoundedContext({ ...warehouse, boundedContext: 1 }, "Ordering")).unwrap();
                (await rooms.renameBoundedContext(warehouse, "Stock")).unwrap();
                expect(db.fired).toEqual([]);
            });
        });

        test("stay when the Model is taken off and hung back, and after Undo", async () => {
            const { db, rooms, ref } = await withWarehouse();
            const models = modelService({
                transactions: db.transactions,
                changeProposer: fakeChangeProposer([
                    Ok({ summary: "Set the Title", language: "en", changes: [{ op: "set_title", title: "Stock" }] }),
                ]).proposer,
                diagramRenderer: fakeDiagramRenderer(),
                newStatementId: () => "s1",
            });
            await rooms.setApiKey(ROOM_ID, None, "sk-test");
            await models.dictate(ref, "this is about the stock", "Ann");
            await models.processModel(ref);
            (await rooms.chooseBoundedContext(ref, 2)).unwrap();

            await rooms.takeOff(ref);
            expect(db.model(ref)!.boundedContext).toBe(2);
            await rooms.hangBack(ref);
            expect(db.model(ref)!.boundedContext).toBe(2);
            expect((await models.undo(ref)).unwrap()).toMatchObject({
                boundedContext: 2,
                state: { model: { title: null } },
            });
        });

        test("are never those of another Room", async () => {
            const db = fakeDatabase();
            const ids = [ROOM_ID, "ZyXwVuTsRqPoNmLkJi-_09"];
            const rooms = roomService({
                transactions: db.transactions,
                newRoomId: () => ids.shift()!,
                changeProposer: fakeChangeProposer([]).proposer,
            });
            const mine = (await rooms.create("Pizza Shop")).unwrap();
            const other = (await rooms.create("Cinema")).unwrap();
            const ref = (await rooms.newModel(mine)).unwrap();
            const elsewhere = (await rooms.addBoundedContext(other.room, "Tickets")).unwrap();

            expect((await rooms.chooseBoundedContext(ref, elsewhere.boundedContext)).unwrapErr()).toEqual({
                kind: "noBoundedContext",
            });
            expect(db.model(ref)!.boundedContext).toBe(1);
            expect((await listed(rooms, other.room)).map((b) => b.modelCount)).toEqual([0, 0]);
        });
    });
});

describe("moving state.json into First Room Ever", () => {
    const MODEL_1 = { room: ROOM_ID, model: 1 };
    const PIZZA_SHOP = { ...emptyModel(), title: "Pizza Shop" };
    const done = {
        id: "a",
        text: "a pizza gets ordered",
        status: "done" as const,
        summary: "Added Pizza Ordered",
        error: null,
        modelBefore: emptyModel(),
    };

    test("hangs the State as Model 1 on Wall 1 of a new Room, and fires modelChanged", async () => {
        const { db, rooms } = setUp();
        const file = { model: PIZZA_SHOP, statements: [done], beforeNew: { model: emptyModel(), statements: [] } };

        expect((await rooms.importFirstRoom(file)).unwrap()).toEqual({ room: ROOM_ID, moved: true });

        expect(db.room(ROOM_ID)?.name).toBe("First Room Ever");
        expect((await rooms.wall(WALL)).unwrap().wall.name).toBe("default");
        expect(db.model(MODEL_1)).toMatchObject({
            wall: 1,
            state: { model: PIZZA_SHOP, statements: [{ ...done, modeler: "Unknown" }] },
        });
        expect(db.fired).toEqual([{ name: "fireModelChanged", ref: MODEL_1 }]);
    });

    test("queues a Statement that was being processed again, and fires statementDictated", async () => {
        const { db, rooms } = setUp();
        const processing = { ...done, id: "b", status: "processing" as const, summary: null, modelBefore: null };

        await rooms.importFirstRoom({ model: PIZZA_SHOP, statements: [done, processing] });

        expect(db.model(MODEL_1)?.state.statements.map((s) => s.status)).toEqual(["done", "pending"]);
        expect(db.fired).toEqual([
            { name: "fireModelChanged", ref: MODEL_1 },
            { name: "fireStatementDictated", ref: MODEL_1 },
        ]);
    });

    test("a second time changes nothing and gives the Room it was moved into", async () => {
        const db = fakeDatabase();
        let made = 0;
        const rooms = roomService({
            transactions: db.transactions,
            newRoomId: () => `room${++made}`,
            changeProposer: fakeChangeProposer([]).proposer,
        });
        await rooms.importFirstRoom({ model: PIZZA_SHOP, statements: [done] });

        const again = await rooms.importFirstRoom({ model: emptyModel(), statements: [] });

        expect(again.unwrap()).toEqual({ room: "room1", moved: false });
        expect(db.room("room2")).toBeUndefined();
        expect(db.model({ room: "room1", model: 1 })?.state.model).toEqual(PIZZA_SHOP);
        expect(db.fired).toHaveLength(1);
    });
});

const KEY = `sk-ant-api03-R2D${"x".repeat(84)}igAA`;
const OTHER_KEY = `sk-ant-api03-Zz9${"y".repeat(84)}k0Ok`;
const REFUSED = { kind: "apiKeyRefused" } as const;

describe("setting the API Key", () => {
    test("checks it with Claude, keeps it, and shows only its hint; pasting it is its first use", async () => {
        const { db, rooms, proposer } = setUp();
        await rooms.create("Pizza Shop");
        const room = (await rooms.setApiKey(ROOM_ID, None, `  ${KEY}\n`)).unwrap();
        expect(proposer.checked).toEqual([KEY]);
        expect(room.apiKey.hint).toBe("sk-ant-api03-R2D…igAA");
        expect((await rooms.read(ROOM_ID)).unwrap().apiKey.hint).toBe("sk-ant-api03-R2D…igAA");
        expect(db.apiKey(ROOM_ID)).toEqual({ key: KEY, lastUsedAt: new Date(Date.UTC(2026, 11, 8, 10, 0)) });
    });

    test("a key Claude refuses is not kept, and the old key stays", async () => {
        const { db, rooms, proposer } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.setApiKey(ROOM_ID, None, KEY);
        proposer.answerChecks(Err(REFUSED));
        expect((await rooms.setApiKey(ROOM_ID, None, OTHER_KEY)).unwrapErr()).toEqual(REFUSED);
        expect(db.apiKey(ROOM_ID)?.key).toBe(KEY);
        expect((await rooms.read(ROOM_ID)).unwrap().apiKey.hint).toBe("sk-ant-api03-R2D…igAA");
    });

    test("an empty paste is refused without asking Claude", async () => {
        const { rooms, proposer } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.setApiKey(ROOM_ID, None, " \n")).unwrapErr()).toEqual({
            kind: "invalidApiKey",
            reason: "empty",
        });
        expect(proposer.checked).toEqual([]);
    });

    test("of an unknown Room is not found, without asking Claude", async () => {
        const { rooms, proposer } = setUp();
        expect((await rooms.setApiKey(ROOM_ID, None, KEY)).unwrapErr()).toEqual({ kind: "notFound" });
        expect(proposer.checked).toEqual([]);
    });

    test("forgets that Claude refused the old key", async () => {
        const { db, rooms } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.setApiKey(ROOM_ID, None, KEY);
        await db.transactions.run(({ apiKeys }) =>
            Ok(null)
                .toAsyncResult()
                .map(() => apiKeys.markRefused(ROOM_ID, KEY)),
        );
        expect(db.room(ROOM_ID)?.apiKey.refused).toBe(true);
        expect((await rooms.setApiKey(ROOM_ID, None, OTHER_KEY)).unwrap().apiKey.refused).toBe(false);
        expect(db.room(ROOM_ID)?.apiKey.refused).toBe(false);
    });

    describe("lets every Model of the Room that failed on its key go on by itself", () => {
        /** Model `number` with Statements "a" and "b", "a" failed with `failure`. */
        const failedOn = (failure: Failure) => (s: State) => {
            const queued = submit(submit(s, { id: "a", text: "a", modeler: "Ann" }), {
                id: "b",
                text: "b",
                modeler: "Ann",
            });
            return fail(startProcessing(queued, "a"), "a", failure);
        };
        const statuses = (db: ReturnType<typeof fakeDatabase>, model: number) =>
            db.model({ room: ROOM_ID, model })!.state.statements.map((s) => s.status);

        test("on a Wall or taken off, firing statementRetried for each; a Model that failed otherwise stays stopped", async () => {
            const { db, rooms } = setUp();
            await rooms.create("Pizza Shop");
            for (let i = 0; i < 5; i++) await rooms.newModel(WALL);
            await rooms.takeOff({ room: ROOM_ID, model: 3 });
            db.writeBehindTheBack({ room: ROOM_ID, model: 1 }, failedOn({ kind: "noApiKey", deletedAt: null }));
            db.writeBehindTheBack({ room: ROOM_ID, model: 2 }, failedOn({ kind: "apiKeyRefused", hint: "x" }));
            db.writeBehindTheBack({ room: ROOM_ID, model: 3 }, failedOn({ kind: "outOfCredit", tierSpendCap: true }));
            db.writeBehindTheBack({ room: ROOM_ID, model: 4 }, failedOn({ kind: "claudeBusy" }));
            db.writeBehindTheBack({ room: ROOM_ID, model: 5 }, failedOn({ kind: "statement", reason: "no" }));

            await rooms.setApiKey(ROOM_ID, None, KEY);

            expect([1, 2, 3, 4, 5].map((m) => statuses(db, m))).toEqual([
                ["pending", "pending"],
                ["pending", "pending"],
                ["pending", "pending"],
                ["failed", "pending"],
                ["failed", "pending"],
            ]);
            const [retried, waiting] = db.model({ room: ROOM_ID, model: 1 })!.state.statements;
            expect(retried?.since).toBeInstanceOf(Date);
            expect(waiting?.since).toEqual(retried!.since);
            expect(db.fired).toEqual(
                [1, 2, 3].map((model) => ({ name: "fireStatementRetried", ref: { room: ROOM_ID, model } })),
            );
        });

        test("not when Claude refuses the new key", async () => {
            const { db, rooms, proposer } = setUp();
            await rooms.create("Pizza Shop");
            await rooms.newModel(WALL);
            db.writeBehindTheBack({ room: ROOM_ID, model: 1 }, failedOn({ kind: "noApiKey", deletedAt: null }));
            proposer.answerChecks(Err(REFUSED));
            await rooms.setApiKey(ROOM_ID, None, KEY);
            expect(statuses(db, 1)).toEqual(["failed", "pending"]);
            expect(db.fired).toEqual([]);
        });

        test("when another write to a Model came first, reads it again and still retries it", async () => {
            const { db, rooms } = setUp();
            await rooms.create("Pizza Shop");
            await rooms.newModel(WALL);
            const ref = { room: ROOM_ID, model: 1 };
            db.writeBehindTheBack(ref, failedOn({ kind: "noApiKey", deletedAt: null }));
            let once = true;
            db.beforeEachSave(() => {
                if (!once) return;
                once = false;
                db.writeBehindTheBack(ref, (s) => submit(s, { id: "c", text: "c", modeler: "Bea" }));
            });
            await rooms.setApiKey(ROOM_ID, None, KEY);
            expect(statuses(db, 1)).toEqual(["pending", "pending", "pending"]);
            expect(db.apiKey(ROOM_ID)?.key).toBe(KEY);
        });
    });
});

describe("removing the API Key", () => {
    test("forgets the key and its hint", async () => {
        const { db, rooms } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.setApiKey(ROOM_ID, None, KEY);
        expect((await rooms.removeApiKey(ROOM_ID)).unwrap().apiKey.hint).toBeNull();
        expect(db.apiKey(ROOM_ID)).toBeUndefined();
        expect((await rooms.read(ROOM_ID)).unwrap()).toMatchObject({ apiKey: { hint: null, deletedAt: null } });
    });

    test("of an unknown Room is not found", async () => {
        const { rooms } = setUp();
        expect((await rooms.removeApiKey(ROOM_ID)).unwrapErr()).toEqual({ kind: "notFound" });
    });
});

describe("deleting API Keys unused for 30 days", () => {
    // setUp's clock: the key is pasted, and so last used, at 10:00 on 8 December 2026.
    const pasted = Date.UTC(2026, 11, 8, 10, 0);
    const days30 = 30 * 24 * 60 * 60 * 1000;

    test("keeps a key used a moment less than 30 days ago", async () => {
        const { db, rooms } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.setApiKey(ROOM_ID, None, KEY);
        expect((await rooms.deleteUnusedApiKeys(new Date(pasted + days30 - 1000))).unwrap()).toEqual([]);
        expect(db.apiKey(ROOM_ID)?.key).toBe(KEY);
    });

    test("deletes a key unused for a moment more than 30 days, and records when", async () => {
        const { db, rooms } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.setApiKey(ROOM_ID, None, KEY);
        const now = new Date(pasted + days30 + 1000);
        expect((await rooms.deleteUnusedApiKeys(now)).unwrap()).toEqual([ROOM_ID]);
        expect(db.apiKey(ROOM_ID)).toBeUndefined();
        expect((await rooms.read(ROOM_ID)).unwrap()).toMatchObject({ apiKey: { hint: null, deletedAt: now } });
    });

    test("a new key pasted after that forgets that the old one was deleted", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        await rooms.setApiKey(ROOM_ID, None, KEY);
        await rooms.deleteUnusedApiKeys(new Date(pasted + 2 * days30));
        await rooms.setApiKey(ROOM_ID, None, OTHER_KEY);
        expect((await rooms.read(ROOM_ID)).unwrap()).toMatchObject({
            apiKey: { hint: "sk-ant-api03-Zz9…k0Ok", deletedAt: null, refused: false },
        });
    });
});
