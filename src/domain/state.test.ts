import { describe, expect, test } from "bun:test";
import type { Failure } from "./failure";
import { applyChanges, type Change, type Element, emptyModel, type Model, typeTitle } from "./model";
import {
    askIn,
    canUndo,
    changedElements,
    complete,
    emptyState,
    fail,
    failInterrupted,
    firstFailed,
    historyOf,
    insideAsHint,
    modelerName,
    modelToChange,
    nextToProcess,
    processedStatements,
    recordTimes,
    remove,
    removeHotSpotIn,
    requeueInterrupted,
    retry,
    retryKeyFailure,
    type State,
    startProcessing,
    stillFits,
    submit,
    typeTitleIn,
    undo,
} from "./state";

let ids = 0;
/** Dictates a Statement as Modeler Ann, with a fresh ID. */
const dictate = (state: State, text: string, modeler = "Ann"): State =>
    submit(state, { id: `s${++ids}`, text, modeler });

const withStatements = (...texts: string[]): State => texts.reduce((s, t) => dictate(s, t), emptyState());

function processNext(state: State, label: string): State {
    const next = nextToProcess(state)!;
    const s = startProcessing(state, next.id);
    const model = applyChanges(s.model, [{ op: "add_element", id: label, kind: "domain_event", label }]);
    return complete(s, next.id, model, `Added ${label}`);
}

describe("submitting", () => {
    test("appends a pending Statement, oldest first", () => {
        const s = withStatements("first", "second");
        expect(s.statements.map((x) => [x.text, x.status])).toEqual([
            ["first", "pending"],
            ["second", "pending"],
        ]);
    });

    test("ignores an empty Statement", () => {
        expect(dictate(emptyState(), "   ").statements).toHaveLength(0);
    });

    test("keeps the given ID and the Modeler who dictated it", () => {
        const s = submit(emptyState(), { id: "abc", text: " the customer books a ticket ", modeler: "Bea" });
        expect(s.statements[0]).toMatchObject({ id: "abc", text: "the customer books a ticket", modeler: "Bea" });
    });
});

describe("since when a Statement has its status", () => {
    const minute = (m: number) => new Date(Date.UTC(2026, 11, 8, 10, m));
    const sinceOf = (state: State) => state.statements.map((s) => s.since);

    test("is recorded for a new Statement, and again whenever its status changes", () => {
        const empty = emptyState();
        const waiting = recordTimes(empty, submit(empty, { id: "a", text: "first", modeler: "Ann" }), minute(1));
        expect(sinceOf(waiting)).toEqual([minute(1)]);
        const processing = recordTimes(waiting, startProcessing(waiting, "a"), minute(2));
        const failed = recordTimes(processing, fail(processing, "a", { kind: "claudeBusy" }), minute(3));
        expect(sinceOf(failed)).toEqual([minute(3)]);
        const retried = recordTimes(failed, retry(failed, "a"), minute(4));
        expect(sinceOf(retried)).toEqual([minute(4)]);
    });

    test("goes on from the dictation while it waits and is processed, also when it is interrupted and queued again", () => {
        const empty = emptyState();
        const waiting = recordTimes(empty, submit(empty, { id: "a", text: "first", modeler: "Ann" }), minute(1));
        const processing = recordTimes(waiting, startProcessing(waiting, "a"), minute(2));
        expect(sinceOf(processing)).toEqual([minute(1)]);
        const again = recordTimes(processing, requeueInterrupted(processing), minute(3));
        expect(sinceOf(again)).toEqual([minute(1)]);
    });

    test("stays while only another Statement changes, also when it was never recorded", () => {
        const old = submit(emptyState(), { id: "old", text: "first", modeler: "Ann" });
        const next = recordTimes(old, submit(old, { id: "new", text: "second", modeler: "Ann" }), minute(1));
        expect(sinceOf(next)).toEqual([null, minute(1)]);
    });

    test("starts again for those that waited behind a failed Statement, once that is retried or removed", () => {
        const empty = emptyState();
        const queued = ["a", "b"].reduce((s, id) => submit(s, { id, text: id, modeler: "Ann" }), empty);
        const waiting = recordTimes(empty, queued, minute(1));
        const failed = recordTimes(waiting, fail(waiting, "a", { kind: "claudeBusy" }), minute(2));
        expect(sinceOf(failed)).toEqual([minute(2), minute(1)]);
        const another = submit(failed, { id: "c", text: "c", modeler: "Ann" });
        const longer = recordTimes(failed, another, minute(3));
        expect(sinceOf(longer)).toEqual([minute(2), minute(1), minute(3)]);
        expect(sinceOf(recordTimes(longer, retry(longer, "a"), minute(30)))).toEqual([
            minute(30),
            minute(30),
            minute(30),
        ]);
        expect(sinceOf(recordTimes(longer, remove(longer, "a"), minute(30)))).toEqual([minute(30), minute(30)]);
    });

    test("leaves a State that didn't change as it is", () => {
        const state = withStatements("first");
        expect(recordTimes(state, state, minute(1))).toBe(state);
    });
});

describe("the place a Statement was dictated in", () => {
    const model = applyChanges(emptyModel(), [
        { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
        { op: "add_element", id: "billing", kind: "policy", label: "Billing" },
        { op: "add_element", id: "bank", kind: "system", label: "Bank" },
        { op: "add_element", id: "paid", kind: "domain_event", label: "Paid" },
    ]);
    const dictatedIn = (inside: string | null | undefined) =>
        submit({ ...emptyState(), model }, { id: "s", text: "it has a delivery address", modeler: "Ann", inside });
    const placeOf = (state: State) => state.statements[0]?.inside;

    test.each(["cart", "billing", "bank"])("is the Element whose inside was open: %s", (id) => {
        expect(placeOf(dictatedIn(id))).toBe(id);
    });

    test("is a View when no inside was open", () => {
        expect(placeOf(dictatedIn(null))).toBeNull();
        expect(placeOf(dictatedIn(undefined))).toBeNull();
    });

    test("is a View when the Model has no such Element, or one without an inside", () => {
        for (const id of ["gone", "paid", "", "time"]) expect(placeOf(dictatedIn(id))).toBeNull();
    });

    test("stays after a failure and a Retry", () => {
        const failed = fail(startProcessing(dictatedIn("cart"), "s"), "s", { kind: "statement", reason: "boom" });
        expect(placeOf(retry(failed, "s"))).toBe("cart");
    });

    test("is no hint any more once the Element is gone, or has no inside", () => {
        const statement = dictatedIn("cart").statements[0]!;
        const gone = applyChanges(model, [{ op: "remove_element", id: "cart" }]);
        const replaced = applyChanges(gone, [{ op: "add_element", id: "cart", kind: "domain_event", label: "Cart" }]);
        expect(insideAsHint(model, statement)).toBe("cart");
        expect(insideAsHint(gone, statement)).toBeNull();
        expect(insideAsHint(replaced, statement)).toBeNull();
    });
});

describe("processing order", () => {
    test("Statements are processed strictly in order, one at a time", () => {
        let s = withStatements("a", "b");
        expect(nextToProcess(s)?.text).toBe("a");
        s = startProcessing(s, nextToProcess(s)!.id);
        expect(nextToProcess(s)).toBeNull();
    });

    test("Statements behind a failed one wait", () => {
        let s = withStatements("a", "b");
        s = fail(startProcessing(s, s.statements[0]!.id), s.statements[0]!.id, { kind: "statement", reason: "boom" });
        expect(nextToProcess(s)).toBeNull();
        s = retry(s, s.statements[0]!.id);
        expect(nextToProcess(s)?.text).toBe("a");
    });

    test("removing a failed Statement lets the queue go on", () => {
        let s = withStatements("a", "b");
        s = fail(startProcessing(s, s.statements[0]!.id), s.statements[0]!.id, { kind: "statement", reason: "boom" });
        s = remove(s, s.statements[0]!.id);
        expect(s.statements.map((x) => x.text)).toEqual(["b"]);
        expect(nextToProcess(s)?.text).toBe("b");
    });

    test("a failed Statement leaves the Model unchanged", () => {
        let s = processNext(withStatements("a", "b"), "A");
        const model = s.model;
        s = fail(startProcessing(s, s.statements[1]!.id), s.statements[1]!.id, { kind: "statement", reason: "boom" });
        expect(s.model).toEqual(model);
        expect(s.statements[1]!.error).toBe("boom");
    });

    test("the failed Statement that blocks the queue is the first failed one", () => {
        let s = processNext(withStatements("a", "b", "c"), "A");
        expect(firstFailed(s)).toBeNull();
        s = fail(startProcessing(s, s.statements[1]!.id), s.statements[1]!.id, { kind: "statement", reason: "boom" });
        expect(firstFailed(s)?.text).toBe("b");
    });
});

describe("failing", () => {
    test("keeps the failure's kind and its message", () => {
        let s = withStatements("a");
        const id = s.statements[0]!.id;
        s = fail(startProcessing(s, id), id, { kind: "claudeBusy" });
        expect(s.statements[0]).toMatchObject({
            status: "failed",
            failure: "claudeBusy",
            error: "Claude is busy. Try again in a minute.",
        });
    });

    test("a reason alone is the Statement's own failure", () => {
        let s = withStatements("a");
        const id = s.statements[0]!.id;
        s = fail(startProcessing(s, id), id, { kind: "statement", reason: "boom" });
        expect(s.statements[0]).toMatchObject({ failure: "statement", error: "boom" });
    });

    test("Retry forgets the failure", () => {
        let s = withStatements("a");
        const id = s.statements[0]!.id;
        s = retry(fail(startProcessing(s, id), id, { kind: "claudeBusy" }), id);
        expect(s.statements[0]).toMatchObject({ status: "pending", failure: null, error: null });
    });
});

describe("a new API Key", () => {
    const failedOn = (failure: Failure): State => {
        let s = withStatements("a", "b");
        const id = s.statements[0]!.id;
        s = fail(startProcessing(s, id), id, failure);
        return s;
    };

    test("retries the failed Statement that the API Key stopped", () => {
        for (const failure of [
            { kind: "noApiKey", deletedAt: null },
            { kind: "apiKeyRefused", hint: "sk-ant-api03-R2D…igAA" },
            { kind: "outOfCredit", tierSpendCap: true },
        ] satisfies Failure[]) {
            const s = retryKeyFailure(failedOn(failure));
            expect(s.statements.map((x) => x.status)).toEqual(["pending", "pending"]);
        }
    });

    test("leaves a Statement that failed for another reason stopped", () => {
        for (const failure of [{ kind: "claudeBusy" }, { kind: "statement", reason: "boom" }] satisfies Failure[]) {
            const s = failedOn(failure);
            expect(retryKeyFailure(s)).toBe(s);
        }
    });

    test("changes nothing in a Model that no failure stops", () => {
        const s = withStatements("a");
        expect(retryKeyFailure(s)).toBe(s);
    });
});

describe("completing", () => {
    test("stores the new Model and the summary", () => {
        const s = processNext(withStatements("a"), "A");
        expect(s.model.elements.map((e) => e.id)).toEqual(["A"]);
        expect(s.statements[0]).toMatchObject({ status: "done", summary: "Added A" });
        expect(processedStatements(s)).toEqual(["a"]);
    });
});

describe("Undo", () => {
    test("restores the snapshot taken before the last processed Statement and removes it", () => {
        let s = processNext(processNext(withStatements("a", "b"), "A"), "B");
        s = undo(s);
        expect(s.statements.map((x) => x.text)).toEqual(["a"]);
        expect(s.model.elements.map((e) => e.id)).toEqual(["A"]);
    });

    test.each(["command", "actor"] as const)("takes back the fields of a %s", (kind) => {
        const element: Element = { id: "c", kind, label: "Add Pizza", role: null };
        const before: Model = { title: null, elements: [element], links: [] };
        const after = applyChanges(before, [{ op: "add_field", id: "q", of: "c", name: "quantity" }]);
        expect(after.elements[0]!.fields).toHaveLength(1);
        const s = { ...withStatements("x"), model: before };
        const id = s.statements[0]!.id;
        expect(undo(complete(startProcessing(s, id), id, after, "summary")).model).toEqual(before);
    });

    test("can be repeated all the way back to an empty Model", () => {
        let s = processNext(processNext(withStatements("a", "b"), "A"), "B");
        s = undo(undo(s));
        expect(s.statements).toEqual([]);
        expect(s.model).toEqual(emptyModel());
        expect(canUndo(s)).toBe(false);
    });

    test("is disabled while a Statement is queued, being processed, or failed", () => {
        let s = processNext(withStatements("a"), "A");
        expect(canUndo(s)).toBe(true);
        s = dictate(s, "b");
        expect(canUndo(s)).toBe(false);
        const id = s.statements[1]!.id;
        s = startProcessing(s, id);
        expect(canUndo(s)).toBe(false);
        s = fail(s, id, { kind: "statement", reason: "boom" });
        expect(canUndo(s)).toBe(false);
        expect(undo(s)).toBe(s);
    });
});

describe("the Elements the last Statement changed", () => {
    const el = (id: string, patch: Partial<Element> = {}): Element => ({
        id,
        kind: "command",
        label: id,
        role: null,
        ...patch,
    });
    const model = (elements: Element[], links: Model["links"] = []): Model => ({ title: null, elements, links });

    /** The State after one Statement turned `before` into `after`. */
    function processed(before: Model, after: Model): State {
        const s = { ...withStatements("x"), model: before };
        const id = s.statements[0]!.id;
        return complete(startProcessing(s, id), id, after, "summary");
    }

    test("lists the added Elements", () => {
        const s = processed(model([el("A")]), model([el("A"), el("B"), el("C")]));
        expect(changedElements(s)).toEqual(["B", "C"]);
    });

    test.each<[string, Partial<Element>, Partial<Element>]>([
        ["its label", { label: "old" }, { label: "new" }],
        ["its kind", { kind: "command" }, { kind: "policy" }],
        ["its role", { role: null }, { role: "trigger" }],
        ["the System or Component handling it", { handledBy: "S1" }, { handledBy: "S2" }],
        [
            "the Command it results from",
            { kind: "domain_event", resultsFrom: "C1" },
            { kind: "domain_event", resultsFrom: "C2" },
        ],
        [
            "what a Hot Spot is attached to",
            { kind: "hot_spot", attachedTo: null },
            { kind: "hot_spot", attachedTo: "C1" },
        ],
        ["a field", { fields: [] }, { fields: [{ id: "q", name: "quantity", type: null }] }],
        ["that it carries no data", {}, { fields: [] }],
        ["the System under Design marking", { kind: "system" }, { kind: "system", systemUnderDesign: true }],
    ])("lists an Element if %s changed", (_, old, now) => {
        const s = processed(model([el("A"), el("B", old)]), model([el("A"), el("B", now)]));
        expect(changedElements(s)).toEqual(["B"]);
    });

    test("lists both ends of an added Link, in Model order", () => {
        const elements = [el("A"), el("B"), el("C"), el("D")];
        const s = processed(
            model(elements, [{ from: "A", to: "B" }]),
            model(elements, [
                { from: "A", to: "B" },
                { from: "D", to: "B" },
            ]),
        );
        expect(changedElements(s)).toEqual(["B", "D"]);
    });

    test("lists both ends of a Link added for another Command", () => {
        const elements = [el("R", { kind: "read_model" }), el("P", { kind: "actor" })];
        const s = processed(
            model(elements, [{ from: "R", to: "P", command: "C1" }]),
            model(elements, [{ from: "R", to: "P", command: "C2" }]),
        );
        expect(changedElements(s)).toEqual(["R", "P"]);
    });

    test("lists nothing for a Statement that changed nothing", () => {
        const before = model([el("A"), el("B")], [{ from: "A", to: "B" }]);
        expect(changedElements(processed(before, before))).toEqual([]);
    });

    test("does not list removed Elements, nor the ends of removed Links", () => {
        const s = processed(model([el("A"), el("B"), el("C")], [{ from: "A", to: "B" }]), model([el("A"), el("B")]));
        expect(changedElements(s)).toEqual([]);
    });

    test("lists nothing before any Statement is processed", () => {
        expect(changedElements(withStatements("a"))).toEqual([]);
    });

    test("is about the newest processed Statement only", () => {
        const s = processNext(processNext(withStatements("a", "b"), "A"), "B");
        expect(changedElements(s)).toEqual(["B"]);
        expect(changedElements(undo(s))).toEqual(["A"]);
    });
});

describe("a Modeler's name", () => {
    test("is kept trimmed", () => {
        expect(modelerName("  Ben ").unwrap()).toBe("Ben");
    });

    test("may be 40 characters long, not more", () => {
        expect(modelerName("x".repeat(40)).unwrap()).toBe("x".repeat(40));
        expect(modelerName("x".repeat(41)).unwrapErr()).toEqual({ kind: "invalidModelerName", reason: "tooLong" });
    });

    test("is not empty", () => {
        expect(modelerName("   ").unwrapErr()).toEqual({ kind: "invalidModelerName", reason: "empty" });
    });
});

describe("failing what is being processed", () => {
    test("fails that Statement with its text, and leaves those that wait and the Model as they are", () => {
        const waiting = withStatements("first", "second");
        const state = startProcessing(waiting, waiting.statements[0]!.id);
        const failed = failInterrupted(state, { kind: "roomClosed" });
        expect(failed.statements.map((s) => [s.text, s.status, s.failure])).toEqual([
            ["first", "failed", "roomClosed"],
            ["second", "pending", null],
        ]);
        expect(failed.model).toBe(state.model);
    });

    test("changes nothing when no Statement is being processed", () => {
        const state = withStatements("first");
        expect(failInterrupted(state, { kind: "roomClosed" })).toBe(state);
    });
});

describe("a typed Title", () => {
    /** Processes a Statement that sets the Title. */
    function dictateTitle(state: State, title: string): State {
        const s = dictate(state, `call it ${title}`);
        const { id } = nextToProcess(s)!;
        return complete(startProcessing(s, id), id, applyChanges(s.model, [{ op: "set_title", title }]), "Set it");
    }

    test("is set in the Model, and is no Statement", () => {
        const s = typeTitleIn(processNext(withStatements("first"), "A"), " Order ");
        expect(s.model).toMatchObject({ title: "Order", titleTyped: true });
        expect(s.statements).toHaveLength(1);
        expect(s.statements[0]?.modelBefore).toEqual(emptyModel());
        expect(typeTitleIn(s, "Order")).toBe(s);
    });

    test("stays when the last Statements are undone, one after another", () => {
        let s = processNext(processNext(withStatements("first", "second"), "A"), "B");
        s = undo(typeTitleIn(s, "Order"));
        expect(s.model).toMatchObject({ title: "Order", titleTyped: true });
        expect(s.model.elements.map((e) => e.id)).toEqual(["A"]);
        s = undo(s);
        expect(s.model).toEqual({ ...emptyModel(), title: "Order", titleTyped: true });
    });

    test("comes back when the Statement that replaced it is undone", () => {
        const s = dictateTitle(typeTitleIn(emptyState(), "Order"), "Checkout");
        expect(s.model.title).toBe("Checkout");
        expect(undo(s).model).toMatchObject({ title: "Order", titleTyped: true });
    });

    test("that was cleared is not kept: Undo restores the Title from before the Statement", () => {
        let s = processNext(dictate(dictateTitle(emptyState(), "Checkout"), "first"), "A");
        s = typeTitleIn(typeTitleIn(s, "Order"), "");
        expect(s.model.title).toBeNull();
        expect(undo(s).model.title).toBe("Checkout");
    });

    test("a Title that isn't typed goes back with Undo, also in a Model stored without the mark", () => {
        const s = dictateTitle(dictateTitle(emptyState(), "Order"), "Checkout");
        expect(undo(s).model.title).toBe("Order");
        expect(undo(undo(s)).model.title).toBeNull();
    });

    describe("typed while a Statement is being processed", () => {
        const claimed = emptyModel();
        const changes = [
            { op: "set_title", title: "Checkout" },
            { op: "add_element", id: "A", kind: "domain_event", label: "A" },
        ] as const;
        const completed = (now: Model) => {
            const s = dictate({ ...emptyState(), model: now }, "first");
            const { id } = nextToProcess(s)!;
            return complete(startProcessing(s, id), id, applyChanges(now, [...changes]), "Done", claimed);
        };

        test("wins over the Title the Statement sets, and the other changes are kept", () => {
            const s = completed(typeTitle(claimed, "Order"));
            expect(s.model).toMatchObject({ title: "Order", titleTyped: true });
            expect(s.model.elements.map((e) => e.id)).toEqual(["A"]);
        });

        test("doesn't win if it was typed before, or if it was cleared meanwhile", () => {
            expect(completed(claimed).model.title).toBe("Checkout");
            const typed = typeTitle(claimed, "Order");
            const s = dictate({ ...emptyState(), model: typed }, "first");
            const { id } = nextToProcess(s)!;
            const done = (now: Model) =>
                complete({ ...startProcessing(s, id), model: now }, id, applyChanges(now, [...changes]), "Done", typed)
                    .model;
            for (const now of [typed, typeTitle(typed, "")]) {
                expect(done(now).title).toBe("Checkout");
                expect(done(now).titleTyped).toBeUndefined();
            }
        });
    });
});

describe("an Agent Question", () => {
    const AGENT = { id: "a1", name: "Anna's Claude" };
    const ask = (state: State, text: string, attachedTo: string | null = null): State =>
        askIn(state, { agent: AGENT, text, attachedTo });
    const hotSpots = (state: State) => state.model.elements.filter((e) => e.kind === "hot_spot").map((e) => e.label);
    const ids = (state: State) => state.model.elements.map((e) => e.id);
    const history = (state: State) =>
        historyOf(state).map((e) => (e.kind === "statement" ? e.statement.text : `${e.question.text} [asked]`));
    /** Processes the next Statement with these changes. */
    function process(state: State, text: string, ...changes: Change[]): State {
        const s = dictate(state, text);
        const { id } = nextToProcess(s)!;
        return complete(startProcessing(s, id), id, applyChanges(s.model, changes), "Done");
    }
    const event = (id: string): Change => ({ op: "add_element", id, kind: "domain_event", label: id });
    const one = process(emptyState(), "first", event("A"));

    test("adds a Hot Spot with its text, attached to the Element or to nothing, and is no Statement", () => {
        const s = ask(ask(one, " Who? ", "A"), "Why?");
        expect(s.model.elements.slice(1)).toEqual([
            { id: "agent-question-1", kind: "hot_spot", label: " Who? ", role: null, attachedTo: "A" },
            { id: "agent-question-2", kind: "hot_spot", label: "Why?", role: null },
        ]);
        expect(s.statements).toBe(one.statements);
        expect(processedStatements(s)).toEqual(["first"]);
        expect(s.agentQuestions[0]).toEqual({
            number: 1,
            agent: AGENT,
            text: " Who? ",
            hotSpot: "agent-question-1",
            statementsBefore: 1,
            removed: false,
        });
    });

    test("keeps nothing of the Agent but its ID and its name", () => {
        const agent = { ...AGENT, room: "room1", login: "login1", isConnected: true };
        expect(askIn(one, { agent, text: "q", attachedTo: null }).agentQuestions[0]?.agent).toEqual(AGENT);
    });

    test("gets an ID that nothing in the Model has or had", () => {
        const before = process(one, "b", event("agent-question-1"));
        const s = process(before, "c", { op: "remove_element", id: "agent-question-1" });
        expect(ids(ask(s, "Who?"))).toEqual(["A", "agent-question-1-2"]);
    });

    test("stands in its place among the Statements, also when its Hot Spot is gone", () => {
        let s = ask(emptyState(), "q0");
        s = ask(process(s, "first", event("A")), "q1", "A");
        s = ask(process(s, "second", { op: "remove_element", id: "A" }), "q2");
        expect(hotSpots(s)).toEqual(["q0", "q2"]);
        expect(history(s)).toEqual(["q0 [asked]", "first", "q1 [asked]", "second", "q2 [asked]"]);
        expect(historyOf(s).flatMap((e) => (e.kind === "agentQuestion" ? [e.hasHotSpot] : []))).toEqual([
            true,
            false,
            true,
        ]);
    });

    test("keeps its place when a Statement before it is removed or undone", () => {
        const s = dictate(ask(dictate(one, "second"), "q"), "third");
        const failed = fail(s, s.statements[1]!.id, { kind: "claudeBusy" });
        expect(history(remove(failed, failed.statements[1]!.id))).toEqual(["first", "q [asked]", "third"]);
        expect(history(undo(process(ask(one, "q"), "second")))).toEqual(["first", "q [asked]"]);
        const undone = undo(ask(process(one, "second"), "q"));
        expect(history(process(undone, "third"))).toEqual(["first", "q [asked]", "third"]);
    });

    describe("and Undo", () => {
        test("takes back the last Statement, and the Hot Spots stay, one Undo after another", () => {
            let s = ask(process(one, "second", event("B")), "q", "A");
            s = ask(s, "whole");
            expect(canUndo(s)).toBe(true);
            s = undo(s);
            expect(ids(s)).toEqual(["A", "agent-question-1", "agent-question-2"]);
            expect(s.model.elements[1]?.attachedTo).toBe("A");
            s = undo(s);
            expect(ids(s)).toEqual(["agent-question-2"]);
            expect(s.agentQuestions.map((q) => q.text)).toEqual(["q", "whole"]);
            expect(canUndo(s)).toBe(false);
        });

        test("brings back a Hot Spot that the Statement resolved or reworded, as it was", () => {
            const asked = ask(one, "q", "A");
            const id = "agent-question-1";
            expect(undo(process(asked, "x", { op: "remove_element", id })).model).toEqual(asked.model);
            const reworded = process(asked, "x", { op: "rename_element", id, label: "other" });
            expect(hotSpots(reworded)).toEqual(["other"]);
            expect(reworded.agentQuestions[0]?.text).toBe("q");
            expect(undo(reworded).model).toEqual(asked.model);
        });

        test("never brings back a Hot Spot that a Modeler removed with the button", () => {
            const s = removeHotSpotIn(process(ask(one, "q", "A"), "second", event("B")), 1);
            expect(ids(s)).toEqual(["A", "B"]);
            expect(ids(undo(s))).toEqual(["A"]);
            expect(ids(undo(undo(s)))).toEqual([]);
            expect(history(s)).toEqual(["first", "q [asked]", "second"]);
        });

        test("is still possible only with a Statement", () => {
            expect(canUndo(ask(emptyState(), "q"))).toBe(false);
        });

        test("keeps a typed Title too", () => {
            const s = undo(ask(typeTitleIn(one, "Order"), "q"));
            expect(s.model).toMatchObject({ title: "Order", titleTyped: true });
            expect(hotSpots(s)).toEqual(["q"]);
        });
    });

    test("isn't mistaken for a Hot Spot that Claude gives the same ID after its own is gone", () => {
        const id = "agent-question-1";
        const again: Change = { op: "add_element", id, kind: "hot_spot", label: "new" };
        const asked = ask(one, "q");
        for (const gone of [removeHotSpotIn(asked, 1), process(asked, "x", { op: "remove_element", id })]) {
            const s = process(gone, "second", again);
            expect(hotSpots(s)).toEqual(["new"]);
            expect(historyOf(s).some((e) => e.kind === "agentQuestion" && e.hasHotSpot)).toBe(false);
            expect(hotSpots(undo(process(s, "third", event("B"))))).toEqual(["new"]);
        }
    });

    test("the button removes the Hot Spot only while it is there", () => {
        const asked = ask(one, "q");
        expect(removeHotSpotIn(asked, 2)).toBe(asked);
        const resolved = process(asked, "x", { op: "remove_element", id: "agent-question-1" });
        expect(removeHotSpotIn(resolved, 1)).toBe(resolved);
        // So Undo of the Statement that resolved it still brings it back.
        expect(hotSpots(undo(removeHotSpotIn(resolved, 1)))).toEqual(["q"]);
    });

    test("doesn't count as a change of the last Statement", () => {
        expect(changedElements(ask(ask(one, "q", "A"), "whole"))).toEqual(["A"]);
        const reworded = process(ask(one, "q"), "x", { op: "rename_element", id: "agent-question-1", label: "other" });
        expect(changedElements(reworded)).toEqual(["agent-question-1"]);
        expect(changedElements(ask(reworded, "another"))).toEqual(["agent-question-1"]);
    });

    describe("while a Statement is being processed", () => {
        const waiting = dictate(ask(one, "before", "A"), "second");
        const { id } = nextToProcess(waiting)!;
        const claimed = startProcessing(waiting, id);
        const completeAfter = (now: State, ...changes: Change[]) => {
            expect(stillFits(claimed.model, now)).toBe(true);
            const model = applyChanges(modelToChange(claimed.model, now), changes);
            return complete(now, id, model, "Done", claimed.model);
        };

        test("one that is asked doesn't make Claude's changes unfit, and is kept", () => {
            const s = completeAfter(ask(claimed, "meanwhile", "A"), event("B"));
            expect(ids(s)).toEqual(["A", "agent-question-1", "B", "agent-question-2"]);
            expect(history(s)).toEqual(["first", "before [asked]", "second", "meanwhile [asked]"]);
            expect(ids(undo(s))).toEqual(["A", "agent-question-1", "agent-question-2"]);
        });

        test("one may get the ID that Claude gives a Hot Spot of its own at the same moment: both are kept", () => {
            const own: Change = { op: "add_element", id: "agent-question-2", kind: "hot_spot", label: "Claude's" };
            const s = completeAfter(ask(claimed, "meanwhile"), own);
            expect(hotSpots(s)).toEqual(["before", "Claude's", "meanwhile"]);
            expect(new Set(ids(s)).size).toBe(4);
            expect(hotSpots(removeHotSpotIn(s, 2))).toEqual(["before", "Claude's"]);
            expect(hotSpots(undo(s))).toEqual(["before", "meanwhile"]);
        });

        test("one about an Element that the Statement removes loses its Hot Spot, and Undo brings back both", () => {
            const s = completeAfter(ask(claimed, "meanwhile", "A"), { op: "remove_element", id: "A" });
            expect(ids(s)).toEqual([]);
            expect(s.agentQuestions).toHaveLength(2);
            expect(ids(undo(s))).toEqual(["A", "agent-question-1", "agent-question-2"]);
        });

        test("a Hot Spot that is removed stays away, also if the Statement changes it or brings it back", () => {
            const now = removeHotSpotIn(claimed, 1);
            const hotSpot = "agent-question-1";
            for (const change of [
                event("B"),
                { op: "remove_element", id: hotSpot },
                { op: "rename_element", id: hotSpot, label: "other" },
            ] as Change[]) {
                const s = completeAfter(now, change);
                expect(hotSpots(s)).toEqual([]);
                expect(hotSpots(undo(s))).toEqual([]);
            }
        });

        test("any other change still makes them unfit, and so does a Hot Spot that no agent asked", () => {
            const changed = (...changes: Change[]) => ({ ...claimed, model: applyChanges(claimed.model, changes) });
            expect(stillFits(claimed.model, changed(event("B")))).toBe(false);
            expect(
                stillFits(claimed.model, changed({ op: "add_element", id: "h", kind: "hot_spot", label: "Hm?" })),
            ).toBe(false);
            expect(
                stillFits(claimed.model, changed({ op: "rename_element", id: "agent-question-1", label: "other" })),
            ).toBe(false);
        });
    });
});
