import { describe, expect, test } from "bun:test";
import { applyChanges, emptyModel } from "./model";
import {
    canUndo,
    complete,
    emptyState,
    fail,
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
