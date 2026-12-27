// The application service for exporting: it reads what a Blueprint needs, and never writes (ADR 0017).

import type { AsyncResult } from "ts-results-es";
import { blueprintFileName, blueprintOf, blueprintText } from "../domain/blueprint";
import { resolveReferences } from "../domain/references";
import { type ModelRef, NOT_FOUND, type NotFound } from "../domain/repositories";
import type { Transactions } from "./ports";

/** A Blueprint as a Modeler gets it: its file name and its text. */
export interface BlueprintFile {
    name: string;
    text: string;
}

export type BlueprintService = ReturnType<typeof blueprintService>;

export function blueprintService({ transactions }: { transactions: Pick<Transactions, "read"> }) {
    return {
        /** The Blueprint of the Model as it is after the last finished Statement. */
        exportModel(ref: ModelRef): AsyncResult<BlueprintFile, NotFound> {
            return transactions
                .read(({ models }) =>
                    models
                        .find(ref)
                        .andThen((found) => found.toResult(NOT_FOUND))
                        .andThen(({ state }) =>
                            models.inRoom(ref.room).map((inRoom) => resolveReferences(state.model, inRoom)),
                        ),
                )
                .map((model) => ({
                    name: blueprintFileName(model.title),
                    text: blueprintText(blueprintOf(ref.model, model)),
                }));
        },
    };
}
