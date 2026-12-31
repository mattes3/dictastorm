// The application service for exporting Models as a Script. It reads, and never writes, so a choice is never stored.

import type { AsyncResult } from "ts-results-es";
import { type ModelRef, NOT_FOUND } from "../domain/repositories";
import { type ScriptChoices, type ScriptFile, scriptChoices, scriptOf } from "../domain/script";
import { type NotOpen, openRoom, withOpenModel } from "./open-room";
import type { Transactions } from "./ports";

export type ScriptService = ReturnType<typeof scriptService>;

export function scriptService({ transactions }: { transactions: Pick<Transactions, "read"> }) {
    return {
        /** What the Script dialog shows that was opened in this Model, with these Models ticked as far as they hang on a Wall. */
        choices(open: ModelRef, wanted: readonly number[]): AsyncResult<ScriptChoices, NotOpen> {
            return transactions.read(({ rooms, models }) =>
                openRoom(rooms, open.room)
                    .andThen(() => models.withCounts(open.room))
                    .andThen((room) => withOpenModel(open, room))
                    .andThen((room) => rooms.walls(open.room).map((walls) => scriptChoices(wanted, walls, room))),
            );
        },

        /**
         * One Script of the chosen Models. A number that the dialog doesn't offer is not found, so neither a Model of
         * another Room nor one that is taken off gets into the file. Without a processed Statement there is no Script.
         */
        exportModels(open: ModelRef, numbers: readonly number[]): AsyncResult<ScriptFile, NotOpen> {
            return transactions
                .read(({ rooms, models }) =>
                    openRoom(rooms, open.room).andThen(() => models.withStatements(open.room, numbers)),
                )
                .andThen((room) => withOpenModel(open, room))
                .andThen((room) => scriptOf(numbers, room).toResult(NOT_FOUND));
        },
    };
}
