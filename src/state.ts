// The app's state: the current Model and all Statements with their status and
// Undo snapshot (SPEC §5.6, §6). All functions here are pure.

import { emptyModel, type Model } from "./model";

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

export function canUndo(state: State): boolean {
    return state.statements.length > 0 && state.statements.every((s) => s.status === "done");
}

/** Takes back the last processed Statement and restores the Model from before it. */
export function undo(state: State): State {
    if (!canUndo(state)) return state;
    const last = state.statements.at(-1)!;
    return { model: last.modelBefore ?? emptyModel(), statements: state.statements.slice(0, -1) };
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

function update(state: State, id: string, patch: Partial<Statement>): State {
    return { ...state, statements: state.statements.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
}
