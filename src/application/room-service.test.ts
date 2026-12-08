import { describe, expect, test } from "bun:test";
import { None, Ok } from "ts-results-es";
import { applyChanges } from "../domain/model";
import { emptyState, fail, startProcessing, submit } from "../domain/state";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "./fakes";
import { modelService } from "./model-service";
import { roomService } from "./room-service";

const ROOM_ID = "AbCdEfGhIjKlMnOpQr-_09";
const WALL = { room: ROOM_ID, wall: 1 };

function setUp() {
    const db = fakeDatabase();
    let minutes = 0;
    /** Each call is one minute later than the one before. */
    const now = () => new Date(Date.UTC(2026, 11, 8, 10, minutes++));
    const rooms = roomService({ transactions: db.transactions, newRoomId: () => ROOM_ID, now });
    return { db, rooms };
}

/** The numbers of the Models hanging on Wall 1, as the Wall shows them. */
async function hangingOnWall(db: ReturnType<typeof fakeDatabase>) {
    const rooms = roomService({ transactions: db.transactions, newRoomId: () => ROOM_ID });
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
            room: { id: ROOM_ID, name: "Pizza Shop", nextWall: 2, nextModel: 1 },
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
            next = fail(next, "a", "Claude is busy");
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
            hostApiKey: "sk-host",
        });
        await models.dictate(ref, "a pizza gets ordered", "Ann");
        await models.processModel(ref);
        expect((await rooms.modelsOnWall(WALL, "oldestFirst")).unwrap()[0]?.drawings.time).toEqual(None);

        await models.drawModel(ref, { lastAttempt: false });

        const [modelOnWall] = (await rooms.modelsOnWall(WALL, "oldestFirst")).unwrap();
        const version = db.model(ref)!.version;
        expect(modelOnWall?.statementCount).toBe(1);
        expect(modelOnWall?.drawings.time.unwrap()).toEqual({ version, hasSvg: true, error: null });
        expect(modelOnWall?.drawings.responsibility.unwrap()).toEqual({ version, hasSvg: false, error: null });
    });

    test("are none on a new Room's Wall", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.modelsOnWall(WALL, "oldestFirst")).unwrap()).toEqual([]);
    });
});
