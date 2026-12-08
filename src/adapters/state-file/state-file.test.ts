import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { None, Some } from "ts-results-es";
import { fakeChangeProposer, fakeDatabase } from "../../application/fakes";
import { roomService } from "../../application/room-service";
import { emptyModel } from "../../domain/model";
import { moveStateFile } from "./state-file";

const ROOM_ID = "AbCdEfGhIjKlMnOpQr-_09";
const PIZZA_SHOP = { ...emptyModel(), title: "Pizza Shop" };

let dataDir: string;
beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "dictastorm-"));
});
afterEach(() => rm(dataDir, { recursive: true }));

function setUp() {
    const db = fakeDatabase();
    let made = 0;
    const rooms = roomService({
        transactions: db.transactions,
        newRoomId: () => (made++ ? "another" : ROOM_ID),
        changeProposer: fakeChangeProposer([]).proposer,
    });
    return { db, rooms };
}

describe("moving state.json on start-up", () => {
    test("hangs its State in First Room Ever, keeps the file under the Room's ID and gives the Room", async () => {
        const { db, rooms } = setUp();
        await Bun.write(join(dataDir, "state.json"), JSON.stringify({ model: PIZZA_SHOP, statements: [] }));

        expect(await moveStateFile(dataDir, rooms)).toEqual(Some(ROOM_ID));

        expect(db.model({ room: ROOM_ID, model: 1 })?.state.model).toEqual(PIZZA_SHOP);
        expect(await readdir(dataDir)).toEqual([`state.json.moved-to-${ROOM_ID}`]);
    });

    test("a second time finds no state.json and changes nothing", async () => {
        const { db, rooms } = setUp();
        await Bun.write(join(dataDir, "state.json"), JSON.stringify({ model: PIZZA_SHOP, statements: [] }));
        await moveStateFile(dataDir, rooms);

        expect(await moveStateFile(dataDir, rooms)).toEqual(None);

        expect(db.room("another")).toBeUndefined();
        expect(await readdir(dataDir)).toEqual([`state.json.moved-to-${ROOM_ID}`]);
    });

    test("moved by a process that stopped before renaming it, is renamed without a second Room", async () => {
        const { db, rooms } = setUp();
        await rooms.importFirstRoom({ model: PIZZA_SHOP, statements: [] });
        await Bun.write(join(dataDir, "state.json"), JSON.stringify({ model: emptyModel(), statements: [] }));

        expect(await moveStateFile(dataDir, rooms)).toEqual(Some(ROOM_ID));

        expect(db.room("another")).toBeUndefined();
        expect(db.model({ room: ROOM_ID, model: 1 })?.state.model).toEqual(PIZZA_SHOP);
        expect(await readdir(dataDir)).toEqual([`state.json.moved-to-${ROOM_ID}`]);
    });
});
