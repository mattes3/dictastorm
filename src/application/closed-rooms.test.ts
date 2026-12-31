import { describe, expect, test } from "bun:test";
import { AsyncResult, None, Ok, type Result } from "ts-results-es";
import { emptyModel } from "../domain/model";
import type { ModelRef } from "../domain/repositories";
import { adminService } from "./admin-service";
import { blueprintService } from "./blueprint-service";
import { fakeDatabase, fakeDiagramRenderer } from "./fakes";
import { modelService } from "./model-service";
import type { ChangeProposer, Proposal, ProposeError } from "./ports";
import { roomService } from "./room-service";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 8, 10, minute));
const CLOSED_AT = at(30);
/** 30 days after CLOSED_AT. */
const DUE = new Date(Date.UTC(2027, 0, 7, 10, 30));
const moment = (ms: number) => new Date(DUE.getTime() + ms);
const KEY = `sk-ant-api03-R2D${"x".repeat(84)}igAA`;
const CLOSED = { kind: "roomClosed", closedAt: CLOSED_AT } as const;

const ADDED: Result<Proposal, ProposeError> = Ok({
    summary: "Added Pizza Ordered",
    language: "en",
    changes: [{ op: "add_element", id: "ordered", kind: "domain_event", label: "Pizza Ordered" }],
});

/** A Room "Pizza Shop", number 1, with an API Key and Model 1. `meanwhile` runs while Claude is working or checks an API Key. */
async function setUp() {
    const db = fakeDatabase(() => at(0));
    const { transactions } = db;
    const during: { claude: () => Promise<unknown> } = { claude: async () => {} };
    const asked: string[] = [];
    const changeProposer: ChangeProposer = {
        propose(_key, { statement }) {
            asked.push(statement);
            return new AsyncResult(during.claude().then(() => ADDED));
        },
        checkApiKey: () => new AsyncResult(during.claude().then(() => Ok.EMPTY)),
    };
    let ids = 0;
    const now = () => at(1);
    const rooms = roomService({ transactions, now, changeProposer, newRoomId: () => `room-${++ids}` });
    const models = modelService({
        transactions,
        now,
        changeProposer,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => `s${++ids}`,
    });
    const admin = adminService({ transactions });
    const wall = (await rooms.create("Pizza Shop")).unwrap();
    const ref = (await rooms.newModel(wall)).unwrap();
    (await rooms.setApiKey(ref.room, None, KEY)).unwrap();
    const dictate = async (text: string) => (await models.dictate(ref, text, "Ann")).unwrap();
    const close = async () => (await admin.closeRoom(1, CLOSED_AT)).unwrap();
    const statements = (of: ModelRef = ref) => db.model(of)!.state.statements.map((s) => [s.text, s.status, s.failure]);
    return { db, rooms, models, admin, wall, ref, dictate, close, statements, asked, during };
}

describe("closing a Room", () => {
    test("deletes its API Key and lets nobody in, for reading or for changing anything", async () => {
        const { db, rooms, models, wall, ref, dictate, close } = await setUp();
        await dictate("a pizza gets ordered");
        expect(await close()).toBe(true);
        expect(db.apiKey(ref.room)).toBeUndefined();
        const before = [db.room(ref.room), db.model(ref)];
        const { room } = ref;
        const choice = { boundedContexts: [], models: [1], archetypes: ["cli" as never], strict: false };
        const refused = [
            rooms.read(room),
            rooms.wall(wall),
            rooms.rename(room, "Cinema"),
            rooms.setApiKey(room, None, KEY),
            rooms.removeApiKey(room),
            rooms.addWall(room, "Ideas"),
            rooms.renameWall(wall, "Ideas"),
            rooms.setWallOrder(wall, "newestFirst"),
            rooms.takeOff(ref),
            rooms.hangBack(ref),
            rooms.newModel(wall),
            models.read(ref),
            blueprintService(db).options(ref, choice),
            blueprintService(db).exportBoundedContexts(ref, choice),
            models.dictate(ref, "a pizza gets baked", "Ann"),
            models.retry(ref, "s2"),
            models.remove(ref, "s2"),
            models.undo(ref),
            models.processModel(ref),
            models.drawModel(ref, { lastAttempt: true }),
        ];
        for (const answer of refused) {
            const result = (await answer) as Result<unknown, unknown>;
            expect(result.isErr() && result.error).toEqual(CLOSED);
        }
        expect([db.room(ref.room), db.model(ref)]).toEqual(before);
        expect(db.apiKey(room)).toBeUndefined();
    });

    test("while Claude is working fails the Statement with its text, drops the answer and leaves the rest waiting", async () => {
        const { db, models, admin, ref, dictate, close, statements, asked, during } = await setUp();
        await dictate("a pizza gets ordered");
        await dictate("a pizza gets baked");
        during.claude = close;
        expect((await models.processModel(ref)).unwrapErr()).toEqual(CLOSED);
        expect(asked).toEqual(["a pizza gets ordered"]);
        const expected = [
            ["a pizza gets ordered", "failed", "roomClosed"],
            ["a pizza gets baked", "pending", null],
        ];
        expect(statements()).toEqual(expected as never);
        expect(db.model(ref)!.state.model).toEqual(emptyModel());
        expect(db.model(ref)!.state.statements[0]!.since).toEqual(CLOSED_AT);
        (await admin.reopenRoom(1, at(40))).unwrap();
        expect(statements()).toEqual(expected as never);
    });

    test("and reopening it while Claude is working drops the answer too", async () => {
        const { db, models, admin, ref, dictate, close, statements, during } = await setUp();
        await dictate("a pizza gets ordered");
        during.claude = async () => {
            await close();
            (await admin.reopenRoom(1, at(40))).unwrap();
        };
        (await models.processModel(ref)).unwrap();
        expect(statements()).toEqual([["a pizza gets ordered", "failed", "roomClosed"]]);
        expect(db.model(ref)!.state.model).toEqual(emptyModel());
    });

    test("while Claude checks a pasted API Key keeps the key out", async () => {
        const { db, rooms, ref, close, during } = await setUp();
        during.claude = close;
        expect((await rooms.setApiKey(ref.room, None, KEY)).unwrapErr()).toEqual(CLOSED);
        expect(db.apiKey(ref.room)).toBeUndefined();
    });

    test("again changes nothing: it stays closed since the first time", async () => {
        const { db, admin, ref, close } = await setUp();
        await close();
        expect((await admin.closeRoom(1, at(40))).unwrap()).toBe(false);
        expect(db.room(ref.room)?.closedAt).toEqual(CLOSED_AT);
    });

    test("that doesn't exist is not found", async () => {
        const { admin } = await setUp();
        expect((await admin.closeRoom(7, CLOSED_AT)).unwrapErr()).toEqual({ kind: "notFound" });
        expect((await admin.reopenRoom(7, at(40))).unwrapErr()).toEqual({ kind: "notFound" });
    });
});

describe("reopening a Room", () => {
    test("brings back every Wall and Model, without an API Key", async () => {
        const { db, rooms, admin, wall, ref, close } = await setUp();
        const ideas = (await rooms.addWall(ref.room, "Ideas")).unwrap();
        const other = (await rooms.newModel(ideas)).unwrap();
        await rooms.takeOff(other);
        const walls = (await rooms.walls(ref.room)).unwrap();
        const models = [db.model(ref), db.model(other)];
        await close();
        expect((await admin.reopenRoom(1, at(40))).unwrap()).toBe(true);
        expect((await rooms.wall(wall)).unwrap().room.apiKey).toEqual({ hint: null, deletedAt: null, refused: false });
        expect((await rooms.walls(ref.room)).unwrap()).toEqual(walls);
        expect([db.model(ref), db.model(other)]).toEqual(models);
    });

    test("puts each of its Models to work again, also those taken off", async () => {
        const { db, rooms, admin, wall, ref, close } = await setUp();
        const other = (await rooms.newModel(wall)).unwrap();
        await rooms.takeOff(other);
        await close();
        db.fired.length = 0;
        (await admin.reopenRoom(1, at(40))).unwrap();
        expect(db.fired).toEqual([
            { name: "fireRoomReopened", ref },
            { name: "fireRoomReopened", ref: other },
        ]);
    });

    test("lets a Statement that waited fail for want of an API Key, and a pasted one retries it", async () => {
        const { rooms, models, admin, ref, dictate, close, statements } = await setUp();
        await dictate("a pizza gets ordered");
        await close();
        (await admin.reopenRoom(1, at(40))).unwrap();
        (await models.processModel(ref)).unwrap();
        expect(statements()).toEqual([["a pizza gets ordered", "failed", "noApiKey"]]);
        (await rooms.setApiKey(ref.room, None, KEY)).unwrap();
        (await models.processModel(ref)).unwrap();
        expect(statements()).toEqual([["a pizza gets ordered", "done", null]]);
    });

    test("leaves the Statement that closing failed to a Modeler: a pasted API Key doesn't retry it", async () => {
        const { rooms, models, admin, ref, dictate, close, statements, during } = await setUp();
        await dictate("a pizza gets ordered");
        during.claude = close;
        await models.processModel(ref);
        during.claude = async () => {};
        (await admin.reopenRoom(1, at(40))).unwrap();
        (await rooms.setApiKey(ref.room, None, KEY)).unwrap();
        expect(statements()).toEqual([["a pizza gets ordered", "failed", "roomClosed"]]);
        (await models.retry(ref, "s2")).unwrap();
        (await models.processModel(ref)).unwrap();
        expect(statements()).toEqual([["a pizza gets ordered", "done", null]]);
    });

    test("works until it is due for erasing, and not from then on", async () => {
        const { db, admin, ref, close } = await setUp();
        await close();
        db.fired.length = 0;
        expect((await admin.reopenRoom(1, DUE)).unwrapErr()).toEqual({ kind: "tooLateToReopen" });
        expect(db.room(ref.room)?.closedAt).toEqual(CLOSED_AT);
        expect(db.fired).toEqual([]);
        expect((await admin.reopenRoom(1, moment(-1))).unwrap()).toBe(true);
    });

    test("that is open changes nothing", async () => {
        const { db, admin } = await setUp();
        db.fired.length = 0;
        expect((await admin.reopenRoom(1, at(40))).unwrap()).toBe(false);
        expect(db.fired).toEqual([]);
    });
});

describe("erasing a Room", () => {
    test("needs it to be closed and its name to be typed", async () => {
        const { db, admin, ref, close } = await setUp();
        expect((await admin.eraseRoom(1, "Pizza Shop")).unwrapErr()).toEqual({ kind: "roomNotClosed" });
        await close();
        expect((await admin.eraseRoom(1, "Pizza")).unwrapErr()).toEqual({ kind: "wrongName" });
        expect((await admin.eraseRoom(2, "Pizza Shop")).unwrapErr()).toEqual({ kind: "notFound" });
        expect(db.room(ref.room)).toBeDefined();
    });

    test("leaves nothing behind: its links are not found, and no event of it is left", async () => {
        const { db, rooms, models, admin, wall, ref, dictate, close } = await setUp();
        await dictate("a pizza gets ordered");
        await close();
        (await admin.eraseRoom(1, "Pizza Shop")).unwrap();
        const NOT_FOUND = { kind: "notFound" };
        expect((await rooms.read(ref.room)).unwrapErr()).toEqual(NOT_FOUND as never);
        expect((await rooms.wall(wall)).unwrapErr()).toEqual(NOT_FOUND as never);
        expect((await models.read(ref)).unwrapErr()).toEqual(NOT_FOUND as never);
        expect((await models.processModel(ref)).unwrapErr()).toEqual(NOT_FOUND as never);
        expect((await models.drawModel(ref, { lastAttempt: true })).unwrapErr()).toEqual(NOT_FOUND as never);
        expect((await admin.rooms()).unwrap()).toEqual([]);
        expect(db.fired).toEqual([]);
    });

    test("while Claude is still working on one of its Statements drops the answer", async () => {
        const { db, models, admin, ref, dictate, close, during } = await setUp();
        await dictate("a pizza gets ordered");
        during.claude = async () => {
            await close();
            (await admin.eraseRoom(1, "Pizza Shop")).unwrap();
        };
        expect((await models.processModel(ref)).unwrapErr()).toEqual({ kind: "notFound" });
        expect(db.model(ref)).toBeUndefined();
    });

    test("happens by itself 30 days after it was closed, and not a moment earlier", async () => {
        const { db, rooms, admin, ref, close } = await setUp();
        (await rooms.create("Cinema")).unwrap();
        await close();
        expect((await admin.eraseDueRooms(moment(-1))).unwrap()).toEqual([]);
        expect(db.room(ref.room)).toBeDefined();
        expect((await admin.eraseDueRooms(moment(1))).unwrap()).toEqual([1]);
        expect(db.room(ref.room)).toBeUndefined();
        expect((await admin.rooms()).unwrap().map((r) => r.name)).toEqual(["Cinema"]);
    });

    test("of First Room Ever doesn't let another state.json be imported", async () => {
        const { rooms, admin } = await setUp();
        const file = { model: emptyModel(), statements: [] };
        expect((await rooms.importFirstRoom(file)).unwrap().moved).toBe(true);
        (await admin.closeRoom(2, CLOSED_AT)).unwrap();
        (await admin.eraseRoom(2, "First Room Ever")).unwrap();
        expect((await rooms.importFirstRoom(file)).unwrap()).toEqual({ room: null, moved: false });
        expect((await admin.rooms()).unwrap().map((r) => r.name)).toEqual(["Pizza Shop"]);
    });
});

describe("the Admin's other actions on a closed Room", () => {
    test("erase a Model that is taken off, so it is not there after a Reopen", async () => {
        const { rooms, models, admin, ref, wall, close } = await setUp();
        const other = (await rooms.newModel(wall)).unwrap();
        (await rooms.takeOff(ref)).unwrap();
        await close();
        (await admin.eraseModel(1, ref.model, "Untitled")).unwrap();
        (await admin.reopenRoom(1, at(40))).unwrap();
        expect((await models.read(ref)).unwrapErr()).toEqual({ kind: "notFound" });
        expect((await models.read(other)).isOk()).toBe(true);
    });

    test("remove no API Key, because closing deleted it", async () => {
        const { admin, close } = await setUp();
        await close();
        expect((await admin.removeApiKey(1)).unwrapErr()).toEqual(CLOSED);
    });
});
