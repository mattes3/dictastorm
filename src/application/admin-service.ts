// The application service for the Admin (#113): the Rooms by name and numbers, one Room with its
// Models by Title, and the failed and stuck Statements. It knows a Room by its number and never gives its ID away (ADR 0020).

import type { AsyncResult } from "ts-results-es";
import { type FailedOrStuck, failedAndStuck } from "../domain/failed-and-stuck";
import { NOT_FOUND, type NotFound } from "../domain/repositories";
import {
    type ActivityOrder,
    inActivityOrder,
    inTitleOrder,
    type ModelOverview,
    namedLike,
    type RoomOverview,
} from "../domain/room-overview";
import type { Transactions } from "./ports";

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
