import { describe, expect, test } from "bun:test";
import { AsyncResult, Err, None, Ok, type Result } from "ts-results-es";
import { applyChanges, type Change } from "../domain/model";
import type { ModelRef } from "../domain/repositories";
import { emptyState, fail, type State, startProcessing, submit } from "../domain/state";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "./fakes";
import { modelService } from "./model-service";
import type { ChangeProposer, DiagramRenderer, Proposal, ProposeError, RenderError } from "./ports";
import { roomService } from "./room-service";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const REF: ModelRef = { room: ROOM, model: 1 };

const event = (id: string, label: string): Change => ({ op: "add_element", id, kind: "domain_event", label });
const proposal = (summary: string, ...changes: Change[]): Result<Proposal, ProposeError> =>
    Ok({ summary, language: "en", changes });

async function setUp(options: { proposer?: ChangeProposer; renderer?: DiagramRenderer; apiKey?: string | null } = {}) {
    const db = fakeDatabase();
    const rooms = roomService({ transactions: db.transactions, newRoomId: () => ROOM });
    await rooms.create("Pizza Shop");
    await rooms.newModel({ room: ROOM, wall: 1 });
    let ids = 0;
    const models = modelService({
        transactions: db.transactions,
        changeProposer: options.proposer ?? fakeChangeProposer([]).proposer,
        diagramRenderer: options.renderer ?? fakeDiagramRenderer(),
        newStatementId: () => `s${++ids}`,
        hostApiKey: options.apiKey === undefined ? "sk-host" : options.apiKey,
    });
    return { db, models };
}

const state = (db: ReturnType<typeof fakeDatabase>) => db.model(REF)!.state;
const statuses = (s: State) => s.statements.map((x) => [x.text, x.status]);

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
        return fail(startProcessing(next, "a"), "a", "boom");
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
    test("works through the queued Statements in order, with the host's API Key", async () => {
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
            ["sk-host", "a pizza gets ordered", []],
            ["sk-host", "then it is baked", ["a pizza gets ordered"]],
        ]);
    });

    test("fires modelChanged for each processed Statement, and not for a failed one", async () => {
        const { proposer } = fakeChangeProposer([
            proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered")),
            Err({ kind: "claudeBusy", message: "Claude is busy" }),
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
        expect(db.fired).toEqual([]);
    });

    test("fails a Statement Claude could not handle, and stops there", async () => {
        const { proposer } = fakeChangeProposer([Err({ kind: "claudeBusy", message: "Claude is busy" })]);
        const { db, models } = await setUp({ proposer });
        await models.dictate(REF, "a", "Ann");
        await models.dictate(REF, "b", "Ann");
        await models.processModel(REF);
        expect(state(db).statements.map((s) => [s.status, s.error])).toEqual([
            ["failed", "Claude is busy"],
            ["pending", null],
        ]);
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

    test("without an API Key fails the Statement without asking Claude", async () => {
        const { proposer, calls } = fakeChangeProposer([]);
        const { db, models } = await setUp({ proposer, apiKey: null });
        await models.dictate(REF, "a", "Ann");
        await models.processModel(REF);
        expect(state(db).statements[0]?.status).toBe("failed");
        expect(calls).toEqual([]);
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
            propose() {
                if (++call > 1) return Err({ kind: "claudeBusy" as const, message: "busy" }).toAsyncResult();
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

    test("drops Claude's result when the Statement is no longer being processed", async () => {
        const db0: { db?: ReturnType<typeof fakeDatabase> } = {};
        const proposer: ChangeProposer = {
            propose() {
                // As if another run had already finished this Statement.
                db0.db!.writeBehindTheBack(REF, (s) => fail(s, s.statements[0]!.id, "taken over"));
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

describe("the Models on a Wall", () => {
    const WALL = { room: ROOM, wall: 1 };

    test("oldest first are its Models in the order they were made, each with its Title and Statements but the failed ones", async () => {
        const { db, models } = await setUp();
        await roomService({ transactions: db.transactions, newRoomId: () => ROOM }).newModel(WALL);
        db.writeBehindTheBack({ room: ROOM, model: 2 }, (s) => ({
            ...s,
            model: applyChanges(s.model, [{ op: "set_title", title: "Pizza Delivery" }]),
        }));
        db.writeBehindTheBack(REF, (s) => {
            let next = submit(submit(s, { id: "a", text: "a pizza gets ordered", modeler: "Ann" }), {
                id: "b",
                text: "it gets baked",
                modeler: "Ann",
            });
            next = startProcessing(next, "a");
            next = fail(next, "a", "Claude is busy");
            return submit(next, { id: "c", text: "it gets delivered", modeler: "Ann" });
        });

        const modelsOnWall = (await models.modelsOnWall(WALL, "oldestFirst")).unwrap();

        expect(modelsOnWall.map((m) => [m.number, m.version, m.model.title, m.statementCount])).toEqual([
            [1, 2, null, 2],
            [2, 2, "Pizza Delivery", 0],
        ]);
        const alphabetic = (await models.modelsOnWall(WALL, "alphabetic")).unwrap();
        expect(alphabetic.map((m) => m.number)).toEqual([2, 1]);
        const newestFirst = (await models.modelsOnWall(WALL, "newestFirst")).unwrap();
        expect(newestFirst.map((m) => m.number)).toEqual([2, 1]);
    });

    test("count a processed Statement, and carry each View's drawing without its SVG", async () => {
        const { db, models } = await setUp({
            proposer: fakeChangeProposer([proposal("Added Pizza Ordered", event("ordered", "Pizza Ordered"))]).proposer,
        });
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        expect((await models.modelsOnWall(WALL, "oldestFirst")).unwrap()[0]?.drawings.time).toEqual(None);

        await models.drawModel(REF, { lastAttempt: false });

        const [modelOnWall] = (await models.modelsOnWall(WALL, "oldestFirst")).unwrap();
        const version = db.model(REF)!.version;
        expect(modelOnWall?.statementCount).toBe(1);
        expect(modelOnWall?.drawings.time.unwrap()).toEqual({ version, hasSvg: true, error: null });
        expect(modelOnWall?.drawings.responsibility.unwrap()).toEqual({ version, hasSvg: false, error: null });
    });

    test("are none on a new Room's Wall", async () => {
        const db = fakeDatabase();
        await roomService({ transactions: db.transactions, newRoomId: () => ROOM }).create("Pizza Shop");
        const models = modelService({
            transactions: db.transactions,
            changeProposer: fakeChangeProposer([]).proposer,
            diagramRenderer: fakeDiagramRenderer(),
            newStatementId: () => "s",
            hostApiKey: null,
        });
        expect((await models.modelsOnWall(WALL, "oldestFirst")).unwrap()).toEqual([]);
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
        expect((await drawingOf(models, "time")).unwrap()).toEqual({ version: 1, svg: null, error: null });
        expect((await drawingOf(models, "responsibility")).unwrap()).toEqual({ version: 1, svg: null, error: null });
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
        const good = (await drawingOf(models, "time")).unwrap().svg;
        db.writeBehindTheBack(REF, (s) => ({ ...s, model: applyChanges(s.model, [event("baked", "Pizza Baked")]) }));
        control.failing = { kind: "renderFailed", message: "PlantUML server: timeout" };

        expect((await models.drawModel(REF, { lastAttempt: true })).isOk()).toBe(true);

        expect((await drawingOf(models, "time")).unwrap()).toEqual({
            version: db.model(REF)!.version,
            svg: good,
            error: "PlantUML server: timeout",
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

    test("of an unknown Model is not found", async () => {
        const { models } = await setUp();
        expect((await models.drawModel({ room: ROOM, model: 9 }, { lastAttempt: true })).unwrapErr()).toEqual({
            kind: "notFound",
        });
    });
});
