// A Model with its Statements, their status and Undo snapshots (SPEC §5.6, §6). All functions
// here are pure: IDs come in as arguments.

import { Err, Ok, type Result } from "ts-results-es";
import { type AgentQuestion, type AskingAgent, hasHotSpot } from "./agent-questions";
import { dddElementsOf, isDictated, lookupOf, shownFields } from "./ddd";
import { type Failure, type FailureKind, failureMessage, isKeyFailure } from "./failure";
import { sameFields } from "./fields";
import { hasInside } from "./inside";
import {
    type Element,
    emptyModel,
    firstFree,
    type Model,
    sameLink,
    typeTitle,
    withHotSpot,
    withHotSpotsKept,
    withoutHotSpots,
    withTitle,
} from "./model";

export type StatementStatus = "pending" | "processing" | "done" | "failed";

export interface Statement {
    id: string;
    text: string;
    /** The name of the Modeler who dictated it. */
    modeler: string;
    /**
     * The diagram that was open when it was submitted: the ID of the Component, Policy or System the
     * Modeler was inside, or null for a View. It never changes, also when that Element is gone.
     */
    inside: string | null;
    status: StatementStatus;
    /** One-line summary from Claude, once processed. */
    summary: string | null;
    /** Why processing failed, as the status line says it. */
    error: string | null;
    /** The kind of failure, while the Statement is failed: a new API Key retries a key failure. */
    failure: FailureKind | null;
    /** The Model as it was before this Statement was applied, for Undo. */
    modelBefore: Model | null;
    /**
     * Since when it has its status, or null if that was before Dictastorm recorded it (#114). Waiting and
     * being processed count as one: it keeps the time it was queued, also when it is interrupted (#117).
     * If a failed Statement stopped the queue, that is when the queue went on.
     */
    since: Date | null;
}

export interface State {
    model: Model;
    statements: Statement[];
    /** In the order in which they were asked. Each says where it stands among the Statements (ADR 0039). */
    agentQuestions: AgentQuestion[];
}

export type ModelerNameError = { kind: "invalidModelerName"; reason: "empty" | "tooLong" };

export const MODELER_NAME_MAX = 40;

/**
 * A Modeler's name as kept: trimmed, 1 to 40 characters (#19). It is a label, not an identity,
 * so two Modelers may share a name.
 */
export function modelerName(raw: string): Result<string, ModelerNameError> {
    const name = raw.trim();
    if (!name) return Err({ kind: "invalidModelerName", reason: "empty" });
    if (name.length > MODELER_NAME_MAX) return Err({ kind: "invalidModelerName", reason: "tooLong" });
    return Ok(name);
}

export function emptyState(): State {
    return { model: emptyModel(), statements: [], agentQuestions: [] };
}

/**
 * Queues a dictated Statement; an empty one changes nothing. `inside` comes from the page, which may be
 * an old one: if the Model has no such Element to step inside, the Statement counts as dictated in a View.
 */
export function submit(
    state: State,
    dictated: { id: string; text: string; modeler: string; inside?: string | null },
): State {
    const trimmed = dictated.text.trim();
    if (!trimmed) return state;
    const statement: Statement = {
        id: dictated.id,
        text: trimmed,
        modeler: dictated.modeler,
        inside: placeIn(state.model, dictated.inside ?? null),
        status: "pending",
        summary: null,
        error: null,
        failure: null,
        modelBefore: null,
        since: null,
    };
    return { ...state, statements: [...state.statements, statement] };
}

/** Whether the Statement waits for Claude's changes or is being processed. */
const isQueued = (status: StatementStatus): boolean => status === "pending" || status === "processing";

/**
 * The State after a change made at `at`: each Statement that is new, or whose status changed, has its new
 * status since then. One that goes from waiting to being processed, or back, keeps its time: otherwise
 * one that is interrupted again and again would never look stuck. When the failure that stopped the queue
 * is gone, those behind it wait since then: before, they weren't waiting for Dictastorm. Every change is
 * saved through this, so none of the functions here needs the time.
 */
export function recordTimes(before: State, after: State, at: Date): State {
    if (after === before) return before;
    const statusBefore = new Map(before.statements.map((s) => [s.id, s.status]));
    const goesOn = firstFailed(before) !== null && firstFailed(after) === null;
    const keepsTime = ({ id, status }: Statement) => {
        if (goesOn && isQueued(status)) return false;
        const old = statusBefore.get(id);
        return old === status || (old !== undefined && isQueued(old) && isQueued(status));
    };
    return { ...after, statements: after.statements.map((s) => (keepsTime(s) ? s : { ...s, since: at })) };
}

/** The Element's ID, as long as the Model has it and a Modeler can step inside it. */
const placeIn = (model: Model, id: string | null): string | null =>
    model.elements.some((e) => e.id === id && hasInside(e.kind)) ? id : null;

/** Where the Statement was dictated, as a hint for Claude: a place that is gone by now counts no more. */
export const insideAsHint = (model: Model, statement: Statement): string | null => placeIn(model, statement.inside);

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
    return update(state, id, { status: "processing", error: null, failure: null });
}

/**
 * Completes the Statement with the Model it gave. `claimed` is the Model as it was when Claude was asked: a Title typed
 * since then is newer than the Statement, so it stays, whatever Title the Statement sets (ADR 0036). So is the removal of
 * an Agent Question's Hot Spot (ADR 0039).
 */
export function complete(state: State, id: string, model: Model, summary: string, claimed = state.model): State {
    const next = update(state, id, { status: "done", summary, error: null, failure: null, modelBefore: state.model });
    const titled = isTypedSince(claimed, state.model) ? withTitle(model, state.model) : model;
    const changed = modelToChange(claimed, state);
    const askedSince = agentHotSpots(state).filter((h) => !changed.elements.some((e) => e.id === h.id));
    const kept = withHotSpotsKept(withNewHotSpotIds(titled, changed, state), askedSince);
    return { ...next, model: withoutHotSpots(kept, removedHotSpots(state)) };
}

/**
 * The Model that a Statement made of `changed`, in which no Hot Spot that it added has the ID of an Agent
 * Question's. Claude doesn't know those that are gone or were asked meanwhile, and its own would be taken for one of them.
 */
function withNewHotSpotIds(model: Model, changed: Model, state: State): Model {
    const before = new Set(changed.elements.map((e) => e.id));
    const isMistaken = ({ id, kind }: Element) => kind === "hot_spot" && !before.has(id) && isOfAgent(state, id);
    if (!model.elements.some(isMistaken)) return model;
    const withNewId = (e: Element): Element => ({ ...e, id: freeHotSpotId({ ...state, model }, e.id) });
    return { ...model, elements: model.elements.map((e) => (isMistaken(e) ? withNewId(e) : e)) };
}

/**
 * Whether changes made for the Model `claimed` still fit the Model as it is now: nothing changed since but its Title
 * (ADR 0036), and Hot Spots of Agent Questions that were added or removed (ADR 0039).
 */
export function stillFits(claimed: Model, { model, agentQuestions }: State): boolean {
    const has = (m: Model, id: string) => m.elements.some((e) => e.id === id);
    const onlyIn = (a: Model, b: Model) =>
        new Set(agentQuestions.map((q) => q.hotSpot).filter((id) => !has(b, id) && has(a, id)));
    const now = withTitle(withoutHotSpots(model, onlyIn(model, claimed)), claimed);
    return Bun.deepEquals(now, withoutHotSpots(claimed, onlyIn(claimed, model)));
}

/**
 * The Model to apply changes to that were made for `claimed`, if they still fit: the Model as it is now, but with the
 * Hot Spots of Agent Questions as Claude saw them. So the changes can resolve one that was removed since, or add a Hot
 * Spot with the ID of one that was asked since. `complete` then brings these Hot Spots up to date.
 */
export function modelToChange(claimed: Model, state: State): Model {
    const seen = new Set(claimed.elements.map((e) => e.id));
    const askedSince = agentHotSpots(state).flatMap(({ id }) => (seen.has(id) ? [] : [id]));
    const removed = removedHotSpots(state);
    return withHotSpotsKept(
        withoutHotSpots(state.model, new Set(askedSince)),
        claimed.elements.filter((e) => e.kind === "hot_spot" && removed.has(e.id)),
    );
}

/** Whether a Hot Spot with this ID is, or was, that of an Agent Question. */
const isOfAgent = ({ agentQuestions }: State, id: string): boolean => agentQuestions.some((q) => q.hotSpot === id);

/** The Hot Spots of Agent Questions that are in the Model now. */
const agentHotSpots = (state: State): Element[] =>
    state.model.elements.filter((e) => e.kind === "hot_spot" && isOfAgent(state, e.id));

/** The IDs of the Hot Spots that Modelers removed with the button. */
const removedHotSpots = ({ agentQuestions }: State): ReadonlySet<string> =>
    new Set(agentQuestions.filter((q) => q.removed).map((q) => q.hotSpot));

/**
 * The State with this question of an agent, after all Statements so far, and with its Hot Spot in the Model. Whether it
 * may be asked is checked before (`agent-questions.ts`). `attachedTo`: the ID of an Element of the Model.
 */
export function askIn(
    state: State,
    { agent, text, attachedTo }: { agent: AskingAgent; text: string; attachedTo: string | null },
): State {
    const { model, statements, agentQuestions } = state;
    const number = agentQuestions.length + 1;
    const hotSpot = freeHotSpotId(state, `agent-question-${number}`);
    const { id, name } = agent;
    const question = {
        number,
        agent: { id, name },
        text,
        hotSpot,
        statementsBefore: statements.length,
        removed: false,
    };
    return {
        ...state,
        model: withHotSpot(model, { id: hotSpot, label: text, attachedTo }),
        agentQuestions: [...agentQuestions, question],
    };
}

/** `wanted`, or an ID like it that nothing has in the Model or in an earlier one, which Undo may bring back. */
function freeHotSpotId(state: State, wanted: string): string {
    const models = [state.model, ...state.statements.flatMap((s) => s.modelBefore ?? [])];
    const isIn = (m: Model, id: string) => m.elements.some((e) => e.id === id) || isDictated(m, id);
    return firstFree(wanted, (id) => isOfAgent(state, id) || models.some((m) => isIn(m, id)));
}

/** The State without the Hot Spot of this question, which nothing brings back. If it is gone already, nothing changes. */
export function removeHotSpotIn(state: State, number: number): State {
    const question = state.agentQuestions.find((q) => q.number === number);
    if (!question || !hasHotSpot(state.model, question)) return state;
    return {
        ...state,
        model: withoutHotSpots(state.model, new Set([question.hotSpot])),
        agentQuestions: state.agentQuestions.map((q) => (q === question ? { ...q, removed: true } : q)),
    };
}

/** The questions after the Statement at this index is taken out of the list. */
const withoutStatementAt = (index: number, agentQuestions: AgentQuestion[]): AgentQuestion[] =>
    agentQuestions.map((q) => (q.statementsBefore > index ? { ...q, statementsBefore: q.statementsBefore - 1 } : q));

/** What stands in the list of a Model: a Statement, or an Agent Question and whether its Hot Spot is still there. */
export type HistoryEntry<S = Statement> =
    | { kind: "statement"; statement: S }
    | { kind: "agentQuestion"; question: AgentQuestion; hasHotSpot: boolean };

/** The Statements and the Agent Questions of a Model in one list, oldest first. */
export const historyOf = <S>({
    model,
    statements,
    agentQuestions,
}: Pick<State, "model" | "agentQuestions"> & { statements: readonly S[] }): HistoryEntry<S>[] => {
    const askedAfter = (count: number) =>
        agentQuestions
            .filter((q) => q.statementsBefore === count)
            .map((question) => ({
                kind: "agentQuestion" as const,
                question,
                hasHotSpot: hasHotSpot(model, question),
            }));
    return [
        ...askedAfter(0),
        ...statements.flatMap((statement, i) => [{ kind: "statement" as const, statement }, ...askedAfter(i + 1)]),
    ];
};

const isTypedSince = (claimed: Model, now: Model): boolean =>
    !!now.titleTyped && !(claimed.titleTyped && claimed.title === now.title);

/** The State with the Title that a Modeler typed. It is not a Statement, so Undo doesn't take it back. */
export function typeTitleIn(state: State, typed: string): State {
    const model = typeTitle(state.model, typed);
    return model === state.model ? state : { ...state, model };
}

/** Fails the Statement, keeping the failure's kind and its message. */
export function fail(state: State, id: string, failure: Failure): State {
    return update(state, id, { status: "failed", error: failureMessage(failure), failure: failure.kind });
}

export function retry(state: State, id: string): State {
    return state.statements.find((s) => s.id === id)?.status === "failed"
        ? update(state, id, { status: "pending", error: null, failure: null })
        : state;
}

/**
 * Retries the failed Statement that stops the queue, if a new API Key may cure its failure (#31).
 * A Statement that failed for another reason stays stopped.
 */
export function retryKeyFailure(state: State): State {
    const failed = firstFailed(state);
    return failed?.failure && isKeyFailure(failed.failure) ? retry(state, failed.id) : state;
}

export function remove(state: State, id: string): State {
    const index = state.statements.findIndex((s) => s.id === id);
    return state.statements[index]?.status === "failed"
        ? {
              ...state,
              statements: state.statements.filter((s) => s.id !== id),
              agentQuestions: withoutStatementAt(index, state.agentQuestions),
          }
        : state;
}

/** Undo is possible when every Statement is processed and there is one to take back. */
export function canUndo(state: State): boolean {
    return state.statements.length > 0 && state.statements.every((s) => s.status === "done");
}

/**
 * Takes back the last processed Statement and restores the Model from before it. A Title that was typed stays: no
 * Statement set it, so none takes it back (ADR 0036). So do the Hot Spots of Agent Questions asked since, unless the
 * Element that they are attached to goes, and those that Modelers removed with the button stay away (ADR 0039).
 */
export function undo(state: State): State {
    if (!canUndo(state)) return state;
    const { agentQuestions, statements } = state;
    const last = statements.at(-1)!;
    const before = withoutHotSpots(last.modelBefore ?? emptyModel(), removedHotSpots(state));
    const restored = withHotSpotsKept(before, agentHotSpots(state));
    return {
        model: state.model.titleTyped ? withTitle(restored, state.model) : restored,
        statements: statements.slice(0, -1),
        agentQuestions: withoutStatementAt(statements.length - 1, agentQuestions),
    };
}

/** Texts of the processed Statements, in order. */
export function processedStatements(state: Pick<State, "statements">): string[] {
    return processedOf(state.statements).map((s) => s.text);
}

/** What an export says about a processed Statement. */
export type ProcessedStatement = Pick<Statement, "text" | "modeler" | "summary">;

export const isProcessed = ({ status }: Pick<Statement, "status">): boolean => status === "done";

/** The processed ones of the Statements, in their order, with nothing but what an export says about them. */
export const processedOf = (statements: readonly (ProcessedStatement & Pick<Statement, "status">)[]) =>
    statements
        .filter(isProcessed)
        .map(({ text, modeler, summary }): ProcessedStatement => ({ text, modeler, summary }));

/** What an export lists of a Model: a processed Statement, or an Agent Question with the agent's name. */
export type ListedEntry =
    | ({ kind: "statement" } & ProcessedStatement)
    | { kind: "agentQuestion"; text: string; agent: string };

/** The processed Statements and the Agent Questions of a Model in one list, oldest first. */
export const listedIn = (
    model: Parameters<typeof historyOf<ProcessedStatement & Pick<Statement, "status">>>[0],
): ListedEntry[] =>
    historyOf(model).flatMap((entry): ListedEntry[] =>
        entry.kind === "agentQuestion"
            ? [{ kind: "agentQuestion", text: entry.question.text, agent: entry.question.agent.name }]
            : processedOf([entry.statement]).map((statement) => ({ kind: "statement", ...statement })),
    );

export function hasWork(state: State): boolean {
    return state.statements.some((s) => isQueued(s.status));
}

/** A Statement left `processing` by an interrupted run is queued again. */
export function requeueInterrupted(state: State): State {
    return {
        ...state,
        statements: state.statements.map((s) => (s.status === "processing" ? { ...s, status: "pending" } : s)),
    };
}

/** Fails the Statement that is being processed, if there is one. Those that wait go on waiting. */
export function failInterrupted(state: State, failure: Failure): State {
    const interrupted = state.statements.find((s) => s.status === "processing");
    return interrupted ? fail(state, interrupted.id, failure) : state;
}

/** The newest processed Statement, the one whose changes are outlined, or null before the first. */
export const lastProcessed = (state: State): Statement | null =>
    state.statements.findLast((s) => s.status === "done") ?? null;

/**
 * The IDs of the Elements that the newest processed Statement changed, in Model order: those it
 * added, and those it changed. Removed Elements are not listed, nor are the Hot Spots of Agent Questions asked since.
 */
export function changedElements(state: State): string[] {
    const last = lastProcessed(state);
    if (!last) return [];
    const modelBefore = last.modelBefore ?? emptyModel();
    const before = new Map(modelBefore.elements.map((e) => [e.id, e]));
    const isAskedSince = ({ id }: Element) => !before.has(id) && isOfAgent(state, id);
    const isSame = (e: Element) => {
        const old = before.get(e.id);
        return (
            sameElement(old, e) &&
            actorOriginsOf(modelBefore, e.id) === actorOriginsOf(state.model, e.id) &&
            (!!e.reference ||
                (sameFields(ownFields(modelBefore, old!), ownFields(state.model, e)) &&
                    sameDetails(modelBefore, state.model, e)))
        );
    };
    const linked = new Set(
        state.model.links.filter((l) => !modelBefore.links.some((b) => sameLink(b, l))).flatMap((l) => [l.from, l.to]),
    );
    return state.model.elements.filter((e) => linked.has(e.id) || !(isSame(e) || isAskedSince(e))).map((e) => e.id);
}

/**
 * Whether an Element is the same as before, apart from its fields: its kind, label and role, the Elements it hangs
 * on, and whether it is private or the System under Design. `asksSystemUnderDesignName` is left out: it is set
 * once, when the backend adds that Hot Spot, and the generator does not draw it. The name of an
 * original in another Model is left out too: no Statement in this Model changes them.
 */
function sameElement(a: Element | undefined, b: Element): boolean {
    return (
        !!a &&
        a.kind === b.kind &&
        a.reference?.model === b.reference?.model &&
        a.reference?.element === b.reference?.element &&
        (!!b.reference || a.label === b.label) &&
        a.role === b.role &&
        (a.handledBy ?? null) === (b.handledBy ?? null) &&
        (a.resultsFrom ?? null) === (b.resultsFrom ?? null) &&
        (a.attachedTo ?? null) === (b.attachedTo ?? null) &&
        !!a.private === !!b.private &&
        !!a.systemUnderDesign === !!b.systemUnderDesign
    );
}

/**
 * The fields of the Element with what they hold. Those of its own Value Objects are inside, because no diagram
 * draws them. A change to a Value Object of a Component shows inside that Component.
 */
const ownFields = (model: Model, e: Element) =>
    shownFields(model, e, (id) => !dddElementsOf(model, e.id).some((d) => d.id === id));

/**
 * Whether the DDD Layer says the same as before about a Read Model or a Domain Event: how the one is found and updated,
 * and where the other comes from. No box inside a Component or a Policy says it, so the Element itself shows the change.
 */
function sameDetails(before: Model, now: Model, { id, kind }: Element): boolean {
    if (kind !== "read_model" && kind !== "domain_event") return true;
    const details = ({ ddd }: Model) => {
        const at = <T extends { of: string }>(list: T[] | undefined) => (list ?? []).filter((x) => x.of === id);
        return JSON.stringify([
            lookupOf({ ...now, ddd }, id)?.onlyOne,
            at(ddd?.steps),
            at(ddd?.reads),
            at(ddd?.origins),
            ddd?.eventOrigins?.find((o) => o.domainEvent === id),
        ]);
    };
    const inputs = (model: Model) => shownFields(model, { fields: lookupOf(model, id)?.inputs });
    return details(before) === details(now) && sameFields(inputs(before), inputs(now));
}

/** What is dictated about where the fields of this Command, or the inputs of this Read Model, come from. It belongs to this Model, also if the original doesn't. */
const actorOriginsOf = ({ ddd }: Model, of: string): string =>
    JSON.stringify((ddd?.actorOrigins ?? []).filter((o) => o.of === of));

function update(state: State, id: string, patch: Partial<Statement>): State {
    return { ...state, statements: state.statements.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
}
