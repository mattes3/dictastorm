import { describe, expect, test } from "bun:test";
import { emptyState } from "../domain/state";
import { fakeDatabase } from "./fakes";
import { roomService } from "./room-service";

const ROOM_ID = "AbCdEfGhIjKlMnOpQr-_09";

function setUp() {
    const db = fakeDatabase();
    const rooms = roomService({ transactions: db.transactions, newRoomId: () => ROOM_ID });
    return { db, rooms };
}

describe("creating a Room", () => {
    test("keeps its trimmed name and hangs an empty Model 1 on Wall 1", async () => {
        const { db, rooms } = setUp();
        const created = (await rooms.create("  Pizza Shop ")).unwrap();
        expect(created).toEqual({ room: ROOM_ID, model: 1 });
        expect(db.room(ROOM_ID)?.name).toBe("Pizza Shop");
        expect(db.model({ room: ROOM_ID, model: 1 })).toMatchObject({ wall: 1, state: emptyState(), version: 1 });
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
        db.writeBehindTheBack({ room: ROOM_ID, model: 1 }, (s) => ({ ...s, model: { ...s.model, title: "Kept" } }));

        expect((await rooms.newModel(ROOM_ID, 1)).unwrap()).toEqual({ room: ROOM_ID, model: 2 });
        expect((await rooms.newModel(ROOM_ID, 1)).unwrap()).toEqual({ room: ROOM_ID, model: 3 });
        expect(db.model({ room: ROOM_ID, model: 2 })).toMatchObject({ wall: 1, state: emptyState() });
        expect(db.model({ room: ROOM_ID, model: 1 })?.state.model.title).toBe("Kept");
    });

    test("on an unknown Room or Wall is not found", async () => {
        const { rooms } = setUp();
        await rooms.create("Pizza Shop");
        expect((await rooms.newModel(ROOM_ID, 2)).unwrapErr()).toEqual({ kind: "notFound" });
        expect((await rooms.newModel("BbCdEfGhIjKlMnOpQr-_09", 1)).unwrapErr()).toEqual({ kind: "notFound" });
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
