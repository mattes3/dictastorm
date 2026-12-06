// Holds the State and processes queued Statements strictly in order, one at a
// time (SPEC §5.3, §6.2–6.6).

import { ClaudeError, type Proposal, proposeChanges } from "./claude";
import { generatePuml, generateResponsibilityPuml } from "./generator";
import { applyChanges, type Model, ValidationError } from "./model";
import { renderSvg } from "./plantuml";
import * as S from "./state";
import { loadState, saveState } from "./store";
import { summaryProblem } from "./summary";

let state: S.State = await loadState();
/** Bumped by New, so a result for a Statement that no longer exists is dropped. */
let generation = 0;
let running = false;

export const getState = () => state;

/** The .puml source of the current Model: what is rendered and what is downloaded. */
export const currentPuml = () => generatePuml(state.model, S.processedStatements(state));

/** The .puml source of the Responsibility-based View of the current Model. */
export const currentResponsibilityPuml = () => generateResponsibilityPuml(state.model, S.processedStatements(state));

function set(next: S.State): void {
    state = next;
    saveState(state).catch((e) => console.error("Saving the state failed:", e));
}

export function submitStatement(text: string): void {
    set(S.submit(state, text));
    kick();
}

export function retryStatement(id: string): void {
    set(S.retry(state, id));
    kick();
}

export function removeStatement(id: string): void {
    set(S.remove(state, id));
    kick();
}

/** Undo of New can bring back queued Statements, so the queue starts again. */
export function undoLast(): void {
    set(S.undo(state));
    kick();
}

export function startNew(): void {
    // A result for a Statement that New removed is dropped, even if Undo brings that Statement back.
    generation++;
    set(S.startNew(state));
}

function kick(): void {
    if (running) return;
    running = true;
    void (async () => {
        try {
            for (let next = S.nextToProcess(state); next; next = S.nextToProcess(state)) {
                await processStatement(next);
            }
        } finally {
            running = false;
        }
    })();
}

async function processStatement(statement: S.Statement): Promise<void> {
    const gen = generation;
    set(S.startProcessing(state, statement.id));
    const before = state.model;
    const earlier = S.processedStatements(state);

    try {
        const { model, summary } = await statementToModel(before, earlier, statement.text);
        // Render now, so a PlantUML failure fails the Statement and leaves the Model unchanged.
        await renderSvg(generatePuml(model, [...earlier, statement.text]));
        if (gen !== generation) return;
        set(S.complete(state, statement.id, model, summary));
    } catch (e) {
        if (gen !== generation) return;
        const message = e instanceof Error ? e.message : String(e);
        console.error(`Statement failed: ${message}`);
        set(S.fail(state, statement.id, message));
    }
}

/** Asks Claude, validates and applies; on a validation error asks once more with the error. */
async function statementToModel(
    model: Model,
    earlierStatements: string[],
    statement: string,
): Promise<{ model: Model; summary: string }> {
    let proposal: Proposal = await proposeChanges({ model, earlierStatements, statement });
    try {
        return apply(model, proposal);
    } catch (e) {
        if (!(e instanceof ValidationError)) throw e;
        console.warn(`Change list rejected, asking again: ${e.message}`);
        proposal = await proposeChanges({
            model,
            earlierStatements,
            statement,
            rejected: { changes: proposal.changes, error: e.message },
        });
        try {
            return apply(model, proposal);
        } catch (e2) {
            if (e2 instanceof ValidationError) throw new ClaudeError(`Invalid changes twice: ${e2.message}`);
            throw e2;
        }
    }
}

function apply(model: Model, proposal: Proposal): { model: Model; summary: string } {
    if (proposal.changes.length === 0) return { model, summary: "no change" };
    const problem = summaryProblem(proposal.summary);
    if (problem) throw new ValidationError(problem);
    return { model: applyChanges(model, proposal.changes, { language: proposal.language }), summary: proposal.summary };
}

// Continue a queue that was interrupted by a restart.
kick();
