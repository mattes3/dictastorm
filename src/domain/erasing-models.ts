// Which Model of a Room the Admin may erase, and what must be typed to do it (#116). Pure.

import { Err, Ok, type Result } from "ts-results-es";
import { modelName, modelsReferringTo } from "./references";
import { type ModelInRoom, NOT_FOUND, type NotFound } from "./repositories";
import { isTyped } from "./words";

/** A Model that may be erased, and the other Models of its Room whose references to it would then break. */
export interface ModelToErase {
    number: number;
    title: string | null;
    referring: { number: number; name: string }[];
}

/** The Model hangs on its Wall: only one that is taken off may be erased. */
export type OnItsWall = { kind: "onItsWall" };

/** The Model with this number, if it may be erased, given all Models of its Room. */
export function modelToErase(number: number, models: ModelInRoom[]): Result<ModelToErase, NotFound | OnItsWall> {
    const found = models.find((m) => m.number === number);
    if (!found) return Err(NOT_FOUND);
    if (!found.takenOff) return Err({ kind: "onItsWall" });
    const referring = new Set(modelsReferringTo({ model: number }, models));
    return Ok({
        number,
        title: found.model.title,
        referring: models
            .filter((m) => referring.has(m.number))
            .map((m) => ({ number: m.number, name: modelName(m.number, m.model.title) })),
    });
}

/** The Model's Title as the admin pages and the Model page show it, and as the Admin types it to erase the Model. */
export const shownTitle = (title: string | null): string => title ?? "Untitled";

/** What was typed to erase a Model is not its Title, or not any more. */
export type WrongTitle = { kind: "wrongTitle" };

/** Whether the Admin may erase the Model with this number now: it is taken off, and they typed its Title. */
export const mayEraseModel = (
    number: number,
    models: ModelInRoom[],
    typedTitle: string,
): Result<ModelToErase, NotFound | OnItsWall | WrongTitle> =>
    modelToErase(number, models).andThen((model) =>
        isTyped(typedTitle, shownTitle(model.title)) ? Ok(model) : Err({ kind: "wrongTitle" as const }),
    );
