import { describe, expect, test } from "bun:test";
import { emptyState } from "../domain/state";
import { fakeDatabase } from "./fakes";
import { roomService } from "./room-service";

const ROOM_ID = "AbCdEfGhIjKlMnOpQr-_09";
const WALL = { room: ROOM_ID, wall: 1 };

function setUp() {
    const db = fakeDatabase();
    const rooms = roomService({ transactions: db.transactions, newRoomId: () => ROOM_ID });
    return { db, rooms };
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
