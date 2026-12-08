// The application service for a Model: dictate, Retry, Remove, Undo, read, processing the queued
// Statements, and drawing the Views (SPEC §5.3, §6.2–6.6; ADR 0006, ADR 0007, ADR 0009).

import { AsyncResult, Err, None, Ok, type Option, type Result, Some } from "ts-results-es";
import { generatePuml } from "../domain/generator";
import { applyChanges, type Model, ValidationError } from "../domain/model";
import {
    type Drawing,
    type DrawingOnWall,
    type Drawn,
    type ModelRef,
    NOT_FOUND,
    type NotFound,
    type StoredDrawingOnWall,
    type StoredModel,
    type StoredModelOnWall,
    type VersionConflict,
    type WallRef,
} from "../domain/repositories";
import { inWallOrder, type WallOrder } from "../domain/room";
import * as S from "../domain/state";
import { summaryProblem } from "../domain/summary";
import { drawsNothing, VIEWS, type View, viewPuml } from "../domain/views";
import type {
    ChangeProposer,
    DiagramRenderer,
    EventBus,
    Proposal,
    ProposeError,
    RenderError,
    Transactions,
} from "./ports";

export type ModelError = NotFound | VersionConflict;

/** Claude's changes broke a rule of the Model, also after the one retry with the error. */
export type InvalidChanges = { kind: "invalidChanges"; reason: string };

/** Why a Statement failed: what the Statement's error tells the Modeler. */
export type StatementError = ProposeError | InvalidChanges | RenderError;

/** A View and what drawing it gave. */
type DrawnView = { view: View; drawn: Result<Drawn, RenderError> };

/** Why drawing a Model stopped: it is gone, or PlantUML failed before the last attempt. */
export type DrawError = NotFound | RenderError;

/** A Model as it hangs on its Wall, with each View's drawing, if it has one yet. */
export interface ModelOnWall extends StoredModelOnWall {
    drawings: Record<View, Option<DrawingOnWall>>;
}

/** The Model after a Statement, and the summary of its changes. */
type Applied = { model: Model; summary: string };

/** What processing a Statement writes into the State: its completion or its failure. */
type Outcome = (state: S.State) => S.State;

/** How often a change is read and decided again after another write came first. */
const ATTEMPTS = 3;

const NO_API_KEY: ProposeError = { kind: "noApiKey", message: "Dictastorm has no API Key to ask Claude with." };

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

    /** Asks Claude for the changes; the one retry passes the rejected changes and why. */
    function ask(
        model: Model,
        earlierStatements: string[],
        statement: string,
        rejected?: { changes: unknown; error: string },
    ): AsyncResult<Proposal, ProposeError> {
        if (!hostApiKey) return Err(NO_API_KEY).toAsyncResult();
        return changeProposer.propose(hostApiKey, { model, earlierStatements, statement, rejected });
    }

    /**
     * Asks Claude, validates and applies; on invalid changes asks once more with the error.
     * Then draws the new Model, so a PlantUML failure fails the Statement.
     */
    function proposeAndDraw(
        model: Model,
        earlierStatements: string[],
        statement: string,
    ): AsyncResult<Applied, StatementError> {
        return ask(model, earlierStatements, statement)
            .andThen((proposal) =>
                new AsyncResult(apply(model, proposal)).orElse((invalid) => {
                    console.warn(`Change list rejected, asking again: ${invalid.reason}`);
                    return ask(model, earlierStatements, statement, {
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
        return proposeAndDraw(state.model, S.processedStatements(state), statement.text)
            .map(
                (done): Outcome =>
                    (s) =>
                        S.complete(s, statement.id, done.model, done.summary),
            )
            .orElse((error): Result<Outcome, never> => {
                const text = statementErrorText(error);
                console.error(`Statement failed: ${text}`);
                return Ok((s) => S.fail(s, statement.id, text));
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
     * Draws one View. PlantUML's failure is an `Err`, unless this is the last attempt: then it is
     * what gets stored.
     */
    function drawView(state: S.State, view: View, lastAttempt: boolean): AsyncResult<Drawn, RenderError> {
        if (drawsNothing(state.model, view)) return Ok({ svg: null }).toAsyncResult();
        return diagramRenderer
            .render(viewPuml(state, view))
            .map((svg): Drawn => ({ svg }))
            .orElse((error) => (lastAttempt ? Ok({ error: error.message }) : Err(error)));
    }

    /** Draws both Views, each on its own: one View's failure does not stop the other. */
    async function drawViews(state: S.State, lastAttempt: boolean): Promise<Result<DrawnView[], never>> {
        const drawn = VIEWS.map(async (view) => ({ view, drawn: await drawView(state, view, lastAttempt) }));
        return Ok(await Promise.all(drawn));
    }

    /** Stores the Views that were drawn, with the version they were drawn from. */
    function store(stored: StoredModel, views: DrawnView[]): AsyncResult<void, never> {
        return transactions.run(
            ({ drawings }) =>
                new AsyncResult(
                    (async (): Promise<Result<void, never>> => {
                        for (const { view, drawn } of views) {
                            if (drawn.isOk()) await drawings.save(stored, view, stored.version, drawn.value);
                        }
                        return Ok.EMPTY;
                    })(),
                ),
        );
    }

    function read(ref: ModelRef): AsyncResult<StoredModel, NotFound> {
        return transactions.read(({ models }) => models.find(ref).andThen((found) => found.toResult(NOT_FOUND)));
    }

    return {
        read,

        /** The View's drawing as stored, if the Model has one yet. */
        drawing(ref: ModelRef, view: View): AsyncResult<Option<Drawing>, never> {
            return transactions.read(({ drawings }) => drawings.find(ref, view));
        },

        /**
         * The Models hanging on the Wall, in the Wall's order, each with its drawings but not their
         * SVGs: the Wall's thumbnails fetch those on their own.
         */
        modelsOnWall(ref: WallRef, order: WallOrder): AsyncResult<ModelOnWall[], never> {
            return transactions.read(({ models, drawings }) =>
                models
                    .onWall(ref)
                    .andThen((storedModels) =>
                        drawings
                            .onWall(ref)
                            .map((storedDrawings) =>
                                inWallOrder(storedModels, order).map(
                                    (m): ModelOnWall => ({ ...m, drawings: drawingsOf(m, storedDrawings) }),
                                ),
                            ),
                    ),
            );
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
         * The projection of modelChanged (ADR 0009): draws both Views of the Model as it is now,
         * outside any transaction, and stores each with the Model's version. The store keeps a
         * newer drawing. A View PlantUML failed to draw is stored only on the last attempt, with
         * its error; before that the drawing fails, so that it is tried again.
         */
        drawModel(ref: ModelRef, { lastAttempt }: { lastAttempt: boolean }): AsyncResult<void, DrawError> {
            return read(ref).andThen((stored) =>
                new AsyncResult(drawViews(stored.state, lastAttempt))
                    .andThen((views) => store(stored, views).map(() => views))
                    .andThen((views): Result<void, RenderError> => {
                        const failed = views.find((v) => v.drawn.isErr())?.drawn;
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

/** Each View's drawing of the Model, from the drawings on its Wall. */
function drawingsOf(m: StoredModelOnWall, onWall: StoredDrawingOnWall[]): Record<View, Option<DrawingOnWall>> {
    const drawingOfView = (view: View): Option<DrawingOnWall> => {
        const found = onWall.find((d) => d.model === m.number && d.view === view);
        return found ? Some(found.drawing) : None;
    };
    return Object.fromEntries(VIEWS.map((view) => [view, drawingOfView(view)])) as Record<View, Option<DrawingOnWall>>;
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

/** What a failed Statement shows the Modeler. */
export function statementErrorText(error: StatementError): string {
    switch (error.kind) {
        case "invalidChanges":
            return `Invalid changes twice: ${error.reason}`;
        case "noApiKey":
        case "apiKeyRefused":
        case "outOfCredit":
        case "claudeBusy":
        case "statement":
        case "renderFailed":
            return error.message;
        default:
            return error satisfies never;
    }
}
