// The app's state: the current Model and all Statements with their status and
// Undo snapshot (SPEC §5.6, §6). All functions here are pure.

import { type Element, emptyModel, type Model, sameLink } from "./model";

export type StatementStatus = "pending" | "processing" | "done" | "failed";

export interface Statement {
    id: string;
    text: string;
    status: StatementStatus;
    /** One-line summary from Claude, once processed. */
    summary: string | null;
    /** Why processing failed. */
    error: string | null;
    /** The Model as it was before this Statement was applied, for Undo. */
    modelBefore: Model | null;
}

export interface State {
    model: Model;
    statements: Statement[];
    /**
     * The State from before the last New, for Undo once no processed Statement is left to take back.
     * One level only. Optional, so that state files from before it load unchanged.
     */
    beforeNew?: Omit<State, "beforeNew"> | null;
}

export function emptyState(): State {
    return { model: emptyModel(), statements: [] };
}

export function submit(state: State, text: string): State {
    const trimmed = text.trim();
    if (!trimmed) return state;
    const statement: Statement = {
        id: crypto.randomUUID(),
        text: trimmed,
        status: "pending",
        summary: null,
        error: null,
        modelBefore: null,
    };
    return { ...state, statements: [...state.statements, statement] };
}

/** The next Statement to process, or null if one is being processed, one failed, or none waits. */
export function nextToProcess(state: State): Statement | null {
    const first = state.statements.find((s) => s.status !== "done");
    return first?.status === "pending" ? first : null;
}

/** The failed Statement that blocks the queue until it is retried or removed, or null. */
export function firstFailed(state: State): Statement | null {
    return state.statements.find((s) => s.status === "failed") ?? null;
}

export function startProcessing(state: State, id: string): State {
    return update(state, id, { status: "processing", error: null });
}

export function complete(state: State, id: string, model: Model, summary: string): State {
    const next = update(state, id, { status: "done", summary, error: null, modelBefore: state.model });
    return { ...next, model };
}

export function fail(state: State, id: string, error: string): State {
    return update(state, id, { status: "failed", error });
}

export function retry(state: State, id: string): State {
    return state.statements.find((s) => s.id === id)?.status === "failed"
        ? update(state, id, { status: "pending", error: null })
        : state;
}

export function remove(state: State, id: string): State {
    return state.statements.find((s) => s.id === id)?.status === "failed"
        ? { ...state, statements: state.statements.filter((s) => s.id !== id) }
        : state;
}

/**
 * Clears the Model and the Statements, and keeps the State from before for Undo (replacing
 * what an earlier New kept). Already cleared, it changes nothing, so that what was kept stays.
 */
export function startNew(state: State): State {
    if (state.statements.length === 0 && isEmpty(state.model)) return state;
    return { ...emptyState(), beforeNew: { model: state.model, statements: state.statements } };
}

/** Undo is possible when every Statement is processed and there is one, or a New, to take back. */
export function canUndo(state: State): boolean {
    if (!state.statements.every((s) => s.status === "done")) return false;
    return state.statements.length > 0 || !!state.beforeNew;
}

/**
 * Takes back the last processed Statement and restores the Model from before it. With none
 * left, takes back New: the State from before it returns, and its Statements that were being
 * processed are queued again.
 */
export function undo(state: State): State {
    if (!canUndo(state)) return state;
    const last = state.statements.at(-1);
    if (!last) return requeueInterrupted({ ...state.beforeNew!, beforeNew: null });
    return { ...state, model: last.modelBefore ?? emptyModel(), statements: state.statements.slice(0, -1) };
}

/** Texts of the processed Statements, in order. */
export function processedStatements(state: State): string[] {
    return state.statements.filter((s) => s.status === "done").map((s) => s.text);
}

export function hasWork(state: State): boolean {
    return state.statements.some((s) => s.status === "pending" || s.status === "processing");
}

/** After a restart, a Statement that was being processed is queued again. */
export function requeueInterrupted(state: State): State {
    return {
        ...state,
        statements: state.statements.map((s) => (s.status === "processing" ? { ...s, status: "pending" } : s)),
    };
}

/**
 * The IDs of the Elements that the newest processed Statement changed, in Model order: those it
 * added, and those it changed. Removed Elements are not listed.
 */
export function changedElements(state: State): string[] {
    const last = state.statements.findLast((s) => s.status === "done");
    if (!last) return [];
    const modelBefore = last.modelBefore ?? emptyModel();
    const before = new Map(modelBefore.elements.map((e) => [e.id, e]));
    const linked = new Set(
        state.model.links.filter((l) => !modelBefore.links.some((b) => sameLink(b, l))).flatMap((l) => [l.from, l.to]),
    );
    return state.model.elements.filter((e) => linked.has(e.id) || !sameElement(before.get(e.id), e)).map((e) => e.id);
}

/**
 * Whether an Element is the same as before: its kind, label and role, the Elements it hangs on,
 * and whether it is the System under Design. `asksSystemUnderDesignName` is left out: it is set
 * once, when the backend adds that Hot Spot, and the generator does not draw it.
 */
function sameElement(a: Element | undefined, b: Element): boolean {
    return (
        !!a &&
        a.kind === b.kind &&
        a.label === b.label &&
        a.role === b.role &&
        (a.handledBy ?? null) === (b.handledBy ?? null) &&
        (a.resultsFrom ?? null) === (b.resultsFrom ?? null) &&
        (a.attachedTo ?? null) === (b.attachedTo ?? null) &&
        !!a.systemUnderDesign === !!b.systemUnderDesign
    );
}

function isEmpty(model: Model): boolean {
    return model.elements.length === 0 && model.links.length === 0 && !model.title;
}

function update(state: State, id: string, patch: Partial<Statement>): State {
    return { ...state, statements: state.statements.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
}
