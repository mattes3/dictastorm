import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { None, Some } from "ts-results-es";
import { adminService } from "../../application/admin-service";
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

    test("still gives the Room when the file can't be renamed, and the log says so without the Room's ID", async () => {
        const { rooms } = setUp();
        const path = join(dataDir, "state.json");
        await Bun.write(path, JSON.stringify({ model: PIZZA_SHOP, statements: [] }));
        // A folder stands where the file would go.
        await Bun.write(join(dataDir, `state.json.moved-to-${ROOM_ID}`, "x"), "x");
        const warn = spyOn(console, "warn").mockImplementation(() => {});
        try {
            expect(await moveStateFile(dataDir, rooms)).toEqual(Some(ROOM_ID));
            expect(warn.mock.calls).toHaveLength(1);
            expect(warn.mock.calls[0]![0]).toStartWith(`${path} was moved into First Room Ever, but can't be renamed`);
            expect(Bun.inspect(warn.mock.calls)).not.toContain(ROOM_ID);
        } finally {
            warn.mockRestore();
        }
    });

    test("a second time finds no state.json and changes nothing", async () => {
        const { db, rooms } = setUp();
        await Bun.write(join(dataDir, "state.json"), JSON.stringify({ model: PIZZA_SHOP, statements: [] }));
        await moveStateFile(dataDir, rooms);

        expect(await moveStateFile(dataDir, rooms)).toEqual(None);

        expect(db.room("another")).toBeUndefined();
        expect(await readdir(dataDir)).toEqual([`state.json.moved-to-${ROOM_ID}`]);
    });

    test("showing up after First Room Ever exists, stays where it is, and the log says it was not imported", async () => {
        const { db, rooms } = setUp();
        await rooms.importFirstRoom({ model: PIZZA_SHOP, statements: [] });
        await Bun.write(join(dataDir, "state.json"), JSON.stringify({ model: emptyModel(), statements: [] }));
        const warn = spyOn(console, "warn").mockImplementation(() => {});
        try {
            expect(await moveStateFile(dataDir, rooms)).toEqual(None);

            expect(warn.mock.calls).toEqual([
                [
                    `${join(dataDir, "state.json")} was not imported, because First Room Ever already exists. ` +
                        "It stays where it is.",
                ],
            ]);
        } finally {
            warn.mockRestore();
        }
        expect(db.room("another")).toBeUndefined();
        expect(db.model({ room: ROOM_ID, model: 1 })?.state.model).toEqual(PIZZA_SHOP);
        expect(await readdir(dataDir)).toEqual(["state.json"]);
    });

    test("showing up after First Room Ever is erased, is not imported either", async () => {
        const { db, rooms } = setUp();
        const admin = adminService({ transactions: db.transactions });
        await rooms.importFirstRoom({ model: PIZZA_SHOP, statements: [] });
        (await admin.closeRoom(1, new Date())).unwrap();
        (await admin.eraseRoom(1, "First Room Ever")).unwrap();
        await Bun.write(join(dataDir, "state.json"), JSON.stringify({ model: emptyModel(), statements: [] }));
        const warn = spyOn(console, "warn").mockImplementation(() => {});
        try {
            expect(await moveStateFile(dataDir, rooms)).toEqual(None);

            expect(warn.mock.calls).toEqual([
                [
                    `${join(dataDir, "state.json")} was not imported, because First Room Ever existed already and ` +
                        "was erased. It stays where it is.",
                ],
            ]);
        } finally {
            warn.mockRestore();
        }
        expect(db.room("another")).toBeUndefined();
        expect(await readdir(dataDir)).toEqual(["state.json"]);
    });
});
