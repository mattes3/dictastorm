import { describe, expect, test } from "bun:test";
import { applyChanges, type Element, emptyModel, type Model } from "./model";
import {
    canUndo,
    changedElements,
    complete,
    emptyState,
    fail,
    firstFailed,
    nextToProcess,
    processedStatements,
    remove,
    retry,
    type State,
    startNew,
    startProcessing,
    submit,
    undo,
} from "./state";

const withStatements = (...texts: string[]): State => texts.reduce((s, t) => submit(s, t), emptyState());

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
        expect(submit(emptyState(), "   ").statements).toHaveLength(0);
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
        s = fail(startProcessing(s, s.statements[0]!.id), s.statements[0]!.id, "boom");
        expect(nextToProcess(s)).toBeNull();
        s = retry(s, s.statements[0]!.id);
        expect(nextToProcess(s)?.text).toBe("a");
    });

    test("removing a failed Statement lets the queue go on", () => {
        let s = withStatements("a", "b");
        s = fail(startProcessing(s, s.statements[0]!.id), s.statements[0]!.id, "boom");
        s = remove(s, s.statements[0]!.id);
        expect(s.statements.map((x) => x.text)).toEqual(["b"]);
        expect(nextToProcess(s)?.text).toBe("b");
    });

    test("a failed Statement leaves the Model unchanged", () => {
        let s = processNext(withStatements("a", "b"), "A");
        const model = s.model;
        s = fail(startProcessing(s, s.statements[1]!.id), s.statements[1]!.id, "boom");
        expect(s.model).toEqual(model);
        expect(s.statements[1]!.error).toBe("boom");
    });

    test("the failed Statement that blocks the queue is the first failed one", () => {
        let s = processNext(withStatements("a", "b", "c"), "A");
        expect(firstFailed(s)).toBeNull();
        s = fail(startProcessing(s, s.statements[1]!.id), s.statements[1]!.id, "boom");
        expect(firstFailed(s)?.text).toBe("b");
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
        s = submit(s, "b");
        expect(canUndo(s)).toBe(false);
        const id = s.statements[1]!.id;
        s = startProcessing(s, id);
        expect(canUndo(s)).toBe(false);
        s = fail(s, id, "boom");
        expect(canUndo(s)).toBe(false);
        expect(undo(s)).toBe(s);
    });
});

describe("New", () => {
    const twoProcessed = () => processNext(processNext(withStatements("a", "b"), "A"), "B");
    const texts = (s: State) => s.statements.map((x) => x.text);
    const ids = (s: State) => s.model.elements.map((e) => e.id);

    test("clears the Model and the Statements", () => {
        const s = startNew(twoProcessed());
        expect(s.model).toEqual(emptyModel());
        expect(s.statements).toEqual([]);
    });

    test("can be taken back by Undo right after it", () => {
        const before = twoProcessed();
        const s = startNew(before);
        expect(canUndo(s)).toBe(true);
        const restored = undo(s);
        expect(restored.model).toEqual(before.model);
        expect(restored.statements).toEqual(before.statements);
        expect(canUndo(restored)).toBe(true);
        expect(texts(undo(restored))).toEqual(["a"]);
    });

    test("is taken back after the Statements dictated since, by repeated Undo", () => {
        let s = processNext(submit(startNew(twoProcessed()), "c"), "C");
        s = undo(s);
        expect(s.statements).toEqual([]);
        expect(s.model).toEqual(emptyModel());
        expect(canUndo(s)).toBe(true);
        s = undo(s);
        expect(texts(s)).toEqual(["a", "b"]);
        expect(ids(s)).toEqual(["A", "B"]);
    });

    test("keeps one level: a second New replaces the State kept by the first", () => {
        let s = processNext(submit(startNew(twoProcessed()), "c"), "C");
        s = undo(startNew(s));
        expect(texts(s)).toEqual(["c"]);
        expect(ids(s)).toEqual(["C"]);
        s = undo(s);
        expect(canUndo(s)).toBe(false);
        expect(undo(s)).toBe(s);
    });

    test("on an empty Model with no Statements changes nothing, so the State kept for Undo stays", () => {
        const once = startNew(twoProcessed());
        expect(startNew(once)).toBe(once);
    });

    test("Undo queues again the Statements that were being processed, and the queue goes on", () => {
        let s = processNext(withStatements("a", "b", "c"), "A");
        s = startProcessing(s, s.statements[1]!.id);
        s = undo(startNew(s));
        expect(s.statements.map((x) => [x.text, x.status])).toEqual([
            ["a", "done"],
            ["b", "pending"],
            ["c", "pending"],
        ]);
        expect(nextToProcess(s)?.text).toBe("b");
    });

    test("Undo is disabled while a Statement dictated after New is queued", () => {
        const s = submit(startNew(twoProcessed()), "c");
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
