// The application service for a Model: dictate, Retry, Remove, Undo, read, processing the queued
// Statements, and drawing the diagrams (SPEC §5.3, §6.2–6.6; ADR 0006, ADR 0007, ADR 0009).

import { AsyncResult, Err, Ok, type Option, type Result } from "ts-results-es";
import type { Failure } from "../domain/failure";
import { generatePuml } from "../domain/generator";
import { applyChanges, type Change, type Model, ValidationError } from "../domain/model";
import {
    type Drawing,
    type Drawn,
    type ModelRef,
    NOT_FOUND,
    type NotFound,
    type StoredModel,
    type VersionConflict,
} from "../domain/repositories";
import { apiKeyHint } from "../domain/room";
import * as S from "../domain/state";
import { summaryProblem } from "../domain/summary";
import { type Diagram, diagramsOf, drawingSource, drawsNothing } from "../domain/views";
import type { ChangeProposer, DiagramRenderer, EventBus, Proposal, RenderError, Transactions } from "./ports";

export type ModelError = NotFound | VersionConflict;

/** Claude's changes broke a rule of the Model, also after the one retry with the error. */
export type InvalidChanges = { kind: "invalidChanges"; reason: string };

/** Why a Statement failed, before it becomes the Statement's Failure. */
type StatementError = Failure | InvalidChanges | RenderError;

/** A diagram and what drawing it gave. */
type DrawnDiagram = { diagram: Diagram; drawn: Result<Drawn, RenderError> };

/** Why drawing a Model stopped: it is gone, or PlantUML failed before the last attempt. */
export type DrawError = NotFound | RenderError;

/** The Model after a Statement, and the summary of its changes. */
type Applied = { model: Model; summary: string };

/** What processing a Statement writes into the State: its completion or its failure. */
type Outcome = (state: S.State) => S.State;

/** How often a change is read and decided again after another write came first. */
const ATTEMPTS = 3;

export interface ModelServiceDeps {
    transactions: Transactions;
    changeProposer: ChangeProposer;
    diagramRenderer: DiagramRenderer;
    newStatementId: () => string;
    /** The time a request to Claude uses the Room's API Key. */
    now?: () => Date;
}

export type ModelService = ReturnType<typeof modelService>;

export function modelService({
    transactions,
    changeProposer,
    diagramRenderer,
    newStatementId,
    now = () => new Date(),
}: ModelServiceDeps) {
    /**
     * Loads the Model, applies `decide` and saves it with a version check, then `fire`s with the
     * new State, when the State changed. A conflict rolls back and the change is decided again, up
     * to 3 times.
     */
    function change(
        ref: ModelRef,
        decide: (state: S.State) => S.State,
        fire: (bus: EventBus, next: S.State) => Promise<void>,
        attempt = 1,
    ): AsyncResult<StoredModel, ModelError> {
        return transactions
            .run(({ models, eventBus }) =>
                models
                    .find(ref)
                    .andThen((found) => found.toResult(NOT_FOUND))
                    .andThen((found): AsyncResult<StoredModel, VersionConflict> => {
                        const next = decide(found.state);
                        if (next === found.state) return Ok(found).toAsyncResult();
                        return models.save(ref, next, found.version).map(async (saved) => {
                            await fire(eventBus, next);
                            return saved;
                        });
                    }),
            )
            .orElse((error) =>
                error.kind === "versionConflict" && attempt < ATTEMPTS
                    ? change(ref, decide, fire, attempt + 1)
                    : Err(error),
            );
    }

    /**
     * The Room's API Key as set now, noted as used: every request to Claude made with it counts,
     * whether it succeeds or fails. Without one, the Statement fails at once, saying whether the key
     * was deleted after 30 days without use (ADR 0004).
     */
    function useApiKey(room: string): AsyncResult<string, Failure> {
        return transactions.run(({ apiKeys, rooms }) =>
            apiKeys
                .find(room)
                .andThen((found) => found.toResult({ kind: "noApiKey" } as const))
                .orElse(() =>
                    rooms.find(room).andThen(
                        (found): Result<never, Failure> =>
                            Err({
                                kind: "noApiKey",
                                deletedAt: found.map((r) => r.apiKey.deletedAt).unwrapOr(null),
                            }),
                    ),
                )
                .map(async (key) => {
                    await apiKeys.markUsed(room, now());
                    return key;
                }),
        );
    }

    /**
     * Asks Claude for the changes, with the Room's API Key as set at this moment; the one retry
     * passes the rejected changes and why. The adapter logs a failed call with Claude's own words
     * (#31). A refused key is named by its hint, and marked on the Room, for its badge.
     */
    function ask(
        room: string,
        model: Model,
        earlierStatements: string[],
        statement: string,
        rejected?: { changes: Change[]; error: string },
    ): AsyncResult<Proposal, Failure> {
        return useApiKey(room).andThen((apiKey) =>
            changeProposer.propose(apiKey, { model, earlierStatements, statement, rejected }).orElse((error) => {
                if (error.kind !== "apiKeyRefused") return Err(error);
                return transactions
                    .run(({ apiKeys }) => Ok.EMPTY.toAsyncResult().map(() => apiKeys.markRefused(room, apiKey)))
                    .andThen((): Result<never, Failure> => Err({ kind: "apiKeyRefused", hint: apiKeyHint(apiKey) }));
            }),
        );
    }

    /**
     * Asks Claude, validates and applies; on invalid changes asks once more with the error.
     * Then draws the new Model, so a PlantUML failure fails the Statement.
     */
    function proposeAndDraw(
        room: string,
        model: Model,
        earlierStatements: string[],
        statement: string,
    ): AsyncResult<Applied, StatementError> {
        return ask(room, model, earlierStatements, statement)
            .andThen((proposal) =>
                new AsyncResult(apply(model, proposal)).orElse((invalid) => {
                    console.warn(`Change list rejected, asking again: ${invalid.reason}`);
                    return ask(room, model, earlierStatements, statement, {
                        changes: proposal.changes,
                        error: invalid.reason,
                    }).andThen((second) => apply(model, second));
                }),
            )
            .andThen((applied) =>
                diagramRenderer
                    .render(generatePuml(applied.model, [...earlierStatements, statement]))
                    .map(() => applied),
            );
    }

    /**
     * Writes the outcome for a Statement claimed from `claimed`. It is dropped if the Statement is
     * no longer being processed. If the Model changed meanwhile, the Statement is queued again,
     * because Claude's changes were made for the old Model. A Statement dictated meanwhile
     * changes neither.
     */
    function settle(id: string, claimed: Model, outcome: Outcome): (state: S.State) => S.State {
        return (state) => {
            if (state.statements.find((s) => s.id === id)?.status !== "processing") return state;
            if (!Bun.deepEquals(state.model, claimed)) return S.requeueInterrupted(state);
            return outcome(state);
        };
    }

    /**
     * Processes the Statement `state` claimed, writes its outcome, and goes on with the next.
     * A failed Statement is an outcome like any other: only a failed change stops the queue.
     */
    function processClaimed(ref: ModelRef, state: S.State): AsyncResult<void, ModelError> {
        // A Statement is processed only when none is, so the one `processing` is the one claimed.
        const statement = state.statements.find((s) => s.status === "processing");
        if (!statement) return Ok.EMPTY.toAsyncResult();
        return proposeAndDraw(ref.room, state.model, S.processedStatements(state), statement.text)
            .map(
                (done): Outcome =>
                    (s) =>
                        S.complete(s, statement.id, done.model, done.summary),
            )
            .orElse((error): Result<Outcome, never> => {
                const failure = statementFailure(error);
                console.error(`Statement failed: ${failure.kind}`);
                return Ok((s) => S.fail(s, statement.id, failure));
            })
            .andThen((outcome) =>
                change(ref, settle(statement.id, state.model, outcome), firedOnDone(ref, statement.id, state.model)),
            )
            .andThen(() => processNext(ref));
    }

    /** Claims the next Statement in the queue, if there is one, and processes it. */
    function processNext(ref: ModelRef): AsyncResult<void, ModelError> {
        return change(
            ref,
            (state) => {
                const next = S.nextToProcess(state);
                return next ? S.startProcessing(state, next.id) : state;
            },
            fireNothing,
        ).andThen((started) => processClaimed(ref, started.state));
    }

    const fireNothing = async () => {};

    /**
     * Fires modelChanged when the Statement got done and changed the Model it was claimed from;
     * not when it failed, was queued again, or changed nothing.
     */
    const firedOnDone = (ref: ModelRef, id: string, claimed: Model) => async (bus: EventBus, next: S.State) => {
        const done = next.statements.find((s) => s.id === id)?.status === "done";
        if (done && !Bun.deepEquals(next.model, claimed)) await bus.fireModelChanged(ref);
    };

    /**
     * Draws one diagram. PlantUML is asked only when the stored drawing is of another content or
     * failed; otherwise the stored SVG is still right. PlantUML's failure is an `Err`, unless this is
     * the last attempt: then it is what gets stored.
     */
    function drawDiagram(stored: StoredModel, diagram: Diagram, lastAttempt: boolean): AsyncResult<Drawn, RenderError> {
        const { model } = stored.state;
        if (drawsNothing(model, diagram)) return Ok({ svg: null, hash: null }).toAsyncResult();
        const { puml, hash } = drawingSource(model, diagram);
        return readDrawing(stored, diagram).andThen((found): AsyncResult<Drawn, RenderError> => {
            const last = found.unwrapOr(null);
            if (last?.svg && last.hash === hash && !last.error) return Ok({ svg: last.svg, hash }).toAsyncResult();
            return diagramRenderer
                .render(puml)
                .map((svg): Drawn => ({ svg, hash }))
                .orElse((error) => (lastAttempt ? Ok({ error: error.message }) : Err(error)));
        });
    }

    /** Draws every diagram, each on its own: one diagram's failure does not stop the others. */
    async function drawDiagrams(stored: StoredModel, lastAttempt: boolean): Promise<Result<DrawnDiagram[], never>> {
        const drawn = diagramsOf(stored.state.model).map(async (diagram) => ({
            diagram,
            drawn: await drawDiagram(stored, diagram, lastAttempt),
        }));
        return Ok(await Promise.all(drawn));
    }

    /**
     * Stores the diagrams that were drawn or stayed the same, with the Model's version, and deletes
     * the drawings of the Components, Policies and Systems that are gone.
     */
    function store(stored: StoredModel, diagrams: DrawnDiagram[]): AsyncResult<void, never> {
        return transactions.run(
            ({ drawings }) =>
                new AsyncResult(
                    (async (): Promise<Result<void, never>> => {
                        for (const { diagram, drawn } of diagrams) {
                            if (drawn.isOk()) await drawings.save(stored, diagram, stored.version, drawn.value);
                        }
                        await drawings.keepOnly(
                            stored,
                            diagrams.map((d) => d.diagram),
                            stored.version,
                        );
                        return Ok.EMPTY;
                    })(),
                ),
        );
    }

    function read(ref: ModelRef): AsyncResult<StoredModel, NotFound> {
        return transactions.read(({ models }) => models.find(ref).andThen((found) => found.toResult(NOT_FOUND)));
    }

    function readDrawing(ref: ModelRef, diagram: Diagram): AsyncResult<Option<Drawing>, never> {
        return transactions.read(({ drawings }) => drawings.find(ref, diagram));
    }

    return {
        read,

        /** The diagram's drawing as stored, if the Model has one yet. */
        drawing: readDrawing,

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
         * The projection of modelChanged (ADR 0009): draws every diagram of the Model as it is now,
         * outside any transaction, and stores each with the Model's version. PlantUML gets only
         * those whose content changed. The store keeps a newer drawing. A diagram PlantUML failed
         * to draw is stored only on the last attempt, with its error; before that the drawing
         * fails, so that it is tried again.
         */
        drawModel(ref: ModelRef, { lastAttempt }: { lastAttempt: boolean }): AsyncResult<void, DrawError> {
            return read(ref).andThen((stored) =>
                new AsyncResult(drawDiagrams(stored, lastAttempt))
                    .andThen((diagrams) => store(stored, diagrams).map(() => diagrams))
                    .andThen((diagrams): Result<void, RenderError> => {
                        const failed = diagrams.find((d) => d.drawn.isErr())?.drawn;
                        return failed?.isErr() ? Err(failed.error) : Ok.EMPTY;
                    }),
            );
        },

        /**
         * Works through the Model's queue, one Statement at a time, strictly in order. Each takes
         * two short transactions with Claude between them, never inside one. Only one run per Model
         * may be going on at a time, so a Statement left `processing` is queued again first.
         */
        processModel(ref: ModelRef): AsyncResult<void, ModelError> {
            return change(ref, S.requeueInterrupted, fireNothing).andThen(() => processNext(ref));
        },
    };
}

function apply(model: Model, proposal: Proposal): Result<Applied, InvalidChanges> {
    if (proposal.changes.length === 0) return Ok({ model, summary: "no change" });
    const problem = summaryProblem(proposal.summary);
    if (problem) return Err({ kind: "invalidChanges", reason: problem });
    try {
        return Ok({
            model: applyChanges(model, proposal.changes, { language: proposal.language }),
            summary: proposal.summary,
        });
    } catch (e) {
        if (e instanceof ValidationError) return Err({ kind: "invalidChanges", reason: e.message });
        throw e;
    }
}

/** Why the Statement failed: invalid changes and a failed drawing are the Statement's own failures. */
function statementFailure(error: StatementError): Failure {
    switch (error.kind) {
        case "invalidChanges":
            return { kind: "statement", reason: `Invalid changes twice: ${error.reason}` };
        case "renderFailed":
            return { kind: "statement", reason: error.message };
        default:
            return error;
    }
}
