// The application service for the Admin (#113): the Rooms by name and numbers, one Room with its Models
// by Title, the failed and stuck Statements, erasing a Model that is taken off, removing a Room's API Key,
// lifting its restriction,
// and closing, reopening and erasing a Room. It knows a Room by its number and never gives its ID away
// (ADR 0020).

import { type AsyncResult, Err, Ok, type Result } from "ts-results-es";
import {
    type ModelToErase,
    mayEraseModel,
    modelToErase,
    type OnItsWall,
    type WrongTitle,
} from "../domain/erasing-models";
import { type FailedOrStuck, failedAndStuck } from "../domain/failed-and-stuck";
import {
    type ModelRepository,
    NOT_FOUND,
    type NotFound,
    type RoomRepository,
    type StoredModel,
    type VersionConflict,
} from "../domain/repositories";
import {
    dueIfClosedBy,
    isDue,
    mayErase,
    mayReopen,
    type NotErasable,
    type Room,
    type TooLateToReopen,
} from "../domain/room";
import {
    type ActivityOrder,
    inActivityOrder,
    inTitleOrder,
    type ModelOverview,
    namedLike,
    type RoomOverview,
} from "../domain/room-overview";
import { failInterrupted, recordTimes } from "../domain/state";
import { drawnAgain } from "./drawn-again";
import { enterInTurn, type NotOpen } from "./open-room";
import type { Transactions } from "./ports";

/** What the Admin is asked before a Model is erased: which one, in which Room, and what will be lost. */
export interface ErasingAsked {
    room: RoomOverview;
    model: ModelToErase & { statementCount: number };
}

export interface AdminServiceDeps {
    transactions: Transactions;
}

export type AdminService = ReturnType<typeof adminService>;

export function adminService({ transactions }: AdminServiceDeps) {
    /** Erases the Room with everything in it, if `check` lets it: also what pg-boss still knows of it. */
    function erase<E>(number: number, check: (room: Room) => Result<Room, E>): AsyncResult<void, NotFound | E> {
        return transactions.run(({ rooms, eventBus }) =>
            heldRoom(rooms, number)
                .andThen(check)
                .map(async ({ id }) => {
                    await rooms.erase(id);
                    await eventBus.forgetRoom(id);
                }),
        );
    }

    return {
        /** The Rooms whose name contains `search`, in the order asked for: all of them, longest without activity first, unless told otherwise. */
        rooms({
            order = "longestWithout",
            search = "",
        }: {
            order?: ActivityOrder;
            search?: string;
        } = {}): AsyncResult<RoomOverview[], never> {
            return transactions
                .read(({ overviews }) => overviews.rooms())
                .map((rooms) => inActivityOrder(namedLike(rooms, search), order));
        },

        /** The Room with this number, and its Models by Title. */
        room(number: number): AsyncResult<{ room: RoomOverview; models: ModelOverview[] }, NotFound> {
            return transactions.read(({ overviews }) =>
                overviews
                    .room(number)
                    .andThen((found) => found.toResult(NOT_FOUND))
                    .andThen((room) =>
                        overviews.models(number).map((models) => ({ room, models: inTitleOrder(models) })),
                    ),
            );
        },

        /** What erasing this Model would lose, if it may be erased. */
        modelToErase(number: number, model: number): AsyncResult<ErasingAsked, NotFound | OnItsWall> {
            return transactions.read(({ overviews, rooms, models }) =>
                roomIdOf(rooms, number).andThen((room) =>
                    models
                        .inRoom(room)
                        .andThen((inRoom) => modelToErase(model, inRoom))
                        .andThen((asked) =>
                            models
                                .find({ room, model })
                                .andThen((found) => found.toResult(NOT_FOUND))
                                .map(({ state }) => ({ ...asked, statementCount: state.statements.length })),
                        )
                        .andThen((asked) =>
                            overviews
                                .room(number)
                                .andThen((found) => found.toResult(NOT_FOUND))
                                .map((overview) => ({ room: overview, model: asked })),
                        ),
                ),
            );
        },

        /**
         * Erases the Model for good, if it is taken off and `typed` is its Title. It takes the Room's turn
         * and holds the Model, in this order (ADR 0019), and only then looks: a Model hung back meanwhile
         * stays. It works in a closed Room too. The Models that show something of it are drawn again. What Claude
         * or PlantUML is working on for it is dropped, because then the Model is not found.
         */
        eraseModel(number: number, model: number, typed: string): AsyncResult<void, NotFound | OnItsWall | WrongTitle> {
            return transactions.run((tx) => {
                const { rooms, models } = tx;
                return roomIdOf(rooms, number).andThen((room) =>
                    Ok.EMPTY.toAsyncResult()
                        .map(() => rooms.takeTurn(room))
                        .map(() => models.hold({ room, model }))
                        .andThen(() => models.inRoom(room))
                        .andThen((inRoom) => mayEraseModel(model, inRoom, typed))
                        // Those that refer to it, and those with a System that is its Bounded Context.
                        .andThen(() => drawnAgain(tx, room, () => models.erase({ room, model }))),
                );
            });
        },

        /** Removes the Room's API Key, as a Modeler can in the Room dialog. A closed Room has none to remove. */
        removeApiKey(number: number): AsyncResult<void, NotOpen> {
            return transactions.run(({ rooms, apiKeys }) =>
                roomIdOf(rooms, number)
                    .andThen((id) => enterInTurn(rooms, id))
                    .map(({ id }) => apiKeys.remove(id)),
            );
        },

        /** Lets everybody who has a link enter the Room again, in case no invited Modeler can. Also in a closed Room. */
        liftRestriction(number: number): AsyncResult<void, NotFound> {
            return transactions.run(({ rooms }) =>
                roomIdOf(rooms, number).map(async (id) => {
                    await rooms.takeTurn(id);
                    await rooms.setRestricted(id, false);
                }),
            );
        },

        /** The Statements of all Rooms that failed, or are stuck at `now`, longest since first. */
        failedAndStuck(now: Date): AsyncResult<FailedOrStuck[], never> {
            return transactions.read(({ overviews }) =>
                overviews
                    .rooms()
                    .andThen((rooms) =>
                        overviews.unfinishedStatements().map((unfinished) => failedAndStuck(rooms, unfinished, now)),
                    ),
            );
        },

        /**
         * Closes the Room at `at` and deletes its API Key. The Statement that Claude is working on in a Model
         * fails at once, so that its answer is dropped when it comes; those that wait go on waiting. Gives
         * whether the Room was open: one closed already stays closed since then.
         */
        closeRoom(number: number, at: Date): AsyncResult<boolean, NotFound> {
            return transactions.run(({ rooms, models, apiKeys }) =>
                heldRoom(rooms, number).andThen(({ id, closedAt }) => {
                    if (closedAt) return Ok(false).toAsyncResult();
                    return Ok.EMPTY.toAsyncResult()
                        .map(() => rooms.setClosedAt(id, at))
                        .map(() => apiKeys.remove(id))
                        .andThen(() => models.processingInRoom(id))
                        .andThen((interrupted) => failAllInterrupted(models, interrupted, at))
                        .mapErr((): never => {
                            // Every other write enters the Room first, and this transaction holds it.
                            throw new Error("a Model changed while its Room was held");
                        })
                        .map(() => true);
                }),
            );
        },

        /**
         * Reopens a closed Room, without an API Key, and puts its Models to work again: their Statements that
         * wait, and their drawings. Gives whether the Room was closed. One that is due for erasing at `now`
         * stays closed.
         */
        reopenRoom(number: number, now: Date): AsyncResult<boolean, NotFound | TooLateToReopen> {
            return transactions.run(({ rooms, models, eventBus }) =>
                heldRoom(rooms, number)
                    .andThen((room) => mayReopen(room, now))
                    .andThen(({ id, closedAt }) => {
                        if (!closedAt) return Ok(false).toAsyncResult();
                        return models.inRoom(id).map(async (inRoom) => {
                            await rooms.setClosedAt(id, null);
                            for (const { number } of inRoom)
                                await eventBus.fireRoomReopened({ room: id, model: number });
                            return true;
                        });
                    }),
            );
        },

        /** Erases a closed Room at once, for good, if the Admin typed its name. */
        eraseRoom(number: number, typedName: string): AsyncResult<void, NotFound | NotErasable> {
            return erase(number, (room) => mayErase(room, typedName));
        },

        /**
         * Erases every Room that was closed 30 days ago or earlier at `now`, each in a transaction of its own,
         * and gives their numbers. One that the Admin reopens or erases at that moment is left out.
         */
        eraseDueRooms(now: Date): AsyncResult<number[], never> {
            const stillDue = (room: Room) => (room.closedAt && isDue(room.closedAt, now) ? Ok(room) : Err(NOT_FOUND));
            return transactions
                .run(({ rooms }) => rooms.closedBy(dueIfClosedBy(now)))
                .andThen((due) =>
                    due.reduce(
                        (erased: AsyncResult<number[], never>, number) =>
                            erased.andThen((numbers) =>
                                erase(number, stillDue)
                                    .map(() => [...numbers, number])
                                    .orElse(() => Ok(numbers)),
                            ),
                        Ok([]).toAsyncResult(),
                    ),
                );
        },
    };
}

/** Fails the Statement being processed in each of these Models, because their Room is closed at `at`. */
function failAllInterrupted(
    models: ModelRepository,
    interrupted: StoredModel[],
    at: Date,
): AsyncResult<unknown, VersionConflict> {
    return interrupted.reduce(
        (done: AsyncResult<unknown, VersionConflict>, stored) =>
            done.andThen(() => {
                const failed = failInterrupted(stored.state, { kind: "roomClosed" });
                return models.save(stored, recordTimes(stored.state, failed, at), stored.version);
            }),
        Ok.EMPTY.toAsyncResult(),
    );
}

/** The ID of the Room with this number. It stays inside this service. */
function roomIdOf(rooms: Pick<RoomRepository, "idOf">, number: number): AsyncResult<string, NotFound> {
    return rooms.idOf(number).andThen((found) => found.toResult(NOT_FOUND));
}

/** The Room with this number, open or closed, which no other transaction can enter until this one ends. */
function heldRoom(rooms: RoomRepository, number: number): AsyncResult<Room, NotFound> {
    return roomIdOf(rooms, number)
        .map(async (id) => {
            await rooms.hold(id);
            return id;
        })
        .andThen((id) => rooms.find(id))
        .andThen((room) => room.toResult(NOT_FOUND));
}
