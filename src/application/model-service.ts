// The application service for a Model: dictate, Retry, Remove, Undo, read, and processing the
// queued Statements (SPEC §5.3, §6.2–6.6; ADR 0006, ADR 0007).

import { Err, Ok, type Result } from "ts-results-es";
import { generatePuml } from "../domain/generator";
import { applyChanges, type Model, ValidationError } from "../domain/model";
import type { ModelRef, NotFound, StoredModel, VersionConflict } from "../domain/repositories";
import * as S from "../domain/state";
import { summaryProblem } from "../domain/summary";
import type { ChangeProposer, DiagramRenderer, EventBus, Proposal, Transactions } from "./ports";

export type ModelError = NotFound | VersionConflict;

/** How often a change is read and decided again after another write came first. */
const ATTEMPTS = 3;

export interface ModelServiceDeps {
    transactions: Transactions;
    changeProposer: ChangeProposer;
    diagramRenderer: DiagramRenderer;
    newStatementId: () => string;
    /** Interim: the host's API Key, until each Room brings its own. */
    hostApiKey: string | null;
}

export type ModelService = ReturnType<typeof modelService>;

export function modelService({
    transactions,
    changeProposer,
    diagramRenderer,
    newStatementId,
    hostApiKey,
}: ModelServiceDeps) {
    /**
     * Loads the Model, applies `decide` and saves it with a version check, firing `fire` when the
     * State changed. A conflict rolls back and the change is decided again, up to 3 times.
     */
    async function change(
        ref: ModelRef,
        decide: (state: S.State) => S.State,
        fire: (bus: EventBus, ref: ModelRef) => Promise<void>,
    ): Promise<Result<StoredModel, ModelError>> {
        let result: Result<StoredModel, ModelError> = Err({ kind: "versionConflict" });
        for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
            result = await transactions.run<StoredModel, ModelError>(async ({ models, eventBus }) => {
                const found = await models.find(ref);
                if (!found) return Err({ kind: "notFound" });
                const next = decide(found.state);
                if (next === found.state) return Ok(found);
                const saved = await models.save(ref, next, found.version);
                if (saved.isOk()) await fire(eventBus, ref);
                return saved;
            });
            if (result.isOk() || result.error.kind !== "versionConflict") return result;
        }
        return result;
    }

    /**
     * Asks Claude, validates and applies; on a validation error asks once more with the error.
     * Then draws the new Model, so a PlantUML failure fails the Statement.
     */
    async function proposeAndDraw(
        model: Model,
        earlierStatements: string[],
        statement: string,
    ): Promise<Result<{ model: Model; summary: string }, string>> {
        if (!hostApiKey) return Err("Dictastorm has no API Key to ask Claude with.");
        const ask = (rejected?: { changes: unknown; error: string }) =>
            changeProposer.propose(hostApiKey, { model, earlierStatements, statement, rejected });

        let proposal = await ask();
        if (proposal.isErr()) return Err(proposal.error.message);
        let applied = apply(model, proposal.value);
        if (applied.isErr()) {
            console.warn(`Change list rejected, asking again: ${applied.error}`);
            proposal = await ask({ changes: proposal.value.changes, error: applied.error });
            if (proposal.isErr()) return Err(proposal.error.message);
            applied = apply(model, proposal.value);
            if (applied.isErr()) return Err(`Invalid changes twice: ${applied.error}`);
        }

        const drawn = await diagramRenderer.render(
            generatePuml(applied.value.model, [...earlierStatements, statement]),
        );
        if (drawn.isErr()) return Err(drawn.error.message);
        return applied;
    }

    /**
     * Writes the outcome for a Statement claimed from `claimed`. It is dropped if the Statement is
     * no longer being processed. If the Model changed meanwhile, the Statement is queued again,
     * because Claude's changes were made for the old Model. A Statement dictated meanwhile
     * changes neither.
     */
    function settle(
        id: string,
        claimed: Model,
        outcome: Result<{ model: Model; summary: string }, string>,
    ): (state: S.State) => S.State {
        return (state) => {
            if (state.statements.find((s) => s.id === id)?.status !== "processing") return state;
            if (!Bun.deepEquals(state.model, claimed)) return S.requeueInterrupted(state);
            return outcome.isOk()
                ? S.complete(state, id, outcome.value.model, outcome.value.summary)
                : S.fail(state, id, outcome.error);
        };
    }

    const fireNothing = async () => {};

    return {
        async read(ref: ModelRef): Promise<Result<StoredModel, NotFound>> {
            const found = await transactions.read(({ models }) => models.find(ref));
            return found ? Ok(found) : Err({ kind: "notFound" });
        },

        dictate(ref: ModelRef, text: string, modeler: string) {
            const id = newStatementId();
            return change(
                ref,
                (state) => S.submit(state, { id, text, modeler }),
                (bus) => bus.fireStatementDictated(ref),
            );
        },

        retry(ref: ModelRef, statementId: string) {
            return change(
                ref,
                (state) => S.retry(state, statementId),
                (bus) => bus.fireStatementRetried(ref),
            );
        },

        remove(ref: ModelRef, statementId: string) {
            return change(
                ref,
                (state) => S.remove(state, statementId),
                (bus) => bus.fireStatementRemoved(ref),
            );
        },

        undo(ref: ModelRef) {
            return change(ref, S.undo, (bus) => bus.fireModelChanged(ref));
        },

        /**
         * Works through the Model's queue, one Statement at a time, strictly in order. Each takes
         * two short transactions with Claude between them, never inside one. Only one run per Model
         * may be going on at a time, so a Statement left `processing` is queued again first.
         */
        async processModel(ref: ModelRef): Promise<void> {
            const requeued = await change(ref, S.requeueInterrupted, fireNothing);
            if (requeued.isErr()) return;
            for (;;) {
                const started = await change(
                    ref,
                    (state) => {
                        const next = S.nextToProcess(state);
                        return next ? S.startProcessing(state, next.id) : state;
                    },
                    fireNothing,
                );
                if (started.isErr()) return;
                // A Statement is processed only when none is, so the one `processing` is the one claimed.
                const { state } = started.value;
                const statement = state.statements.find((s) => s.status === "processing");
                if (!statement) return;

                const outcome = await proposeAndDraw(state.model, S.processedStatements(state), statement.text);
                if (outcome.isErr()) console.error(`Statement failed: ${outcome.error}`);
                const settled = await change(ref, settle(statement.id, state.model, outcome), fireNothing);
                if (settled.isErr()) return;
            }
        },
    };
}

function apply(model: Model, proposal: Proposal): Result<{ model: Model; summary: string }, string> {
    if (proposal.changes.length === 0) return Ok({ model, summary: "no change" });
    const problem = summaryProblem(proposal.summary);
    if (problem) return Err(problem);
    try {
        return Ok({
            model: applyChanges(model, proposal.changes, { language: proposal.language }),
            summary: proposal.summary,
        });
    } catch (e) {
        if (e instanceof ValidationError) return Err(e.message);
        throw e;
    }
}
