// The application service for exporting Models as a Script. It reads, and never writes, so a choice is never stored.

import { type AsyncResult, Err, Ok } from "ts-results-es";
import { type ModelRef, NOT_FOUND } from "../domain/repositories";
import { hasScript, type ScriptChoices, scriptChoices, scriptFileName, scriptOf } from "../domain/script";
import { type NotOpen, openRoom } from "./open-room";
import type { Transactions } from "./ports";

/** A Script as a Modeler gets it: its file name and its text. */
export interface ScriptFile {
    name: string;
    text: string;
}

/** The Room's Models, if the open one is among them. */
const ifOpenIsThere = <M extends { number: number }>(open: ModelRef, room: M[]) =>
    room.some((m) => m.number === open.model) ? Ok(room) : Err(NOT_FOUND);

export type ScriptService = ReturnType<typeof scriptService>;

export function scriptService({ transactions }: { transactions: Pick<Transactions, "read"> }) {
    return {
        /** What the Script dialog shows that was opened in this Model, with these Models ticked as far as they hang on a Wall. */
        choices(open: ModelRef, wanted: readonly number[]): AsyncResult<ScriptChoices, NotOpen> {
            return transactions.read(({ rooms, models }) =>
                openRoom(rooms, open.room)
                    .andThen(() => models.withCounts(open.room))
                    .andThen((room) => ifOpenIsThere(open, room))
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
                .andThen((room) => ifOpenIsThere(open, room))
                .andThen((room) => (hasScript(numbers, room) ? Ok(room) : Err(NOT_FOUND)))
                .map((room) => ({ name: scriptFileName(numbers, room), text: scriptOf(numbers, room) }));
        },
    };
}
