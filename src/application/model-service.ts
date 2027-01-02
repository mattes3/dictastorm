// The application service for a Model: dictate, Retry, Remove, Undo, type its Title, ask an Agent Question, read,
// processing the queued Statements, and drawing the diagrams (SPEC §5.3, §6.2–6.6; ADR 0006, ADR 0007, ADR 0009).

import { AsyncResult, Err, Ok, type Option, type Result } from "ts-results-es";
import {
    type AgentQuestionRefused,
    type AskingAgent,
    mayAskAnother,
    mayBeAskedAbout,
    openQuestions,
    placeOfQuestion,
    questionText,
} from "../domain/agent-questions";
import type { Failure } from "../domain/failure";
import { generatePuml } from "../domain/generator";
import { applyWithNotes, type Change, type Model, ValidationError } from "../domain/model";
import {
    dependsOnRoom,
    modelsReferringTo,
    modelsShownDifferently,
    otherModels,
    type RoomModel,
    resolveReferences,
    withCurrentNames,
    withModulesOf,
} from "../domain/references";
import {
    type Drawing,
    type Drawn,
    type ModelRef,
    NOT_FOUND,
    type StoredModel,
    type VersionConflict,
} from "../domain/repositories";
import { apiKeyHint } from "../domain/room";
import * as S from "../domain/state";
import { summaryProblem, withNotes } from "../domain/summary";
import { type Diagram, diagramsOf, drawingSource, drawsNothing } from "../domain/views";
import { enter, enterInTurn, type NotOpen, openRoom } from "./open-room";
import type {
    ChangeProposer,
    DiagramRenderer,
    EventBus,
    InTransaction,
    Proposal,
    RenderError,
    Transactions,
} from "./ports";

export type ModelError = NotOpen | VersionConflict;

/** Claude's changes broke a rule of the Model, also after the one retry with the error. */
export type InvalidChanges = { kind: "invalidChanges"; reason: string };

/** Why a Statement failed, before it becomes the Statement's Failure. */
type StatementError = Failure | InvalidChanges | RenderError;

/** A diagram and what drawing it gave. */
type DrawnDiagram = { diagram: Diagram; drawn: Result<Drawn, RenderError> };

/** Why drawing a Model stopped: it is gone, its Room is closed, or PlantUML failed before the last attempt. */
export type DrawError = NotOpen | RenderError;

/** The Model after a Statement, and the summary of its changes. */
type Applied = { model: Model; summary: string };

/** A Model in its Room: its number there, and the Room's Models, itself included. */
type InRoom = { number: number; models: RoomModel[] };

/** What processing a Statement writes into the State, given the Room's Models: its completion or its failure. */
type Outcome = (state: S.State, models: RoomModel[]) => S.State;

/** An Agent Question as it arrives. `element` is the ID of an Element in the Blueprint; null for the whole Model. */
export interface Asked {
    agent: AskingAgent;
    text: string;
    element: string | null;
}

/** How a change is made, and how often it was tried. */
interface Changing {
    inTurn?: boolean;
    holding?: boolean;
    attempt?: number;
}

/** How often a change is read and decided again after another write came first. */
const ATTEMPTS = 3;

export interface ModelServiceDeps {
    transactions: Transactions;
    changeProposer: ChangeProposer;
    diagramRenderer: DiagramRenderer;
    newStatementId: () => string;
    /** The time a Statement gets its status, or a request to Claude uses the Room's API Key. */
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
     * to 3 times. A change that may touch the Model itself, and not only its Statements, says so with
     * `inTurn`: then both functions get the Room's Models, and no other such change in the Room happens
     * meanwhile. Otherwise two Models could refer to each other's Elements without either knowing it, and
     * a Model that just referred to this one could keep its old drawing. A change of the "process Model"
     * job says `holding`: the Model is held while it is decided and saved, so it has no conflict, and
     * Claude's answer, which was paid for, is never lost to one (ADR 0019). The Room's turn comes first,
     * then the Model, everywhere: otherwise two transactions could wait for each other. In a closed Room
     * nothing changes, and it stays open until the change is saved.
     */
    function change(
        ref: ModelRef,
        decide: (state: S.State, models: RoomModel[]) => S.State,
        fire: (bus: EventBus, next: S.State, models: RoomModel[]) => Promise<void>,
        changing: Changing = {},
    ): AsyncResult<StoredModel, ModelError> {
        return changeIfAllowed(ref, (state, models) => Ok(decide(state, models)).toAsyncResult(), fire, changing);
    }

    /** The same for a change that may be refused. `decide` also gets the open transaction, to check what it depends on. */
    function changeIfAllowed<E extends { kind: string }>(
        ref: ModelRef,
        decide: (state: S.State, models: RoomModel[], tx: InTransaction) => AsyncResult<S.State, E>,
        fire: (bus: EventBus, next: S.State, models: RoomModel[]) => Promise<void>,
        { inTurn = false, holding = false, attempt = 1 }: Changing = {},
    ): AsyncResult<StoredModel, ModelError | E> {
        return transactions
            .run((tx) => {
                const { models, rooms, eventBus } = tx;
                return (inTurn ? enterInTurn : enter)(rooms, ref.room)
                    .map(() => (holding ? models.hold(ref) : undefined))
                    .andThen(() => (inTurn ? models.inRoom(ref.room) : Ok<RoomModel[]>([])))
                    .andThen((inRoom) =>
                        models
                            .find(ref)
                            .andThen((found) => found.toResult(NOT_FOUND))
                            .andThen((found) =>
                                decide(found.state, inRoom, tx).andThen(
                                    (decided): AsyncResult<StoredModel, VersionConflict> => {
                                        const next = S.recordTimes(found.state, decided, now());
                                        if (next === found.state) return Ok(found).toAsyncResult();
                                        return models.save(ref, next, found.version).map(async (saved) => {
                                            await fire(eventBus, next, inRoom);
                                            return saved;
                                        });
                                    },
                                ),
                            ),
                    );
            })
            .orElse((error) =>
                error.kind === "versionConflict" && attempt < ATTEMPTS
                    ? changeIfAllowed(ref, decide, fire, { inTurn, holding, attempt: attempt + 1 })
                    : Err(error),
            );
    }

    /** Fires modelChanged for the Model, and originalChanged for each other one that shows something of it. */
    async function fireChanged(ref: ModelRef, bus: EventBus, next: S.State, models: RoomModel[]): Promise<void> {
        await bus.fireModelChanged(ref);
        const now = models.map((m) => (m.number === ref.model ? { ...m, model: next.model } : m));
        const others = new Set([
            ...modelsReferringTo({ model: ref.model }, now),
            ...modelsShownDifferently(models, now).filter((number) => number !== ref.model),
        ]);
        for (const model of others) {
            await bus.fireOriginalChanged({ room: ref.room, model });
        }
    }

    /** The Model with its references resolved, as everybody but `change` gets it: it is for showing, not for saving. */
    function shown(stored: StoredModel): AsyncResult<StoredModel, never> {
        const { model } = stored.state;
        if (!dependsOnRoom(model)) return Ok(stored).toAsyncResult();
        return transactions
            .read(({ models }) => models.inRoom(stored.room))
            .map((models) => ({
                ...stored,
                state: { ...stored.state, model: resolveReferences(model, models, stored.model) },
            }));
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
        { number, models }: InRoom,
        earlierStatements: string[],
        statement: S.Statement,
        rejected?: { changes: Change[]; error: string },
    ): AsyncResult<Proposal, Failure> {
        const { boundedContext } = models.find((m) => m.number === number)!;
        const input = {
            model: withModulesOf(boundedContext, withCurrentNames(model, models)),
            boundedContext: boundedContext.name,
            modules: boundedContext.modules ?? [],
            otherModels: otherModels(number, models),
            earlierStatements,
            statement: statement.text,
            inside: S.insideAsHint(model, statement),
            rejected,
        };
        return useApiKey(room).andThen((apiKey) =>
            changeProposer.propose(apiKey, input).orElse((error) => {
                if (error.kind !== "apiKeyRefused") return Err(error);
                return transactions
                    .run(({ apiKeys }) => Ok.EMPTY.toAsyncResult().map(() => apiKeys.markRefused(room, apiKey)))
                    .andThen((): Result<never, Failure> => Err({ kind: "apiKeyRefused", hint: apiKeyHint(apiKey) }));
            }),
        );
    }

    /**
     * Asks Claude, validates and applies; on invalid changes asks once more with the error.
     * Then draws the new Model, so a PlantUML failure fails the Statement. Gives the Proposal that was valid.
     */
    function proposeAndDraw(
        room: string,
        model: Model,
        inRoom: InRoom,
        earlierStatements: string[],
        statement: S.Statement,
    ): AsyncResult<Proposal, StatementError> {
        const valid = (proposal: Proposal) => apply(model, proposal, inRoom).map((applied) => ({ proposal, applied }));
        return ask(room, model, inRoom, earlierStatements, statement)
            .andThen((proposal) =>
                new AsyncResult(valid(proposal)).orElse((invalid) => {
                    console.warn(`Change list rejected, asking again: ${invalid.reason}`);
                    return ask(room, model, inRoom, earlierStatements, statement, {
                        changes: proposal.changes,
                        error: invalid.reason,
                    }).andThen(valid);
                }),
            )
            .andThen(({ proposal, applied }) =>
                diagramRenderer
                    .render(
                        generatePuml(resolveReferences(applied.model, inRoom.models, inRoom.number), [
                            ...earlierStatements,
                            statement.text,
                        ]),
                    )
                    .map(() => proposal),
            );
    }

    /**
     * Writes the outcome for a Statement claimed from `claimed`. It is dropped if the Statement is
     * no longer being processed, e.g. because the Admin closed the Room, which failed it. If the Model changed meanwhile, the Statement is queued again,
     * because Claude's changes were made for the old Model. A Statement dictated meanwhile
     * changes neither, and a Title typed meanwhile doesn't count: Claude's changes still fit (ADR 0036). Nor does an
     * Agent Question asked meanwhile, or the removal of its Hot Spot (ADR 0039).
     */
    function settle(id: string, claimed: Model, outcome: Outcome): Outcome {
        return (state, models) => {
            if (state.statements.find((s) => s.id === id)?.status !== "processing") return state;
            if (!S.stillFits(claimed, state)) return S.requeueInterrupted(state);
            return outcome(state, models);
        };
    }

    /**
     * Completes the Statement with Claude's changes, applied to the Room's Models as they are now: another Model, or the
     * Title or the Agent Questions of this one, may have changed while Claude was thinking. If the changes no longer fit,
     * because an original is gone, the Statement is queued again.
     */
    const completeWith =
        (ref: ModelRef, id: string, claimed: Model, proposal: Proposal): Outcome =>
        (state, models) => {
            const applied = apply(S.modelToChange(claimed, state), proposal, { number: ref.model, models });
            if (applied.isErr()) return S.requeueInterrupted(state);
            return S.complete(state, id, applied.value.model, applied.value.summary, claimed);
        };

    /**
     * Processes the Statement `state` claimed, writes its outcome, and goes on with the next.
     * A failed Statement is an outcome like any other: only a failed change stops the queue.
     */
    function processClaimed(ref: ModelRef, state: S.State): AsyncResult<void, ModelError> {
        // A Statement is processed only when none is, so the one `processing` is the one claimed.
        const statement = state.statements.find((s) => s.status === "processing");
        if (!statement) return Ok.EMPTY.toAsyncResult();
        const { model } = state;
        return transactions
            .read(({ models }) => models.inRoom(ref.room))
            .andThen((models) =>
                proposeAndDraw(ref.room, model, { number: ref.model, models }, S.processedStatements(state), statement),
            )
            .map((proposal) => completeWith(ref, statement.id, model, proposal))
            .orElse((error): Result<Outcome, never> => {
                const failure = statementFailure(error);
                console.error(`Statement failed: ${failure.kind}`);
                return Ok((s) => S.fail(s, statement.id, failure));
            })
            .andThen((outcome) =>
                change(ref, settle(statement.id, model, outcome), firedOnDone(ref, statement.id), {
                    inTurn: true,
                    holding: true,
                }),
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
            { holding: true },
        ).andThen((started) => processClaimed(ref, started.state));
    }

    const fireNothing = async () => {};

    /**
     * Fires that the Model changed when the Statement got done and changed the Model it was applied to;
     * not when it failed, was queued again, or changed nothing.
     */
    const firedOnDone = (ref: ModelRef, id: string) => async (bus: EventBus, next: S.State, models: RoomModel[]) => {
        const statement = next.statements.find((s) => s.id === id);
        const before = statement?.status === "done" ? statement.modelBefore : null;
        // The dictation language alone changes no diagram and nothing that another Model shows.
        const isSame = before && Bun.deepEquals({ ...next.model, dictationLanguage: before.dictationLanguage }, before);
        if (before && !isSame) await fireChanged(ref, bus, next, models);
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
    function drawDiagrams(stored: StoredModel, lastAttempt: boolean): AsyncResult<DrawnDiagram[], never> {
        const draw = async (diagram: Diagram) => ({ diagram, drawn: await drawDiagram(stored, diagram, lastAttempt) });
        return Ok(diagramsOf(stored.state.model))
            .toAsyncResult()
            .map((diagrams) => Promise.all(diagrams.map(draw)));
    }

    /**
     * Stores the diagrams that were drawn or stayed the same, with the Model's version, and deletes
     * the drawings of the Components, Policies and Systems that are gone. If the Admin erased the Model
     * meanwhile, there is nothing to store. If they closed the Room, nothing is stored either: reopening
     * it has the Model drawn again.
     */
    function store(stored: StoredModel, diagrams: DrawnDiagram[]): AsyncResult<void, NotOpen> {
        const { version } = stored;
        const toSave = diagrams.flatMap(({ diagram, drawn }) =>
            drawn.map((drawing) => [{ diagram, drawing }]).unwrapOr([]),
        );
        const drawnNow = diagrams.map((d) => d.diagram);
        return transactions.run(({ rooms, models, drawings }) =>
            enter(rooms, stored.room)
                .andThen(() => models.keepFromErasing(stored))
                .map(async () => {
                    for (const { diagram, drawing } of toSave) await drawings.save(stored, diagram, version, drawing);
                })
                .map(() => drawings.keepOnly(stored, drawnNow, version)),
        );
    }

    function read(ref: ModelRef): AsyncResult<StoredModel, NotOpen> {
        return transactions
            .read(({ rooms, models }) =>
                openRoom(rooms, ref.room)
                    .andThen(() => models.find(ref))
                    .andThen((found) => found.toResult(NOT_FOUND)),
            )
            .andThen(shown);
    }

    function readDrawing(ref: ModelRef, diagram: Diagram): AsyncResult<Option<Drawing>, never> {
        return transactions.read(({ drawings }) => drawings.find(ref, diagram));
    }

    return {
        /** The Model with the current names and fields of the originals it refers to in other Models. */
        read,

        /** The diagram's drawing as stored, if the Model has one yet. */
        drawing: readDrawing,

        /** `inside` is the ID of the Element whose inside was open, as the page says it; null for a View. */
        dictate(ref: ModelRef, text: string, modeler: string, inside: string | null = null) {
            const id = newStatementId();
            return change(
                ref,
                (state) => S.submit(state, { id, text, modeler, inside }),
                (bus) => bus.fireStatementDictated(ref),
            ).andThen(shown);
        },

        retry(ref: ModelRef, statementId: string) {
            return change(
                ref,
                (state) => S.retry(state, statementId),
                (bus) => bus.fireStatementRetried(ref),
            ).andThen(shown);
        },

        remove(ref: ModelRef, statementId: string) {
            return change(
                ref,
                (state) => S.remove(state, statementId),
                (bus) => bus.fireStatementRemoved(ref),
            ).andThen(shown);
        },

        undo(ref: ModelRef) {
            return change(ref, S.undo, (bus, next, models) => fireChanged(ref, bus, next, models), {
                inTurn: true,
            }).andThen(shown);
        },

        /** Sets the Title that a Modeler typed; an empty one takes it away. The Title it has already changes nothing. */
        typeTitle(ref: ModelRef, typed: string) {
            return change(
                ref,
                (state) => S.typeTitleIn(state, typed),
                (bus, next, models) => fireChanged(ref, bus, next, models),
                { inTurn: true },
            ).andThen(shown);
        },

        /**
         * Asks an Agent Question: adds its Hot Spot to the Model, without asking Claude. `mayEnter` checks, in the same
         * transaction, that the agent may still enter the Room. It runs in the Room's turn, and so does every other change that
         * opens or closes a question, so an agent never gets more open ones by asking several at the same moment. The Model
         * is held, so no question is lost to a conflict.
         */
        ask<E extends { kind: string }>(
            ref: ModelRef,
            { agent, text, element }: Asked,
            mayEnter: (tx: InTransaction) => AsyncResult<unknown, E>,
        ): AsyncResult<StoredModel, ModelError | AgentQuestionRefused | E> {
            return changeIfAllowed(
                ref,
                (state, room, tx): AsyncResult<S.State, AgentQuestionRefused | E> => {
                    const own = room.find((m) => m.number === ref.model)!;
                    return mayEnter(tx)
                        .andThen(() => mayBeAskedAbout(own))
                        .andThen(() => questionText(text))
                        .andThen(() => placeOfQuestion(element, own))
                        .andThen((attachedTo) =>
                            tx.models
                                .askedBy(ref.room, agent.id)
                                .andThen((asked) => mayAskAnother(openQuestions(asked, room)))
                                .map(() => S.askIn(state, { agent, text, attachedTo })),
                        );
                },
                (bus, next, models) => fireChanged(ref, bus, next, models),
                { inTurn: true, holding: true },
            ).andThen(shown);
        },

        /** Removes the Hot Spot of the Agent Question with this number, for a Modeler. The question itself stays. */
        removeHotSpot(ref: ModelRef, question: number) {
            return change(
                ref,
                (state) => S.removeHotSpotIn(state, question),
                (bus, next, models) => fireChanged(ref, bus, next, models),
                { inTurn: true },
            ).andThen(shown);
        },

        /**
         * The projection of modelChanged and originalChanged (ADR 0009): draws every diagram of the Model as it is now,
         * outside any transaction, and stores each with the Model's version. PlantUML gets only
         * those whose content changed. The store keeps a newer drawing. A diagram PlantUML failed
         * to draw is stored only on the last attempt, with its error; before that the drawing
         * fails, so that it is tried again.
         */
        drawModel(ref: ModelRef, { lastAttempt }: { lastAttempt: boolean }): AsyncResult<void, DrawError> {
            return read(ref).andThen((stored) =>
                drawDiagrams(stored, lastAttempt)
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
         * may be going on at a time, so a Statement left `processing` is queued again first. It stops when
         * the Room is closed.
         */
        processModel(ref: ModelRef): AsyncResult<void, ModelError> {
            return change(ref, S.requeueInterrupted, fireNothing, { holding: true }).andThen(() => processNext(ref));
        },
    };
}

/** The changes, applied to the Model as it is stored; the summary also says what only the backend knows. */
function apply(model: Model, proposal: Proposal, room: InRoom): Result<Applied, InvalidChanges> {
    if (proposal.changes.length === 0) {
        // Claude may say why nothing changes, e.g. that Modelers choose the Bounded Context on the page (#130).
        const summary = summaryProblem(proposal.summary) ? "no change" : proposal.summary.trim();
        return Ok({ model: { ...model, dictationLanguage: proposal.language }, summary });
    }
    const problem = summaryProblem(proposal.summary);
    if (problem) return Err({ kind: "invalidChanges", reason: problem });
    try {
        const { language } = proposal;
        const applied = applyWithNotes(model, proposal.changes, { language, room });
        return Ok({
            model: applied.model,
            summary: withNotes(proposal.summary, applied.notes, applied.nothingDone, language),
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
