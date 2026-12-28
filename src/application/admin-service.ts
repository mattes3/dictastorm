// The application service for the Admin (#113): the Rooms by name and numbers, one Room with its Models
// by Title, the failed and stuck Statements, erasing a Model that is taken off, and removing a Room's
// API Key. It knows a Room by its number and never gives its ID away (ADR 0020).

import { type AsyncResult, Err, Ok } from "ts-results-es";
import { isTitleTyped, type ModelToErase, modelToErase, type OnItsWall } from "../domain/erasing-models";
import { type FailedOrStuck, failedAndStuck } from "../domain/failed-and-stuck";
import { NOT_FOUND, type NotFound, type RoomRepository } from "../domain/repositories";
import {
    type ActivityOrder,
    inActivityOrder,
    inTitleOrder,
    type ModelOverview,
    namedLike,
    type RoomOverview,
} from "../domain/room-overview";
import type { Transactions } from "./ports";

/** What was typed to erase a Model is not its Title, or not any more. */
export type WrongTitle = { kind: "wrongTitle" };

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
         * stays. The Models that refer to it are drawn again. What Claude or PlantUML is working on for
         * it is dropped, because then the Model is not found.
         */
        eraseModel(number: number, model: number, typed: string): AsyncResult<void, NotFound | OnItsWall | WrongTitle> {
            return transactions.run(({ rooms, models, eventBus }) =>
                roomIdOf(rooms, number).andThen((room) =>
                    Ok.EMPTY.toAsyncResult()
                        .map(() => rooms.takeTurn(room))
                        .map(() => models.hold({ room, model }))
                        .andThen(() => models.inRoom(room))
                        .andThen((inRoom) => modelToErase(model, inRoom))
                        .andThen((asked) =>
                            isTitleTyped(typed, asked.title) ? Ok(asked) : Err({ kind: "wrongTitle" as const }),
                        )
                        .map(async ({ referring }) => {
                            await models.erase({ room, model });
                            for (const m of referring) await eventBus.fireOriginalChanged({ room, model: m.number });
                        }),
                ),
            );
        },

        /** Removes the Room's API Key, as a Modeler can in the Room dialog. */
        removeApiKey(number: number): AsyncResult<void, NotFound> {
            return transactions.run(({ rooms, apiKeys }) =>
                roomIdOf(rooms, number).map((room) => apiKeys.remove(room)),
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
    };
}

/** The ID of the Room with this number. It stays inside this service. */
function roomIdOf(rooms: Pick<RoomRepository, "idOf">, number: number): AsyncResult<string, NotFound> {
    return rooms.idOf(number).andThen((found) => found.toResult(NOT_FOUND));
}
