import { describe, expect, test } from "bun:test";
import type { FailedOrStuck } from "../domain/failed-and-stuck";
import { emptyModel } from "../domain/model";
import type { StateFile } from "../domain/state-file";
import { adminService } from "./admin-service";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "./fakes";
import { modelService } from "./model-service";
import { roomService } from "./room-service";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 10, minute));

/** An installation whose clock a test sets. */
function setUp() {
    let time = at(0);
    let ids = 0;
    const now = () => time;
    const db = fakeDatabase(now);
    const { transactions } = db;
    const changeProposer = fakeChangeProposer([]).proposer;
    const rooms = roomService({ transactions, now, changeProposer, newRoomId: () => `room-${++ids}` });
    const models = modelService({
        transactions,
        now,
        changeProposer,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => `s${++ids}`,
    });
    /** A new Room with one Model at `minute`; gives the Model. */
    const aRoom = async (name: string, minute: number) => {
        time = at(minute);
        return (await rooms.newModel((await rooms.create(name)).unwrap())).unwrap();
    };
    const dictate = async (ref: { room: string; model: number }, minute: number) => {
        time = at(minute);
        (await models.dictate(ref, "a pizza gets ordered", "Ann")).unwrap();
    };
    return { admin: adminService({ transactions }), rooms, models, aRoom, dictate };
}

describe("the Rooms as the Admin sees them", () => {
    test("have a name, numbers and dates, and nothing that leads into a Room", async () => {
        const { admin, aRoom, dictate } = setUp();
        const pizza = await aRoom("Pizza Shop", 1);
        await dictate(pizza, 5);
        await dictate(pizza, 6);
        expect((await admin.rooms()).unwrap()).toEqual([
            {
                number: 1,
                name: "Pizza Shop",
                createdAt: at(1),
                lastActivity: at(6),
                modelCount: 1,
                statementCount: 2,
            },
        ]);
    });

    test("begin with the one longest without activity, unless the newest is asked for, and are found by name", async () => {
        const { admin, aRoom, dictate } = setUp();
        const pizza = await aRoom("Pizza Shop", 1);
        await dictate(await aRoom("Cinema", 2), 3);
        await dictate(pizza, 4);
        const names = async (asked?: Parameters<typeof admin.rooms>[0]) =>
            (await admin.rooms(asked)).unwrap().map((r) => r.name);
        expect(await names()).toEqual(["Cinema", "Pizza Shop"]);
        expect(await names({ order: "newest" })).toEqual(["Pizza Shop", "Cinema"]);
        expect(await names({ search: "PIZ" })).toEqual(["Pizza Shop"]);
    });

    test("have no last activity when their Statements are from before it was recorded", async () => {
        const { admin, rooms } = setUp();
        const file: StateFile = {
            model: emptyModel(),
            statements: [{ id: "a", text: "x", status: "done", summary: "x", error: null, modelBefore: emptyModel() }],
        };
        (await rooms.importFirstRoom(file)).unwrap();
        expect((await admin.rooms()).unwrap()).toMatchObject([{ statementCount: 1, lastActivity: null }]);
    });
});

describe("one Room as the Admin sees it", () => {
    test("comes with its Models by Title, those without one last, saying which are taken off", async () => {
        const { admin, rooms, aRoom } = setUp();
        const { room } = await aRoom("Pizza Shop", 1);
        await rooms.newModel({ room, wall: 1 });
        await rooms.takeOff({ room, model: 1 });
        const found = (await admin.room(1)).unwrap();
        expect(found.room).toMatchObject({ number: 1, name: "Pizza Shop", modelCount: 2, statementCount: 0 });
        expect(found.models).toEqual([
            { number: 1, title: null, takenOff: true },
            { number: 2, title: null, takenOff: false },
        ]);
    });

    test("is not found under a number that no Room has", async () => {
        const { admin } = setUp();
        expect((await admin.room(7)).unwrapErr()).toEqual({ kind: "notFound" });
    });
});

describe("the failed and stuck Statements as the Admin sees them", () => {
    test("come from all Rooms: failed ones at once, waiting ones after 10 minutes, those behind a failed one never", async () => {
        const { admin, models, aRoom, dictate } = setUp();
        const pizza = await aRoom("Pizza Shop", 1);
        await dictate(pizza, 2);
        await dictate(pizza, 2);
        // The Room has no API Key.
        (await models.processModel(pizza)).unwrap();
        await dictate(await aRoom("Cinema", 3), 4);

        const failed = { room: { number: 1, name: "Pizza Shop" }, title: null, why: "noApiKey", since: at(2) };
        const stuck = { room: { number: 2, name: "Cinema" }, title: null, why: "stuck", since: at(4) };
        expect((await admin.failedAndStuck(at(14))).unwrap()).toEqual([failed] as FailedOrStuck[]);
        expect((await admin.failedAndStuck(at(15))).unwrap()).toEqual([failed, stuck] as FailedOrStuck[]);
    });
});
