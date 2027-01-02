import { describe, expect, test } from "bun:test";
import { AsyncResult, Err, None, Ok, type Result } from "ts-results-es";
import { applyChanges, type Change, emptyModel } from "../domain/model";
import type { ModelRef } from "../domain/repositories";
import { complete, emptyState, fail, type State, startProcessing, submit } from "../domain/state";
import { insideDiagram } from "../domain/views";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "./fakes";
import { modelService } from "./model-service";
import type { ChangeProposer, DiagramRenderer, Proposal, ProposeError, RenderError } from "./ports";
import { roomService } from "./room-service";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const REF: ModelRef = { room: ROOM, model: 1 };

const event = (id: string, label: string): Change => ({ op: "add_element", id, kind: "domain_event", label });
const proposal = (summary: string, ...changes: Change[]): Result<Proposal, ProposeError> =>
    Ok({ summary, language: "en", changes });

/** The Room's API Key in most tests. */
const ROOM_KEY = `sk-ant-api03-Roo${"m".repeat(84)}mKey`;

async function setUp(options: { proposer?: ChangeProposer; renderer?: DiagramRenderer; apiKey?: string | null } = {}) {
    const db = fakeDatabase();
    let minutes = 0;
    /** Each call is one minute later than the one before. */
    const now = () => new Date(Date.UTC(2026, 11, 8, 10, minutes++));
    // The Room checks a pasted key with Claude, here a fake that takes every key.
    const rooms = roomService({
        transactions: db.transactions,
        newRoomId: () => ROOM,
        now,
        changeProposer: fakeChangeProposer([]).proposer,
    });
    await rooms.create("Pizza Shop");
    await rooms.newModel({ room: ROOM, wall: 1 });
    const apiKey = options.apiKey === undefined ? ROOM_KEY : options.apiKey;
    if (apiKey) await rooms.setApiKey(ROOM, None, apiKey);
    let ids = 0;
    const models = modelService({
        transactions: db.transactions,
        changeProposer: options.proposer ?? fakeChangeProposer([]).proposer,
        diagramRenderer: options.renderer ?? fakeDiagramRenderer(),
        newStatementId: () => `s${++ids}`,
        now,
    });
    return { db, models, rooms };
}

const state = (db: ReturnType<typeof fakeDatabase>) => db.model(REF)!.state;
const statuses = (s: State) => s.statements.map((x) => [x.text, x.status]);

describe("since when a Statement has its status", () => {
    test("is recorded when it is dictated, and when it fails", async () => {
        const { db, models } = await setUp({
            proposer: fakeChangeProposer([Err({ kind: "claudeBusy" })]).proposer,
        });
        await models.dictate(REF, "the customer orders a pizza", "Ann");
        const dictated = state(db).statements[0]?.since;
        expect(dictated).toBeInstanceOf(Date);
        await models.processModel(REF);
        const [failed] = state(db).statements;
        expect(failed?.status).toBe("failed");
        expect(failed!.since!.getTime()).toBeGreaterThan(dictated!.getTime());
    });
});

describe("dictating", () => {
    test("queues the Statement with its Modeler and fires statementDictated", async () => {
        const { db, models } = await setUp();
        const saved = (await models.dictate(REF, "the customer orders a pizza", "Ann")).unwrap();
        expect(saved.state.statements[0]).toMatchObject({
            id: "s1",
            text: "the customer orders a pizza",
            modeler: "Ann",
            status: "pending",
        });
        expect(db.model(REF)?.version).toBe(2);
        expect(db.fired).toEqual([{ name: "fireStatementDictated", ref: REF }]);
    });

    test("an empty Statement changes nothing and fires nothing", async () => {
        const { db, models } = await setUp();
        await models.dictate(REF, "  ", "Ann");
        expect(db.model(REF)?.version).toBe(1);
        expect(db.fired).toEqual([]);
    });

    test("into an unknown Model is not found", async () => {
        const { models } = await setUp();
        expect((await models.dictate({ room: ROOM, model: 9 }, "x", "Ann")).unwrapErr()).toEqual({
            kind: "notFound",
        });
    });

    test("when another write came first from the same version, reruns and loses nothing", async () => {
        const { db, models } = await setUp();
        let first = true;
        db.beforeEachSave((ref) => {
            if (!first) return;
            first = false;
            db.writeBehindTheBack(ref, (s) => submit(s, { id: "other", text: "the pizza gets baked", modeler: "Bea" }));
        });
        await models.dictate(REF, "the customer orders a pizza", "Ann");
        expect(state(db).statements.map((s) => [s.text, s.modeler])).toEqual([
            ["the pizza gets baked", "Bea"],
            ["the customer orders a pizza", "Ann"],
        ]);
        expect(db.fired).toEqual([{ name: "fireStatementDictated", ref: REF }]);
    });

    test("gives up after 3 conflicts, without saving or firing", async () => {
        const { db, models } = await setUp();
        let saves = 0;
        db.beforeEachSave((ref) => {
            saves++;
            db.writeBehindTheBack(ref, (s) => s);
        });
        expect((await models.dictate(REF, "the customer orders a pizza", "Ann")).unwrapErr()).toEqual({
            kind: "versionConflict",
        });
        expect(saves).toBe(3);
        expect(state(db).statements).toEqual([]);
        expect(db.fired).toEqual([]);
    });
});

/** A Model whose first Statement failed, with a second one waiting behind it. */
async function withFailed() {
    const setup = await setUp();
    setup.db.writeBehindTheBack(REF, (s) => {
        let next = submit(s, { id: "a", text: "a", modeler: "Ann" });
        next = submit(next, { id: "b", text: "b", modeler: "Ann" });
        return fail(startProcessing(next, "a"), "a", { kind: "statement", reason: "boom" });
    });
    return setup;
}

describe("a failed Statement", () => {
    test("Retry queues it again and fires statementRetried", async () => {
        const { db, models } = await withFailed();
        await models.retry(REF, "a");
        expect(statuses(state(db))).toEqual([
            ["a", "pending"],
            ["b", "pending"],
        ]);
        expect(db.fired).toEqual([{ name: "fireStatementRetried", ref: REF }]);
    });

    test("Remove takes it out and fires statementRemoved", async () => {
        const { db, models } = await withFailed();
        await models.remove(REF, "a");
        expect(statuses(state(db))).toEqual([["b", "pending"]]);
        expect(db.fired).toEqual([{ name: "fireStatementRemoved", ref: REF }]);
    });

    test("Retry of a Statement that is not failed fires nothing", async () => {
        const { db, models } = await withFailed();
        await models.retry(REF, "b");
        expect(db.fired).toEqual([]);
    });
});

describe("processing a Model", () => {
    test("works through the queued Statements in order, with the Room's API Key", async () => {
        const { proposer, calls } = fakeChangeProposer([
            proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered")),
            proposal("Added Pizza Baked", event("baked", "Pizza Baked")),
        ]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.dictate(REF, "then it is baked", "Bea");

        await models.processModel(REF);

        expect(state(db).model.elements.map((e) => e.label)).toEqual(["Pizza Ordered", "Pizza Baked"]);
        expect(state(db).statements.map((s) => [s.status, s.summary])).toEqual([
            ["done", "Added Pizza Ordered"],
            ["done", "Added Pizza Baked"],
        ]);
        expect(calls.map((c) => [c.apiKey, c.input.statement, c.input.earlierStatements])).toEqual([
            [ROOM_KEY, "a pizza gets ordered", []],
            [ROOM_KEY, "then it is baked", ["a pizza gets ordered"]],
        ]);
    });

    describe("a Statement dictated inside a Component", () => {
        const component: Change = { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" };

        /** The Model has the Component, and a Statement dictated inside it waits; Claude answers with `answers`. */
        async function dictatedInside(...answers: Result<Proposal, ProposeError>[]) {
            const { proposer, calls } = fakeChangeProposer(answers);
            const { db, models } = await setUp({ proposer });
            db.writeBehindTheBack(REF, (s) => ({ ...s, model: applyChanges(s.model, [component]) }));
            await models.dictate(REF, "it has a delivery address", "Ann", "cart");
            return { db, models, hints: () => calls.map((c) => c.input.inside) };
        }

        test("tells Claude so, also when it asks again; one dictated in a View doesn't", async () => {
            const bad = proposal("Linked nothing", { op: "add_link", from: "x", to: "y", command: null });
            const { models, hints } = await dictatedInside(bad, proposal("no change"), proposal("no change"));
            await models.dictate(REF, "a pizza gets ordered", "Ann");
            await models.processModel(REF);
            expect(hints()).toEqual(["cart", "cart", null]);
        });

        test("tells Claude the same after a Retry", async () => {
            const { models, hints } = await dictatedInside(Err({ kind: "claudeBusy" }), proposal("no change"));
            await models.processModel(REF);
            await models.retry(REF, "s1");
            await models.processModel(REF);
            expect(hints()).toEqual(["cart", "cart"]);
        });

        test("doesn't tell Claude when the Component is gone by then", async () => {
            const { db, models, hints } = await dictatedInside(proposal("no change"));
            const remove: Change = { op: "remove_element", id: "cart" };
            db.writeBehindTheBack(REF, (s) => ({ ...s, model: applyChanges(s.model, [remove]) }));
            await models.processModel(REF);
            expect(hints()).toEqual([null]);
        });
    });

    test("fires modelChanged for each processed Statement, and not for a failed one", async () => {
        const { proposer } = fakeChangeProposer([
            proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered")),
            Err({ kind: "claudeBusy" }),
        ]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.dictate(REF, "then it is baked", "Bea");
        db.fired.length = 0;

        await models.processModel(REF);

        expect(db.fired).toEqual([{ name: "fireModelChanged", ref: REF }]);
    });

    test("fires nothing for a Statement that changed nothing", async () => {
        const { proposer } = fakeChangeProposer([proposal("no change")]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "hm, let me think", "Ann");
        db.fired.length = 0;

        await models.processModel(REF);

        expect(state(db).statements[0]).toMatchObject({ status: "done", summary: "no change" });
        // The example sentences follow the language of the last Statement, also when it changed nothing else.
        expect(state(db).model).toEqual({ ...emptyModel(), dictationLanguage: "en" });
        expect(db.fired).toEqual([]);
    });

    test("says what Claude says about a Statement that changes nothing, or else “no change”", async () => {
        const advice = "Choose the Bounded Context of this Model at the top of its page";
        const { proposer } = fakeChangeProposer([proposal(advice), proposal("")]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "this belongs to the Warehouse context", "Ann");
        await models.dictate(REF, "hm", "Ann");
        await models.processModel(REF);
        expect(state(db).statements.map((s) => s.summary)).toEqual([advice, "no change"]);
        expect(state(db).model).toEqual({ ...emptyModel(), dictationLanguage: "en" });
    });

    test("fails a Statement Claude could not handle, and stops there", async () => {
        const { proposer } = fakeChangeProposer([Err({ kind: "claudeBusy" })]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "a", "Ann");
        await models.dictate(REF, "b", "Ann");
        await models.processModel(REF);
        expect(state(db).statements.map((s) => [s.status, s.failure, s.error])).toEqual([
            ["failed", "claudeBusy", "Claude is busy. Try again in a minute."],
            ["pending", null, null],
        ]);
    });

    test("fails a Statement whose API Key Claude refused, naming the key by its hint, and marks the key refused", async () => {
        const { proposer } = fakeChangeProposer([Err({ kind: "apiKeyRefused" })]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "a", "Ann");
        await models.processModel(REF);
        expect(state(db).statements[0]).toMatchObject({
            failure: "apiKeyRefused",
            error: "Claude refused the API Key sk-ant-api03-Roo…mKey. Paste a new one, and this Model goes on by itself.",
        });
        expect(db.room(ROOM)?.apiKey.refused).toBe(true);
    });

    test("fails a Statement whose organization can't pay, saying whether it resumes on the 1st", async () => {
        const { proposer } = fakeChangeProposer([Err({ kind: "outOfCredit", tierSpendCap: true })]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "a", "Ann");
        await models.processModel(REF);
        expect(state(db).statements[0]?.failure).toBe("outOfCredit");
        expect(state(db).statements[0]?.error).toEndWith("Without a change, it resumes on the 1st of the month.");
        expect(db.room(ROOM)?.apiKey.refused).toBe(false);
    });

    test("a Statement's own failure gives its reason", async () => {
        const { proposer } = fakeChangeProposer([Err({ kind: "statement", reason: "Claude's answer was cut off" })]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "a", "Ann");
        await models.processModel(REF);
        expect(state(db).statements[0]).toMatchObject({ failure: "statement", error: "Claude's answer was cut off" });
    });

    test("asks once more with the error when the changes break a rule, and uses the second answer", async () => {
        const { proposer, calls } = fakeChangeProposer([
            proposal("Linked nothing", { op: "add_link", from: "x", to: "y", command: null }),
            proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered")),
        ]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        expect(calls[1]?.input.rejected?.error).toBeString();
        expect(state(db).statements[0]?.status).toBe("done");
    });

    test("fails the Statement when its changes break a rule twice", async () => {
        const bad = { op: "add_link", from: "x", to: "y", command: null } as const;
        const { proposer } = fakeChangeProposer([proposal("Linked x to y", bad), proposal("Linked x to y", bad)]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "a", "Ann");
        await models.processModel(REF);
        expect(state(db).statements[0]?.status).toBe("failed");
        expect(state(db).statements[0]?.error).toStartWith("Invalid changes twice");
    });

    test("fails the Statement when PlantUML cannot draw the new Model, which stays as it was", async () => {
        const { proposer } = fakeChangeProposer([proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered"))]);
        const renderer = fakeDiagramRenderer({ kind: "renderFailed", message: "PlantUML server: HTTP 500" });
        const { db, models } = await setUp({ proposer, renderer });
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        expect(state(db).statements[0]).toMatchObject({ status: "failed", error: "PlantUML server: HTTP 500" });
        expect(state(db).model.elements).toEqual([]);
    });

    test("without an API Key fails the Statement at once, without asking Claude", async () => {
        const { proposer, calls } = fakeChangeProposer([]);
        const { db, models } = await setUp({ proposer, apiKey: null });
        await models.dictate(REF, "a", "Ann");
        await models.processModel(REF);
        expect(state(db).statements[0]).toMatchObject({
            status: "failed",
            failure: "noApiKey",
            error: "This Room has no API Key. Paste one, and this Model goes on by itself.",
        });
        expect(calls).toEqual([]);
    });

    test("after the API Key went unused for 30 days, fails the Statement saying when it was deleted", async () => {
        const { db, models, rooms } = await setUp();
        await rooms.deleteUnusedApiKeys(new Date(Date.UTC(2027, 0, 20)));
        await models.dictate(REF, "a", "Ann");
        await models.processModel(REF);
        expect(state(db).statements[0]).toMatchObject({
            failure: "noApiKey",
            error:
                "This Room's API Key went unused for 30 days and was deleted on January 20, 2027. " +
                "Paste one again, and this Model goes on by itself.",
        });
    });

    test("uses the API Key set when the Statement is processed, not when it was dictated", async () => {
        const { proposer, calls } = fakeChangeProposer([
            proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered")),
        ]);
        const { models, rooms } = await setUp({ proposer });
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        const newKey = `sk-ant-api03-New${"n".repeat(84)}nKey`;
        await rooms.setApiKey(ROOM, None, newKey);
        await models.processModel(REF);
        expect(calls.map((c) => c.apiKey)).toEqual([newKey]);
    });

    test("after the API Key was removed while Statements wait, fails the first of them as having no API Key", async () => {
        const { proposer, calls } = fakeChangeProposer([]);
        const { db, models, rooms } = await setUp({ proposer });
        await models.dictate(REF, "a", "Ann");
        await models.dictate(REF, "b", "Ann");
        await rooms.removeApiKey(ROOM);
        await models.processModel(REF);
        expect(state(db).statements.map((s) => [s.status, s.error])).toEqual([
            ["failed", "This Room has no API Key. Paste one, and this Model goes on by itself."],
            ["pending", null],
        ]);
        expect(calls).toEqual([]);
    });

    test("counts every request to Claude as a use of the API Key, also one that fails", async () => {
        const { proposer } = fakeChangeProposer([Err({ kind: "claudeBusy" })]);
        const { db, models } = await setUp({ proposer });
        const pasted = db.apiKey(ROOM)!.lastUsedAt;
        await models.dictate(REF, "a", "Ann");
        await models.processModel(REF);
        expect(db.apiKey(ROOM)!.lastUsedAt.getTime()).toBeGreaterThan(pasted.getTime());
    });

    test("queues again a Statement an interrupted run left processing", async () => {
        const { proposer } = fakeChangeProposer([proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered"))]);
        const { db, models } = await setUp({ proposer });
        db.writeBehindTheBack(REF, (s) => startProcessing(submit(s, { id: "a", text: "a", modeler: "Ann" }), "a"));
        await models.processModel(REF);
        expect(state(db).statements[0]?.status).toBe("done");
    });

    test("keeps Claude's result when a Statement was dictated meanwhile", async () => {
        const db0: { db?: ReturnType<typeof fakeDatabase> } = {};
        let call = 0;
        const proposer: ChangeProposer = {
            checkApiKey: () => Ok.EMPTY.toAsyncResult(),
            propose() {
                if (++call > 1) return Err({ kind: "claudeBusy" as const }).toAsyncResult();
                db0.db!.writeBehindTheBack(REF, (s) => submit(s, { id: "late", text: "late", modeler: "Bea" }));
                return proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered")).toAsyncResult();
            },
        };
        const { db, models } = await setUp({ proposer });
        db0.db = db;
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        expect(statuses(state(db))).toEqual([
            ["a pizza gets ordered", "done"],
            ["late", "failed"],
        ]);
        expect(state(db).model.elements.map((e) => e.label)).toEqual(["Pizza Ordered"]);
    });

    test("asks Claude once for each Statement, however many are dictated while its answer is saved", async () => {
        const texts = ["Statement 1", "Statement 2", "Statement 3", "Statement 4", "Statement 5", "Statement 6"];
        const { proposer, calls } = fakeChangeProposer(
            // Twice as many answers as needed: a Statement asked again shows in the calls.
            [...texts, ...texts].map((text, i) => proposal(`Added ${text}`, event(`e${i}`, text))),
        );
        const { db, models } = await setUp({
            proposer: {
                ...proposer,
                propose(key, input) {
                    // From the first answer on, another Statement is dictated right before each save.
                    db.beforeEachSave((ref) => {
                        const text = late.shift();
                        if (text) db.writeBehindTheBack(ref, (s) => submit(s, { id: text, text, modeler: "Bea" }));
                    });
                    return proposer.propose(key, input);
                },
            },
        });
        const late = texts.slice(1);
        await models.dictate(REF, texts[0]!, "Ann");
        // The second run is the next job, which the Statements dictated meanwhile sent.
        const runs = [await models.processModel(REF), await models.processModel(REF)];
        expect(calls.map((c) => c.input.statement)).toEqual(texts);
        expect(runs.every((run) => run.isOk())).toBe(true);
        expect(statuses(state(db))).toEqual(texts.map((text) => [text, "done"]));
        expect(state(db).model.elements.map((e) => e.label)).toEqual(texts);
    });

    test("of an unknown Model is not found", async () => {
        const { models } = await setUp();
        expect((await models.processModel({ room: ROOM, model: 9 })).unwrapErr()).toEqual({ kind: "notFound" });
    });

    test("drops Claude's result when the Statement is no longer being processed", async () => {
        const db0: { db?: ReturnType<typeof fakeDatabase> } = {};
        const proposer: ChangeProposer = {
            checkApiKey: () => Ok.EMPTY.toAsyncResult(),
            propose() {
                // As if another run had already finished this Statement.
                db0.db!.writeBehindTheBack(REF, (s) =>
                    fail(s, s.statements[0]!.id, { kind: "statement", reason: "taken over" }),
                );
                return proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered")).toAsyncResult();
            },
        };
        const { db, models } = await setUp({ proposer });
        db0.db = db;
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        expect(state(db).statements[0]).toMatchObject({ status: "failed", error: "taken over" });
        expect(state(db).model.elements).toEqual([]);
        expect(db.fired.map((e) => e.name)).not.toContain("fireModelChanged");
    });

    test("drops Claude's result and asks again when the Model changed meanwhile, as after an Undo", async () => {
        const db0: { db?: ReturnType<typeof fakeDatabase> } = {};
        let call = 0;
        const proposer: ChangeProposer = {
            checkApiKey: () => Ok.EMPTY.toAsyncResult(),
            propose() {
                if (++call === 1) {
                    db0.db!.writeBehindTheBack(REF, (s) => ({
                        ...s,
                        model: applyChanges(s.model, [event("eaten", "Pizza Eaten")]),
                    }));
                    return proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered")).toAsyncResult();
                }
                return proposal("Added Pizza Baked", event("baked", "Pizza Baked")).toAsyncResult();
            },
        };
        const { db, models } = await setUp({ proposer });
        db0.db = db;
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        expect(call).toBe(2);
        expect(state(db).statements[0]).toMatchObject({ status: "done", summary: "Added Pizza Baked" });
        expect(state(db).model.elements.map((e) => e.label)).toEqual(["Pizza Eaten", "Pizza Baked"]);
        expect(db.fired.filter((e) => e.name === "fireModelChanged")).toHaveLength(1);
    });
});

describe("Undo", () => {
    test("takes back the last processed Statement and fires modelChanged", async () => {
        const { proposer } = fakeChangeProposer([proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered"))]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        db.fired.length = 0;

        await models.undo(REF);

        expect(state(db)).toEqual(emptyState());
        expect(db.fired).toEqual([{ name: "fireModelChanged", ref: REF }]);
    });
});

describe("reading a Model", () => {
    test("finds a Model that exists, and nothing else", async () => {
        const { models } = await setUp();
        expect((await models.read(REF)).unwrap().state).toEqual(emptyState());
        expect((await models.read({ room: ROOM, model: 2 })).unwrapErr()).toEqual({ kind: "notFound" });
    });
});

/** A DiagramRenderer that counts its calls and fails while `failing` is set. */
function switchableRenderer() {
    const control = {
        calls: 0,
        failing: null as RenderError | null,
        /** Runs inside the next render, before it answers. */
        during: null as (() => Promise<void>) | null,
    };
    const renderer: DiagramRenderer = {
        render(puml) {
            control.calls++;
            const during = control.during;
            control.during = null;
            const answer = control.failing ? Err(control.failing) : Ok(`<svg>${puml.length}</svg>`);
            return new AsyncResult((during ?? (async () => {}))().then(() => answer));
        },
    };
    return { control, renderer };
}

describe("drawing a Model", () => {
    const component: Change = { op: "add_element", id: "cart", kind: "component", label: "Cart" };

    /** A Model with a Domain Event and a Component, so that both Views draw something. */
    async function drawable() {
        const { control, renderer } = switchableRenderer();
        const setup = await setUp({ renderer });
        setup.db.writeBehindTheBack(REF, (s) => ({
            ...s,
            model: applyChanges(s.model, [event("ordered", "Pizza Ordered"), component]),
        }));
        control.calls = 0;
        return { ...setup, control };
    }

    const drawingOf = async (models: Awaited<ReturnType<typeof setUp>>["models"], view: "time" | "responsibility") =>
        (await models.drawing(REF, view)).unwrap();

    test("stores both Views of the Model as it is now, with its version", async () => {
        const { db, models } = await drawable();

        expect((await models.drawModel(REF, { lastAttempt: false })).isOk()).toBe(true);

        const version = db.model(REF)!.version;
        for (const view of ["time", "responsibility"] as const) {
            const drawing = (await drawingOf(models, view)).unwrap();
            expect(drawing).toMatchObject({ version, error: null });
            expect(drawing.svg).toStartWith("<svg>");
        }
    });

    test("stores no SVG, without asking PlantUML, for a View with nothing to draw", async () => {
        const { control, renderer } = switchableRenderer();
        const { models } = await setUp({ renderer });

        await models.drawModel(REF, { lastAttempt: false });

        expect(control.calls).toBe(0);
        expect((await drawingOf(models, "time")).unwrap()).toEqual({ version: 1, hash: null, svg: null, error: null });
        expect((await drawingOf(models, "responsibility")).unwrap()).toEqual({
            version: 1,
            hash: null,
            svg: null,
            error: null,
        });
    });

    test("never replaces a drawing with one of an older version of the Model", async () => {
        const { db, models, control } = await drawable();
        // While this job draws, the Model changes and another job draws it first.
        control.during = async () => {
            db.writeBehindTheBack(REF, (s) => ({
                ...s,
                model: applyChanges(s.model, [event("baked", "Pizza Baked")]),
            }));
            await models.drawModel(REF, { lastAttempt: false });
        };

        await models.drawModel(REF, { lastAttempt: false });

        expect((await drawingOf(models, "time")).unwrap().version).toBe(db.model(REF)!.version);
    });

    test("fails before the last attempt, storing nothing, so that it is tried again", async () => {
        const { models, control } = await drawable();
        control.failing = { kind: "renderFailed", message: "PlantUML server: HTTP 500" };

        const drawn = await models.drawModel(REF, { lastAttempt: false });

        expect(drawn.unwrapErr()).toEqual({ kind: "renderFailed", message: "PlantUML server: HTTP 500" });
        expect(await drawingOf(models, "time")).toEqual(None);
    });

    test("on the last attempt stores why it failed, with the version, and keeps the last good SVG", async () => {
        const { db, models, control } = await drawable();
        await models.drawModel(REF, { lastAttempt: false });
        const good = (await drawingOf(models, "time")).unwrap();
        db.writeBehindTheBack(REF, (s) => ({ ...s, model: applyChanges(s.model, [event("baked", "Pizza Baked")]) }));
        control.failing = { kind: "renderFailed", message: "PlantUML server: timeout" };

        expect((await models.drawModel(REF, { lastAttempt: true })).isOk()).toBe(true);

        expect((await drawingOf(models, "time")).unwrap()).toEqual({
            ...good,
            version: db.model(REF)!.version,
            error: "PlantUML server: timeout",
        });
    });

    /** A Statement that is processed and changes nothing in the Model, as another process would write it. */
    const processNothing = (db: ReturnType<typeof fakeDatabase>) =>
        db.writeBehindTheBack(REF, (s) => {
            const queued = submit(s, { id: "nothing", text: "that's it for now", modeler: "Ann" });
            return complete(startProcessing(queued, "nothing"), "nothing", s.model, "no change");
        });

    test("asks PlantUML for nothing after a Statement that changes nothing drawn, and stores the new version", async () => {
        const { db, models, control } = await drawable();
        await models.drawModel(REF, { lastAttempt: false });
        const before = (await drawingOf(models, "time")).unwrap();
        control.calls = 0;

        processNothing(db);
        await models.drawModel(REF, { lastAttempt: false });

        expect(control.calls).toBe(0);
        const version = db.model(REF)!.version;
        expect(version).toBeGreaterThan(before.version);
        expect((await drawingOf(models, "time")).unwrap()).toEqual({ ...before, version });
        expect((await drawingOf(models, "responsibility")).unwrap().version).toBe(version);
    });

    test("asks PlantUML only for the View that changed", async () => {
        const { db, models, control } = await drawable();
        await models.drawModel(REF, { lastAttempt: false });
        const time = (await drawingOf(models, "time")).unwrap();
        const responsibility = (await drawingOf(models, "responsibility")).unwrap();
        control.calls = 0;

        // The Responsibility-based View leaves out a Domain Event that no Command leads to.
        db.writeBehindTheBack(REF, (s) => ({ ...s, model: applyChanges(s.model, [event("baked", "Pizza Baked")]) }));
        await models.drawModel(REF, { lastAttempt: false });

        expect(control.calls).toBe(1);
        expect((await drawingOf(models, "time")).unwrap().hash).not.toBe(time.hash);
        expect((await drawingOf(models, "responsibility")).unwrap().hash).toBe(responsibility.hash);
    });

    test("tries a failed drawing again after the next change, also when it is of the same content", async () => {
        const { db, models, control } = await drawable();
        await models.drawModel(REF, { lastAttempt: false });
        const good = (await drawingOf(models, "time")).unwrap();
        const drawnModel = db.model(REF)!.state.model;
        db.writeBehindTheBack(REF, (s) => ({ ...s, model: applyChanges(s.model, [event("baked", "Pizza Baked")]) }));
        control.failing = { kind: "renderFailed", message: "PlantUML server: timeout" };
        await models.drawModel(REF, { lastAttempt: true });
        control.failing = null;
        control.calls = 0;

        // Back to what the last good SVG shows; only the Time-based View had failed.
        db.writeBehindTheBack(REF, (s) => ({ ...s, model: drawnModel }));
        await models.drawModel(REF, { lastAttempt: false });

        expect(control.calls).toBe(1);
        expect((await drawingOf(models, "time")).unwrap()).toEqual({ ...good, version: db.model(REF)!.version });
    });

    test("tries again what never was drawn, after a Statement that changes nothing drawn", async () => {
        const { db, models, control } = await drawable();
        control.failing = { kind: "renderFailed", message: "PlantUML server: timeout" };
        await models.drawModel(REF, { lastAttempt: true });
        control.failing = null;

        processNothing(db);
        await models.drawModel(REF, { lastAttempt: false });

        expect((await drawingOf(models, "time")).unwrap()).toMatchObject({
            version: db.model(REF)!.version,
            svg: expect.stringContaining("<svg>"),
            error: null,
        });
    });

    test("a good drawing clears the error", async () => {
        const { db, models, control } = await drawable();
        control.failing = { kind: "renderFailed", message: "PlantUML server: timeout" };
        await models.drawModel(REF, { lastAttempt: true });
        control.failing = null;
        db.writeBehindTheBack(REF, (s) => ({ ...s, model: applyChanges(s.model, [event("baked", "Pizza Baked")]) }));

        await models.drawModel(REF, { lastAttempt: false });

        expect((await drawingOf(models, "time")).unwrap().error).toBeNull();
    });

    describe("with a Component that a Modeler can step inside", () => {
        const inside = async (models: Awaited<ReturnType<typeof setUp>>["models"]) =>
            (await models.drawing(REF, insideDiagram("cart"))).unwrap();

        test("draws its inside too", async () => {
            const { db, models } = await drawable();
            await models.drawModel(REF, { lastAttempt: false });
            expect((await inside(models)).unwrap()).toMatchObject({ version: db.model(REF)!.version, error: null });
        });

        test("deletes the drawing of its inside when it is removed", async () => {
            const { db, models } = await drawable();
            await models.drawModel(REF, { lastAttempt: false });
            const remove: Change = { op: "remove_element", id: "cart" };
            db.writeBehindTheBack(REF, (s) => ({ ...s, model: applyChanges(s.model, [remove]) }));
            await models.drawModel(REF, { lastAttempt: false });
            expect(await inside(models)).toEqual(None);
            expect((await drawingOf(models, "time")).isSome()).toBe(true);
        });

        test("completes the Statement although PlantUML can't draw its inside, and draws the Views", async () => {
            const broken: DiagramRenderer = {
                render: (puml) =>
                    puml.includes("package")
                        ? Err({ kind: "renderFailed" as const, message: "PlantUML server: HTTP 400" }).toAsyncResult()
                        : Ok("<svg/>").toAsyncResult(),
            };
            const { proposer } = fakeChangeProposer([proposal("Added Cart", component)]);
            const { db, models } = await setUp({ proposer, renderer: broken });
            await models.dictate(REF, "the cart is a component", "Ann");
            await models.processModel(REF);
            await models.drawModel(REF, { lastAttempt: true });

            expect(state(db).statements[0]).toMatchObject({ status: "done" });
            expect((await inside(models)).unwrap().error).toBe("PlantUML server: HTTP 400");
            for (const view of ["time", "responsibility"] as const) {
                expect((await drawingOf(models, view)).unwrap()).toMatchObject({ svg: "<svg/>", error: null });
            }
        });
    });

    test("of an unknown Model is not found", async () => {
        const { models } = await setUp();
        expect((await models.drawModel({ room: ROOM, model: 9 }, { lastAttempt: true })).unwrapErr()).toEqual({
            kind: "notFound",
        });
    });
});

describe("typing a Title", () => {
    const named = (title: string): Change => ({ op: "set_title", title });

    test("sets it and fires modelChanged; the same one again does neither", async () => {
        const { db, models } = await setUp();
        const saved = (await models.typeTitle(REF, " Order ")).unwrap();
        expect(saved.state.model).toMatchObject({ title: "Order", titleTyped: true });
        expect(state(db).statements).toEqual([]);
        expect(db.fired).toEqual([{ name: "fireModelChanged", ref: REF }]);
        const { version } = db.model(REF)!;
        await models.typeTitle(REF, "Order");
        expect(db.model(REF)?.version).toBe(version);
        expect(db.fired).toHaveLength(1);
    });

    test("of an unknown Model is not found", async () => {
        const { models } = await setUp();
        expect((await models.typeTitle({ room: ROOM, model: 9 }, "x")).unwrapErr()).toEqual({ kind: "notFound" });
    });

    /** Ann dictates a Statement. While Claude works on it the first time, `meanwhile` happens. */
    async function whileProcessing(
        meanwhile: (models: Awaited<ReturnType<typeof setUp>>["models"]) => PromiseLike<unknown>,
        before: string,
        ...changes: Change[]
    ) {
        let calls = 0;
        const holder: { models?: Awaited<ReturnType<typeof setUp>>["models"] } = {};
        const { db, models } = await setUp({
            proposer: {
                checkApiKey: () => Ok.EMPTY.toAsyncResult(),
                propose: () =>
                    new AsyncResult(
                        (async () => {
                            if (++calls === 1) await meanwhile(holder.models!);
                            return proposal("Added Pizza Ordered", ...changes);
                        })(),
                    ),
            },
        });
        holder.models = models;
        if (before) await models.typeTitle(REF, before);
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        (await models.processModel(REF)).unwrap();
        return { calls, db, models, ...state(db) };
    }
    const ordered = event("ordered", "Pizza Ordered");

    test("while a Statement is processed keeps both, and asks Claude once", async () => {
        const done = await whileProcessing((m) => m.typeTitle(REF, "Order"), "", ordered);
        expect(done.calls).toBe(1);
        expect(done.statements[0]?.status).toBe("done");
        expect(done.model).toMatchObject({ title: "Order", titleTyped: true });
        expect(done.model.elements.map((e) => e.label)).toEqual(["Pizza Ordered"]);
        // Undo takes back the Statement only.
        await done.models.undo(REF);
        expect(state(done.db).model).toMatchObject({ title: "Order", elements: [] });
    });

    test("meanwhile wins over the Title in Claude's answer", async () => {
        const done = await whileProcessing((m) => m.typeTitle(REF, "Order"), "", named("Checkout"), ordered);
        expect(done.calls).toBe(1);
        expect(done.model).toMatchObject({ title: "Order", titleTyped: true });
        expect(done.model.elements.map((e) => e.label)).toEqual(["Pizza Ordered"]);
    });

    test("and clearing it meanwhile asks Claude once too, and its Title counts", async () => {
        const cleared = await whileProcessing((m) => m.typeTitle(REF, ""), "Order", ordered);
        expect([cleared.calls, cleared.model.title]).toEqual([1, null]);
        const renamed = await whileProcessing((m) => m.typeTitle(REF, ""), "Order", named("Checkout"), ordered);
        expect([renamed.calls, renamed.model.title]).toEqual([1, "Checkout"]);
    });

    test("before, is replaced when the Statement sets another", async () => {
        const done = await whileProcessing(async () => {}, "Order", named("Checkout"));
        expect(done.model.title).toBe("Checkout");
        expect(done.model.titleTyped).toBeUndefined();
    });

    test("together with another change meanwhile asks Claude again", async () => {
        const db0: { db?: ReturnType<typeof fakeDatabase> } = {};
        const answers = [proposal("Added Pizza Ordered", ordered), proposal("Added Pizza Ordered", ordered)];
        const { proposer, calls } = fakeChangeProposer(answers);
        const { db, models } = await setUp({
            proposer: {
                ...proposer,
                propose(key, input) {
                    if (calls.length === 0) {
                        db0.db!.writeBehindTheBack(REF, (s) => ({
                            ...s,
                            model: applyChanges(s.model, [named("Order"), event("eaten", "Pizza Eaten")]),
                        }));
                    }
                    return proposer.propose(key, input);
                },
            },
        });
        db0.db = db;
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        expect(calls).toHaveLength(2);
        expect(state(db).model.elements.map((e) => e.label)).toEqual(["Pizza Eaten", "Pizza Ordered"]);
    });
});

describe("an Agent Question", () => {
    const ANNA = { id: "anna", name: "Anna's Claude" };
    const BEN = { id: "ben", name: "Ben's Claude" };
    const mayEnter = () => Ok.EMPTY.toAsyncResult();
    const ordered = event("ordered", "Pizza Ordered");
    type Models = Awaited<ReturnType<typeof setUp>>["models"];
    const ask = (models: Models, text: string, { agent = ANNA, element = null as string | null, ref = REF } = {}) =>
        models.ask(ref, { agent, text, element }, mayEnter);
    const reasonOf = async (asked: ReturnType<typeof ask>) => {
        const error = (await asked).unwrapErr();
        return error.kind === "agentQuestionRefused" ? error.reason : error.kind;
    };
    /** Model 1 with a Domain Event, and an empty Model 2. Without an API Key, and Claude would have no answer. */
    async function withEvent() {
        const setup = await setUp({ apiKey: null });
        setup.db.writeBehindTheBack(REF, (s) => ({ ...s, model: applyChanges(s.model, [ordered]) }));
        const second = (await setup.rooms.newModel({ room: ROOM, wall: 1 })).unwrap();
        return { ...setup, second };
    }

    test("adds its Hot Spot without an API Key and without asking Claude, and has the Model drawn", async () => {
        const { db, models } = await withEvent();
        const saved = (await ask(models, "Who orders?", { element: "m1/ordered" })).unwrap();
        expect(saved.state.model.elements.at(-1)).toMatchObject({ label: "Who orders?", attachedTo: "ordered" });
        expect(state(db).agentQuestions).toMatchObject([{ agent: ANNA, text: "Who orders?" }]);
        expect(state(db).statements).toEqual([]);
        expect(db.fired).toEqual([{ name: "fireModelChanged", ref: REF }]);
    });

    test("that is refused adds nothing and fires nothing", async () => {
        const { db, models, rooms, second } = await withEvent();
        const before = state(db);
        expect(await reasonOf(ask(models, ""))).toContain("1 to 200 characters");
        expect(await reasonOf(ask(models, "Who?", { element: "m1/gone" }))).toContain("no Element");
        expect(await reasonOf(ask(models, "Who?", { element: "m2/ordered" }))).toContain("another Model");
        expect(await reasonOf(ask(models, "Who?", { ref: { room: ROOM, model: 9 } }))).toBe("notFound");
        (await rooms.takeOff(second)).unwrap();
        expect(await reasonOf(ask(models, "Who?", { ref: second }))).toContain("taken off its Wall");
        expect(state(db)).toBe(before);
        expect(db.model(second)?.state).toEqual(emptyState());
        expect(db.fired.filter((e) => e.name === "fireModelChanged")).toEqual([]);
    });

    test("is refused if the agent may no longer enter, which is checked in the transaction that saves it", async () => {
        const { db, models } = await withEvent();
        const gone = await models.ask(REF, { agent: ANNA, text: "Who?", element: null }, ({ rooms }) =>
            rooms.find(ROOM).andThen(() => Err({ kind: "noAgent" as const })),
        );
        expect(gone.unwrapErr()).toEqual({ kind: "noAgent" });
        expect(state(db).agentQuestions).toEqual([]);
    });

    test("is refused while 5 of the same agent are open in the Room, until one of them isn't", async () => {
        const { models, rooms, second } = await withEvent();
        for (const n of [1, 2, 3]) (await ask(models, `q${n}`)).unwrap();
        for (const n of [4, 5]) (await ask(models, `q${n}`, { ref: second })).unwrap();
        expect(await reasonOf(ask(models, "sixth"))).toContain("5 Agent Questions are open");
        expect((await ask(models, "first of Ben", { agent: BEN })).isOk()).toBe(true);

        (await models.removeHotSpot(REF, 1)).unwrap();
        (await ask(models, "fifth again")).unwrap();
        expect(await reasonOf(ask(models, "sixth"))).toContain("5 Agent Questions are open");

        // Those of a Model that is taken off don't count, and hanging it back may lead to more than 5.
        (await rooms.takeOff(second)).unwrap();
        for (const n of [6, 7]) (await ask(models, `q${n}`)).unwrap();
        (await rooms.hangBack(second)).unwrap();
        expect(await reasonOf(ask(models, "eighth"))).toContain("7 Agent Questions are open");
        expect((await models.read(second)).unwrap().state.model.elements).toHaveLength(2);
    });

    test("is refused too when Undo brought some back, so that more than 5 are open", async () => {
        const { db, models } = await withEvent();
        for (const n of [1, 2, 3, 4, 5]) (await ask(models, `q${n}`)).unwrap();
        // A Statement resolves two of them.
        db.writeBehindTheBack(REF, (s) => {
            const resolved = [1, 2].map((n): Change => ({ op: "remove_element", id: `agent-question-${n}` }));
            const queued = startProcessing(submit(s, { id: "a", text: "anyone may order", modeler: "Ann" }), "a");
            return complete(queued, "a", applyChanges(s.model, resolved), "Resolved two Hot Spots");
        });
        for (const n of [6, 7]) (await ask(models, `q${n}`)).unwrap();
        (await models.undo(REF)).unwrap();
        expect(state(db).model.elements.filter((e) => e.kind === "hot_spot")).toHaveLength(7);
        expect(await reasonOf(ask(models, "eighth"))).toContain("7 Agent Questions are open");
    });

    test("loses its Hot Spot by the button, and has the Model drawn; again, it changes nothing", async () => {
        const { db, models } = await withEvent();
        await ask(models, "Who?");
        const removed = (await models.removeHotSpot(REF, 1)).unwrap();
        expect(removed.state.model.elements.map((e) => e.id)).toEqual(["ordered"]);
        expect(removed.state.agentQuestions).toHaveLength(1);
        expect(db.fired).toHaveLength(2);
        expect((await models.removeHotSpot(REF, 1)).unwrap().version).toBe(removed.version);
        expect(db.fired).toHaveLength(2);
    });

    describe("while Claude is thinking", () => {
        /** Processes a Statement with these changes, while `meanwhile` happens. */
        async function whileThinking(meanwhile: (models: Models) => Promise<unknown>, ...changes: Change[]) {
            const inputs: string[][] = [];
            const holder: { models?: Models } = {};
            const { db, models } = await setUp({
                proposer: {
                    checkApiKey: () => Ok.EMPTY.toAsyncResult(),
                    propose: (_, { model, earlierStatements }) =>
                        new AsyncResult(
                            (async () => {
                                inputs.push([...model.elements.map((e) => e.label), ...earlierStatements]);
                                await meanwhile(holder.models!);
                                return proposal("Added Pizza Ordered", ...changes);
                            })(),
                        ),
                },
            });
            holder.models = models;
            (await ask(models, "before")).unwrap();
            await models.dictate(REF, "a pizza gets ordered", "Ann");
            (await models.processModel(REF)).unwrap();
            return { db, models, inputs, ...state(db) };
        }

        test("is kept, and Claude is asked only once", async () => {
            const done = await whileThinking((m) => ask(m, "meanwhile").promise, ordered);
            // Claude sees the Hot Spot in the Model, and no earlier Statement.
            expect(done.inputs).toEqual([["before"]]);
            expect(done.statements).toMatchObject([{ status: "done", summary: "Added Pizza Ordered" }]);
            expect(done.model.elements.map((e) => e.label)).toEqual(["before", "Pizza Ordered", "meanwhile"]);
            (await done.models.undo(REF)).unwrap();
            expect(state(done.db).model.elements.map((e) => e.label)).toEqual(["before", "meanwhile"]);
        });

        test("its Hot Spot can be removed, also if Claude resolves it", async () => {
            const resolving: Change = { op: "remove_element", id: "agent-question-1" };
            const done = await whileThinking((m) => m.removeHotSpot(REF, 1).promise, ordered, resolving);
            expect(done.inputs).toHaveLength(1);
            expect(done.statements).toMatchObject([{ status: "done" }]);
            expect(done.model.elements.map((e) => e.label)).toEqual(["Pizza Ordered"]);
        });
    });
});

describe("a Model that refers to another one of its Room", () => {
    const ORDER: ModelRef = REF;
    const KITCHEN: ModelRef = { room: ROOM, model: 2 };
    const ANOTHER_ROOM = "ZbCdEfGhIjKlMnOpQr-_09";
    const refer: Change[] = [
        event("start", "Order Placed"),
        { op: "set_reference", id: "start", model: 1, original: "placed" },
    ];
    const named = { op: "set_title", title: "Order" } as const;

    /** Model 1 is the order Model; Model 2, the kitchen's, is empty. Claude's answers are for later Statements. */
    async function withTwoModels(proposer: ChangeProposer, renderer?: DiagramRenderer) {
        const setup = await setUp({ proposer, renderer });
        await setup.rooms.newModel({ room: ROOM, wall: 1 });
        setup.db.writeBehindTheBack(ORDER, (s) =>
            complete(
                submit(s, { id: "o1", text: "an order is placed", modeler: "Ann" }),
                "o1",
                applyChanges(s.model, [
                    named,
                    event("placed", "Order Placed"),
                    { op: "add_field", id: "f", of: "placed", name: "order ID", type: "text" },
                ]),
                "Added Order Placed",
            ),
        );
        const say = async (ref: ModelRef, text: string) => {
            await setup.models.dictate(ref, text, "Ann");
            await setup.models.processModel(ref);
            return setup.db.model(ref)!.state;
        };
        return { ...setup, say };
    }
    const changed = (db: ReturnType<typeof fakeDatabase>) =>
        db.fired.filter((e) => e.name.endsWith("Changed")).map((e) => [e.name, e.ref.model]);

    test("is drawn again when a Title is typed for the other one", async () => {
        const { db, models, say } = await withTwoModels(
            fakeChangeProposer([proposal("Added Order Placed", ...refer)]).proposer,
        );
        await say(KITCHEN, "it starts with Order Placed from Order");
        db.fired.length = 0;
        await models.typeTitle(ORDER, "Pizza Orders");
        expect(changed(db)).toEqual([
            ["fireModelChanged", 1],
            ["fireOriginalChanged", 2],
        ]);
        const kitchen = (await models.read(KITCHEN)).unwrap().state.model;
        expect(kitchen.elements[0]?.original?.title).toBe("Pizza Orders");
    });

    test("draws a Model anew when the aggregate that one of its IDs refers to is removed in another Model", async () => {
        const { proposer } = fakeChangeProposer([
            proposal("Added Menu", { op: "add_element", id: "menu", kind: "component", label: "Menu" }),
            proposal(
                "Added Baked with an ID of the Menu",
                { op: "add_element", id: "oven", kind: "component", label: "Oven" },
                {
                    op: "add_field",
                    id: "m",
                    of: "oven",
                    name: "menu ID",
                    type: "id",
                    identifies: "Menu",
                    refersTo: "menu",
                    refersToModel: 1,
                },
            ),
            proposal("Removed Menu", { op: "remove_element", id: "menu" }),
        ]);
        const { db, models, say } = await withTwoModels(proposer);
        await say(ORDER, "a component Menu");
        await say(KITCHEN, "the Oven has the ID of the Menu from the order Model");
        const drawn = async () => {
            await models.drawModel(KITCHEN, { lastAttempt: true });
            return (await models.drawing(KITCHEN, "inside/oven")).unwrap().unwrap().hash;
        };
        const before = await drawn();
        const stored = structuredClone(db.model(KITCHEN)!);
        db.fired.length = 0;

        await say(ORDER, "remove the Menu");

        expect(changed(db)).toEqual([
            ["fireModelChanged", 1],
            ["fireOriginalChanged", 2],
        ]);
        expect(await drawn()).not.toBe(before);
        expect(db.model(KITCHEN)).toEqual(stored);
        expect(db.model(ORDER)!.state.statements.at(-1)!.summary).toContain("Still referring to “Menu”: “Model 2”.");
    });

    test("keeps the Module that a Component is put into, until Undo or until the Module is removed", async () => {
        const storage = { room: ROOM, boundedContext: 1, module: 1 };
        const { proposer, calls } = fakeChangeProposer([
            proposal("Added Menu", { op: "add_element", id: "menu", kind: "component", label: "Menu" }),
            proposal("Put Menu into Storage", { op: "set_module", id: "menu", module: 1 }),
            proposal("Put Menu into Inbound", { op: "set_module", id: "menu", module: 2 }),
            proposal("Changed nothing here"),
        ]);
        const { rooms, models, say } = await withTwoModels(proposer);
        const module = async () => {
            const { elements } = (await models.read(ORDER)).unwrap().state.model;
            return elements.find((e) => e.id === "menu")?.moduleName;
        };
        for (const name of ["Storage", "Inbound"]) (await rooms.addModule(storage, name)).unwrap();
        await say(ORDER, "a component Menu");
        await say(ORDER, "the Menu belongs to the module Storage");
        expect(calls[1]!.input.modules).toEqual([
            { number: 1, name: "Storage" },
            { number: 2, name: "Inbound" },
        ]);
        expect(await module()).toBe("Storage");
        await say(ORDER, "no, to Inbound");
        expect(await module()).toBe("Inbound");
        await models.undo(ORDER);
        expect(await module()).toBe("Storage");

        (await rooms.removeModule(storage)).unwrap();
        expect(await module()).toBeUndefined();
        await say(ORDER, "uhm");
        const { input } = calls.at(-1)!;
        expect(input.modules).toEqual([{ number: 2, name: "Inbound" }]);
        expect(JSON.stringify(input.model)).not.toContain('"module"');
    });

    test("gives Claude the Room's other Models, and shows a change to the original without being written to", async () => {
        const { proposer, calls } = fakeChangeProposer([
            proposal("The kitchen starts with Order Placed", ...refer),
            proposal("Renamed it", { op: "rename_element", id: "placed", label: "Order Submitted" }),
            proposal("Added Baked", event("baked", "Pizza Baked")),
        ]);
        const { db, models, say } = await withTwoModels(proposer);
        await say(KITCHEN, "it starts with Order Placed from the order Model");
        expect(calls[0]!.input.otherModels).toEqual([
            {
                number: 1,
                title: "Order",
                boundedContext: "Default context",
                elements: [{ id: "placed", kind: "domain_event", name: "Order Placed" }],
                identifiables: [],
            },
        ]);
        await models.drawModel(KITCHEN, { lastAttempt: true });
        const drawn = async () => (await models.drawing(KITCHEN, "time")).unwrap().unwrap();
        const before = structuredClone(db.model(KITCHEN)!);
        const drawing = await drawn();
        db.fired.length = 0;

        await say(ORDER, "rename it");

        expect(db.model(KITCHEN)).toEqual(before);
        expect(changed(db)).toEqual([
            ["fireModelChanged", 1],
            ["fireOriginalChanged", 2],
        ]);
        const [start] = (await models.read(KITCHEN)).unwrap().state.model.elements;
        expect(start).toMatchObject({ label: "Order Submitted", original: { title: "Order" } });
        expect(start!.fields).toHaveLength(1);
        await models.drawModel(KITCHEN, { lastAttempt: true });
        expect((await drawn()).version).toBe(drawing.version);
        expect((await drawn()).hash).not.toBe(drawing.hash);

        // Claude knows the Element by the name that Modelers see, and what is stored stays as it was.
        await say(KITCHEN, "a pizza gets baked");
        expect(calls[2]!.input.model.elements[0]).toEqual({
            ...before.state.model.elements[0]!,
            label: "Order Submitted",
        });
        expect(db.model(KITCHEN)!.state.model.elements[0]).toEqual(before.state.model.elements[0]!);
    });

    test("is drawn again when its Component is described in another Model too, and when Undo ends that (#133)", async () => {
        const stockItem = (id: string): Change => ({ op: "add_element", id, kind: "component", label: "Stock Item" });
        const { proposer } = fakeChangeProposer([
            proposal("Added Stock Item", stockItem("item")),
            proposal("Added Stock Item", stockItem("stock")),
        ]);
        const { db, models, say } = await withTwoModels(proposer);
        const isTwice = async () =>
            (await models.read(KITCHEN)).unwrap().state.model.elements.some((e) => e.alsoDescribedIn !== undefined);
        await say(KITCHEN, "the stock item handles it");
        expect(await isTwice()).toBe(false);
        for (const [step, twice] of [
            [() => say(ORDER, "the stock item handles it"), true],
            [async () => (await models.undo(ORDER)).unwrap(), false],
        ] as const) {
            db.fired.length = 0;
            await step();
            expect(changed(db)).toEqual([
                ["fireModelChanged", 1],
                ["fireOriginalChanged", 2],
            ]);
            expect(await isTwice()).toBe(twice);
        }
        expect(JSON.stringify(db.model(KITCHEN))).not.toContain("alsoDescribedIn");
    });

    test("has the inside of its Policy drawn again when the original changes", async () => {
        const { proposer } = fakeChangeProposer([
            proposal(
                "Baking starts with Order Placed",
                ...refer,
                { op: "add_element", id: "bake", kind: "policy", label: "Bake" },
                { op: "add_link", from: "start", to: "bake" },
            ),
            proposal("Renamed it", { op: "rename_element", id: "placed", label: "Order Submitted" }),
        ]);
        const echo: DiagramRenderer = { render: (puml) => Ok(puml).toAsyncResult() };
        const { models, say } = await withTwoModels(proposer, echo);
        const inside = async () => {
            await models.drawModel(KITCHEN, { lastAttempt: true });
            return (await models.drawing(KITCHEN, insideDiagram("bake"))).unwrap().unwrap().svg;
        };
        await say(KITCHEN, "whenever Order Placed from the order Model happens, bake");
        expect(await inside()).toContain('class "Order Placed"');
        await say(ORDER, "rename it");
        expect(await inside()).toContain('class "Order Submitted"');
    });

    test("is named when the original is removed, and works again after Undo there", async () => {
        const { proposer } = fakeChangeProposer([
            proposal("The kitchen starts with Order Placed", ...refer),
            proposal("Removed Order Placed", { op: "remove_element", id: "placed" }),
        ]);
        const { db, models, say } = await withTwoModels(proposer);
        await say(KITCHEN, "it starts with Order Placed from the order Model");
        const start = async () => (await models.read(KITCHEN)).unwrap().state.model.elements[0]!;

        const order = await say(ORDER, "remove it");
        expect(order.statements.at(-1)!.summary).toBe(
            "Removed Order Placed. Still referring to “Order Placed”: “Model 2”.",
        );
        expect((await start()).original?.removed).toBe(true);

        db.fired.length = 0;
        await models.undo(ORDER);
        expect((await start()).original?.removed).toBeUndefined();
        expect(changed(db)).toEqual([
            ["fireModelChanged", 1],
            ["fireOriginalChanged", 2],
        ]);
    });

    test("is hidden while the original is private, also when an Undo brings the reference back", async () => {
        const { proposer } = fakeChangeProposer([
            proposal("The kitchen starts with Order Placed", ...refer),
            proposal(
                "It is private",
                {
                    op: "add_element",
                    id: "place",
                    kind: "command",
                    label: "Place Order",
                },
                {
                    op: "add_element",
                    id: "order",
                    kind: "component",
                    label: "Order",
                },
                { op: "add_link", from: "order", to: "placed", command: "place" },
                {
                    op: "set_private",
                    id: "placed",
                    private: true,
                },
            ),
            proposal("Order Placed belongs here", { op: "end_reference", id: "start" }),
        ]);
        const { db, models, say } = await withTwoModels(proposer);
        await say(KITCHEN, "it starts with Order Placed from the order Model");
        const start = async () => (await models.read(KITCHEN)).unwrap().state.model.elements[0]!;
        expect((await start()).fields).toHaveLength(1);

        db.fired.length = 0;
        const order = await say(ORDER, "Order Placed is private");
        expect(order.statements.at(-1)!.summary).toBe(
            "It is private. “Order Placed” is private now, but still referred to in “Model 2”.",
        );
        expect(changed(db)).toEqual([
            ["fireModelChanged", 1],
            ["fireOriginalChanged", 2],
        ]);
        const isHidden = async () => {
            const { fields, original } = await start();
            return fields === undefined && original?.private === true;
        };
        expect(await isHidden()).toBe(true);

        await say(KITCHEN, "Order Placed belongs to this Model");
        expect((await start()).reference).toBeUndefined();
        await models.undo(KITCHEN);
        expect(await isHidden()).toBe(true);

        await models.undo(ORDER);
        expect((await start()).fields).toHaveLength(1);
    });

    test("can refer to a Model that is taken off its Wall", async () => {
        const { proposer } = fakeChangeProposer([proposal("The kitchen starts with Order Placed", ...refer)]);
        const { rooms, models, say } = await withTwoModels(proposer);
        await rooms.takeOff(ORDER);
        await say(KITCHEN, "it starts with Order Placed from the order Model");
        const [start] = (await models.read(KITCHEN)).unwrap().state.model.elements;
        expect(start!.original).toEqual({ model: 1, element: "placed", title: "Order" });
    });

    test("says where to dictate a change to the original, and changes nothing", async () => {
        const { proposer } = fakeChangeProposer([
            proposal("The kitchen starts with Order Placed", ...refer),
            proposal("Renamed it", { op: "rename_element", id: "start", label: "Order Placed" }),
        ]);
        const { db, say } = await withTwoModels(proposer);
        const before = (await say(KITCHEN, "it starts with Order Placed from the order Model")).model;
        db.fired.length = 0;
        const after = await say(KITCHEN, "rename Order Placed to Order Received");
        expect(after.model).toEqual(before);
        expect(after.statements.at(-1)!.summary).toBe(
            "“Order Placed” stays as it is here: dictate changes to its name or fields in “Order”.",
        );
        expect(changed(db)).toEqual([]);
    });

    test("never refers to a Model of another Room, whatever Claude returns", async () => {
        // Model 3 exists in another Room only, with an Element of that ID.
        const targets = [3, `${ANOTHER_ROOM}/3`, `../${ANOTHER_ROOM}/models/3`, { room: ANOTHER_ROOM, model: 3 }];
        for (const target of targets) {
            const bad = proposal("Refers to it", event("start", "Order Placed"), {
                op: "set_reference",
                id: "start",
                model: target as number,
                original: "placed",
            });
            const { proposer, calls } = fakeChangeProposer([bad, bad]);
            const { db, say } = await withTwoModels(proposer);
            const stranger = roomService({
                transactions: db.transactions,
                newRoomId: () => ANOTHER_ROOM,
                changeProposer: proposer,
            });
            await stranger.create("Secret Room");
            for (let i = 0; i < 3; i++) await stranger.newModel({ room: ANOTHER_ROOM, wall: 1 });
            db.writeBehindTheBack({ room: ANOTHER_ROOM, model: 3 }, (s) => ({
                ...s,
                model: applyChanges(s.model, [event("placed", "Secret Event")]),
            }));

            const kitchen = await say(KITCHEN, "it starts with Order Placed from the secret Model");

            expect(kitchen.statements[0]).toMatchObject({ status: "failed" });
            expect(kitchen.model.elements).toEqual([]);
            expect(JSON.stringify(calls)).not.toContain("Secret Event");
        }
    });

    test("refers to the Models of its own Room, where another Room has one with the same number", async () => {
        const { proposer } = fakeChangeProposer([proposal("The kitchen starts with Order Placed", ...refer)]);
        const { db, models, say } = await withTwoModels(proposer);
        const stranger = roomService({
            transactions: db.transactions,
            newRoomId: () => ANOTHER_ROOM,
            changeProposer: proposer,
        });
        await stranger.create("Secret Room");
        await stranger.newModel({ room: ANOTHER_ROOM, wall: 1 });
        db.writeBehindTheBack({ room: ANOTHER_ROOM, model: 1 }, (s) => ({
            ...s,
            model: applyChanges(s.model, [event("placed", "Secret Event")]),
        }));
        await say(KITCHEN, "it starts with Order Placed from the order Model");
        expect((await models.read(KITCHEN)).unwrap().state.model.elements[0]!.label).toBe("Order Placed");
    });

    describe("when the other Model changes while Claude is thinking", () => {
        /** Claude's first answer comes after `meanwhile`. */
        async function whileThinking(
            answers: Result<Proposal, ProposeError>[],
            meanwhile: (db: ReturnType<typeof fakeDatabase>) => void,
        ) {
            const { proposer, calls } = fakeChangeProposer(answers);
            const db0: { db?: ReturnType<typeof fakeDatabase> } = {};
            const setup = await withTwoModels({
                ...proposer,
                propose(key, input) {
                    if (calls.length === 0) meanwhile(db0.db!);
                    return proposer.propose(key, input);
                },
            });
            db0.db = setup.db;
            return { ...setup, calls, kitchen: await setup.say(KITCHEN, "Order Placed from the order Model") };
        }
        const change = (db: ReturnType<typeof fakeDatabase>, ref: ModelRef, ...changes: Change[]) =>
            db.writeBehindTheBack(ref, (s) => ({ ...s, model: applyChanges(s.model, changes) }));

        test("asks again if the original is gone", async () => {
            const { calls, kitchen } = await whileThinking(
                [proposal("Refers to it", ...refer), proposal("Asks for it", event("start", "Order Placed"))],
                (db) => change(db, ORDER, { op: "remove_element", id: "placed" }),
            );
            expect(calls).toHaveLength(2);
            expect(kitchen.statements[0]).toMatchObject({ status: "done", summary: "Asks for it" });
        });

        test("asks again if the original began to refer to an Element of this Model", async () => {
            const { calls } = await whileThinking(
                [proposal("Refers to it", ...refer), proposal("Leaves it out", event("start", "Order Placed"))],
                (db) =>
                    db.writeBehindTheBack(ORDER, (s) => ({
                        ...s,
                        model: {
                            ...s.model,
                            elements: s.model.elements.map((e) => ({
                                ...e,
                                reference: { model: 2, element: "start" },
                            })),
                        },
                    })),
            );
            expect(calls).toHaveLength(2);
        });

        test("takes the name the original has by then", async () => {
            const { calls, kitchen } = await whileThinking([proposal("Refers to it", ...refer)], (db) =>
                change(db, ORDER, { op: "rename_element", id: "placed", label: "Order Submitted" }),
            );
            expect(calls).toHaveLength(1);
            expect(kitchen.model.elements[0]!.label).toBe("Order Submitted");
        });
    });
});
