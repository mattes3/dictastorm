import { describe, expect, test } from "bun:test";
import { None, Ok } from "ts-results-es";
import type { FailedOrStuck } from "../domain/failed-and-stuck";
import { applyChanges, type Change, emptyModel } from "../domain/model";
import type { StateFile } from "../domain/state-file";
import { adminService } from "./admin-service";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "./fakes";
import { modelService } from "./model-service";
import type { ChangeProposer, DiagramRenderer, Proposal, ProposeError } from "./ports";
import { roomService } from "./room-service";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 10, minute));

/** An installation whose clock a test sets. */
function setUp({ proposer, renderer }: { proposer?: ChangeProposer; renderer?: DiagramRenderer } = {}) {
    let time = at(0);
    let ids = 0;
    const now = () => time;
    const db = fakeDatabase(now);
    const { transactions } = db;
    const changeProposer = proposer ?? fakeChangeProposer([]).proposer;
    const rooms = roomService({ transactions, now, changeProposer, newRoomId: () => `room-${++ids}` });
    const models = modelService({
        transactions,
        now,
        changeProposer,
        diagramRenderer: renderer ?? fakeDiagramRenderer(),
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
    const setTime = (minute: number) => {
        time = at(minute);
    };
    return { admin: adminService({ transactions }), db, rooms, models, aRoom, dictate, setTime };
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
                hasApiKey: false,
                createdAt: at(1),
                closedAt: null,
                restricted: false,
                lastActivity: at(6),
                wallCount: 1,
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

const KEY = `sk-ant-api03-R2D${"x".repeat(84)}igAA`;
const proposal = (...changes: Change[]) =>
    Ok<Proposal>({ summary: "adds what the Statement says", language: "en", changes });

/** What Claude answers for the order Model, and then for the kitchen Model, which refers to it. */
const ORDER = proposal(
    { op: "set_title", title: "Order" },
    { op: "add_element", id: "placed", kind: "domain_event", label: "Order Placed" },
);
const KITCHEN = proposal(
    { op: "set_title", title: "Kitchen" },
    { op: "add_element", id: "start", kind: "domain_event", label: "Order Placed", role: "trigger" },
    { op: "set_reference", id: "start", model: 1, original: "placed" },
);

/** Room 1 with the order Model, which is taken off, and the kitchen Model, which refers to it. */
async function aRoomToErase() {
    const set = setUp({ proposer: fakeChangeProposer([ORDER, KITCHEN]).proposer });
    const order = await set.aRoom("Pizza Shop", 1);
    const kitchen = (await set.rooms.newModel({ room: order.room, wall: 1 })).unwrap();
    (await set.rooms.setApiKey(order.room, None, KEY)).unwrap();
    for (const ref of [order, kitchen]) {
        await set.dictate(ref, 2);
        (await set.models.processModel(ref)).unwrap();
        (await set.models.drawModel(ref, { lastAttempt: true })).unwrap();
    }
    (await set.rooms.takeOff(order)).unwrap();
    set.db.fired.length = 0;
    return { ...set, order, kitchen };
}

describe("erasing a Model", () => {
    test("says before what will be lost, and which Models refer to it", async () => {
        const { admin } = await aRoomToErase();
        const asked = (await admin.modelToErase(1, 1)).unwrap();
        expect(asked.room.name).toBe("Pizza Shop");
        expect(asked.model).toEqual({
            number: 1,
            title: "Order",
            referring: [{ number: 2, name: "Kitchen" }],
            statementCount: 1,
        });
    });

    test("removes it for good, with its drawings, and never gives its number to another", async () => {
        const { admin, models, rooms, order } = await aRoomToErase();
        (await admin.eraseModel(1, 1, "Order")).unwrap();
        expect((await models.read(order)).unwrapErr()).toEqual({ kind: "notFound" });
        expect((await models.drawing(order, "time")).unwrap().isNone()).toBe(true);
        expect((await rooms.newModel({ room: order.room, wall: 1 })).unwrap().model).toBe(3);
    });

    test("leaves the Models that refer to it open, shows them the original as removed, and has them drawn again", async () => {
        const { admin, models, db, kitchen } = await aRoomToErase();
        (await admin.eraseModel(1, 1, "Order")).unwrap();
        const shown = (await models.read(kitchen)).unwrap().state.model.elements[0];
        expect(shown).toMatchObject({ label: "Order Placed", original: { model: 1, removed: true } });
        expect(db.fired).toEqual([{ name: "fireOriginalChanged", ref: kitchen }]);
        (await models.drawModel(kitchen, { lastAttempt: false })).unwrap();
    });

    test("has a Model drawn again that has a System with the name of its Bounded Context", async () => {
        const { admin, rooms, db, order, kitchen } = await aRoomToErase();
        await rooms.addBoundedContext(order.room, "Ordering");
        (await rooms.chooseBoundedContext(order, 2)).unwrap();
        const changes: Change[] = [{ op: "add_element", id: "s", kind: "system", label: "Ordering" }];
        db.writeBehindTheBack(kitchen, (s) => ({ ...s, model: applyChanges(emptyModel(), changes) }));
        const before = db.fired.length;
        (await admin.eraseModel(1, 1, "Order")).unwrap();
        expect(db.fired.slice(before)).toEqual([{ name: "fireOriginalChanged", ref: kitchen }]);
    });

    test("needs its Title typed", async () => {
        const { admin, models, order } = await aRoomToErase();
        expect((await admin.eraseModel(1, 1, "Kitchen")).unwrapErr()).toEqual({ kind: "wrongTitle" });
        expect((await models.read(order)).isOk()).toBe(true);
    });

    test("is refused if someone hung it back in the meantime", async () => {
        const { admin, models, rooms, order } = await aRoomToErase();
        (await admin.modelToErase(1, 1)).unwrap();
        (await rooms.hangBack(order)).unwrap();
        expect((await admin.eraseModel(1, 1, "Order")).unwrapErr()).toEqual({ kind: "onItsWall" });
        expect((await admin.modelToErase(1, 1)).unwrapErr()).toEqual({ kind: "onItsWall" });
        expect((await models.read(order)).isOk()).toBe(true);
    });

    test("finds nothing under a number that no Room, or no Model of the Room, has", async () => {
        const { admin } = await aRoomToErase();
        for (const [room, model] of [
            [7, 1],
            [1, 7],
        ] as const) {
            expect((await admin.modelToErase(room, model)).unwrapErr()).toEqual({ kind: "notFound" });
            expect((await admin.eraseModel(room, model, "Order")).unwrapErr()).toEqual({ kind: "notFound" });
        }
    });

    test("drops what Claude is working on for it, and the jobs still queued for it find nothing", async () => {
        const thinking: ChangeProposer = {
            propose: () =>
                set.admin
                    .eraseModel(1, 1, "Untitled")
                    .mapErr((): ProposeError => ({ kind: "claudeBusy" }))
                    .andThen(() => ORDER),
            checkApiKey: () => Ok.EMPTY.toAsyncResult(),
        };
        const set = setUp({ proposer: thinking });
        const ref = await set.aRoom("Pizza Shop", 1);
        (await set.rooms.setApiKey(ref.room, None, KEY)).unwrap();
        await set.dictate(ref, 2);
        (await set.rooms.takeOff(ref)).unwrap();
        expect((await set.models.processModel(ref)).unwrapErr()).toEqual({ kind: "notFound" });
        expect(set.db.model(ref)).toBeUndefined();
        expect((await set.models.processModel(ref)).unwrapErr()).toEqual({ kind: "notFound" });
        expect((await set.models.drawModel(ref, { lastAttempt: false })).unwrapErr()).toEqual({ kind: "notFound" });
    });

    test("while it is being drawn leaves no drawing behind", async () => {
        const renderer: DiagramRenderer = {
            render: () =>
                Ok.EMPTY.toAsyncResult().map(async () => {
                    if (set.db.model(ref)?.takenOffAt) await set.admin.eraseModel(1, 1, "Order");
                    return "<svg/>";
                }),
        };
        const set = setUp({ proposer: fakeChangeProposer([ORDER]).proposer, renderer });
        const ref = await set.aRoom("Pizza Shop", 1);
        (await set.rooms.setApiKey(ref.room, None, KEY)).unwrap();
        await set.dictate(ref, 2);
        (await set.models.processModel(ref)).unwrap();
        (await set.rooms.takeOff(ref)).unwrap();
        expect((await set.models.drawModel(ref, { lastAttempt: false })).unwrapErr()).toEqual({ kind: "notFound" });
        expect((await set.models.drawing(ref, "time")).unwrap().isNone()).toBe(true);
    });
});

describe("removing a Room's API Key", () => {
    test("forgets the key, as the Room dialog's button does", async () => {
        const { admin, db, order } = await aRoomToErase();
        expect((await admin.room(1)).unwrap().room.hasApiKey).toBe(true);
        (await admin.removeApiKey(1)).unwrap();
        expect(db.apiKey(order.room)).toBeUndefined();
        expect(db.room(order.room)?.apiKey.hint).toBeNull();
        expect((await admin.room(1)).unwrap().room.hasApiKey).toBe(false);
    });

    test("finds nothing under a number that no Room has", async () => {
        const { admin } = setUp();
        expect((await admin.removeApiKey(7)).unwrapErr()).toEqual({ kind: "notFound" });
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

    test("count the 10 minutes of those behind a failed one from when a Modeler retried or removed that", async () => {
        for (const how of ["retry", "remove"] as const) {
            const { admin, db, models, aRoom, dictate, setTime } = setUp();
            const pizza = await aRoom("Pizza Shop", 1);
            for (let i = 0; i < 3; i++) await dictate(pizza, 2);
            (await models.processModel(pizza)).unwrap();
            setTime(30);
            (await models[how](pizza, db.model(pizza)!.state.statements[0]!.id)).unwrap();
            expect((await admin.failedAndStuck(at(40))).unwrap()).toEqual([]);
            const stuck = (await admin.failedAndStuck(at(41))).unwrap();
            expect(stuck.map((s) => [s.why, s.since])).toEqual(Array(how === "retry" ? 3 : 2).fill(["stuck", at(30)]));
        }
    });
});
