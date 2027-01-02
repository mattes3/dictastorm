// The application service for exporting a Blueprint, by a Modeler, or by an agent (#173). It reads what that needs, and
// never writes (ADR 0017).

import { type AsyncResult, Err, Ok, type Result } from "ts-results-es";
import { blueprintFileName, blueprintOf, blueprintText } from "../domain/blueprint";
import {
    type AlsoExported,
    alsoExported,
    type Choice,
    canChoose,
    choices,
    choose,
    modelsOf,
} from "../domain/chosen-models";
import type { Archetype } from "../domain/platform";
import { contextNumberOf, modelName } from "../domain/references";
import { type ModelInRoom, type ModelRef, NOT_FOUND, type NotFound } from "../domain/repositories";
import { type UndecidedPlace, undecidedInExport, undecidedPlaces } from "../domain/undecided";
import { type NotOpen, openRoom, withOpenModel } from "./open-room";
import type { Transactions } from "./ports";

/** What a Modeler chose in the Blueprint dialog. It is never stored. */
export interface ExportChoice {
    /** The numbers of the ticked Bounded Contexts, in any order. */
    boundedContexts: number[];
    /** The numbers of Models that each stand for their whole Bounded Context: the open one at first, or those of an old link. */
    models: number[];
    /** The ticked archetypes, in any order. */
    archetypes: Archetype[];
    strict: boolean;
}

/** A Blueprint as a Modeler gets it: its file name and its text. */
export interface BlueprintFile {
    name: string;
    text: string;
}

/** What is undecided in one of the Models to export. */
export interface UndecidedModel {
    number: number;
    name: string;
    places: UndecidedPlace[];
}

/** What the Blueprint dialog shows. */
export interface ExportOptions {
    boundedContexts: Choice[];
    /** The ticked ones. */
    archetypes: Archetype[];
    strict: boolean;
    /** The names of the Bounded Contexts that were ticked and that it doesn't list any more, without a Model on a Wall. */
    withoutModels: string[];
    /** The Models that the Blueprint has although they were taken off, because a Component is described there. */
    alsoContains: AlsoExported[];
    /** The Models of the ticked ones with a Gap or a Hot Spot, in the order of their numbers. */
    undecided: UndecidedModel[];
}

/** A Bounded Context that an agent can read, with the names of its Models. */
export type ReadableContext = Pick<Choice, "number" | "name" | "models">;

/** There is no strict Blueprint, because of these Gaps and Hot Spots. */
export type NotDecided = { kind: "notDecided"; undecided: UndecidedModel[] };

/** No Bounded Context has this number, so a choice with it is not found. */
const NONE = 0;

/** The numbers of the chosen Bounded Contexts, also of those that an old link names by one of their Models. */
const contextsIn = ({ boundedContexts, models }: ExportChoice, room: ModelInRoom[]): number[] => [
    ...boundedContexts,
    // Also of one that is taken off by now: `canChoose` says whether anything of its Bounded Context can be exported.
    ...models.map((n) => contextNumberOf(n, room) ?? NONE),
];

export type BlueprintService = ReturnType<typeof blueprintService>;

export function blueprintService({ transactions }: { transactions: Pick<Transactions, "read"> }) {
    /** The Room's Models as they are after the last finished Statement. */
    const modelsIn = (room: string): AsyncResult<ModelInRoom[], NotOpen> =>
        transactions.read(({ rooms, models }) => openRoom(rooms, room).andThen(() => models.inRoom(room)));

    /** The same, if this Model is among them. */
    const roomOf = (open: ModelRef): AsyncResult<ModelInRoom[], NotOpen> =>
        modelsIn(open.room).andThen((room) => withOpenModel(open, room));

    /** The numbers of the Models in a Blueprint of these Bounded Contexts, if there can be one. */
    const chosenIn = (
        room: ModelInRoom[],
        contexts: number[],
        archetypes: Archetype[],
        open: number | null,
    ): Result<number[], NotFound> =>
        contexts.length > 0 && archetypes.length > 0 && canChoose(contexts, open, room)
            ? Ok(modelsOf(contexts, open, room))
            : Err(NOT_FOUND);

    const textFor = (models: number[], room: ModelInRoom[], archetypes: Archetype[]): string =>
        blueprintText(blueprintOf(choose(models, room), archetypes));

    const undecidedAmong = (numbers: number[], room: ModelInRoom[]): UndecidedModel[] => {
        return undecidedInExport(choose(numbers, room))
            .map(({ number, model, undecided }) => ({
                number,
                name: modelName(number, model.title),
                places: undecidedPlaces(model, undecided),
            }))
            .filter(({ places }) => places.length > 0);
    };

    return {
        /**
         * What the Blueprint dialog shows that was opened in this Model. A ticked Bounded Context that it doesn't list any
         * more, for example because its last Model was taken off meanwhile, isn't ticked any more either.
         */
        options(open: ModelRef, choice: ExportChoice): AsyncResult<ExportOptions, NotOpen> {
            return roomOf(open).andThen((room) =>
                transactions
                    .read(({ rooms }) => rooms.boundedContexts(open.room))
                    .map((inRoom) => {
                        const wanted = contextsIn(choice, room);
                        const ticked = wanted.filter((n) => canChoose([n], open.model, room));
                        return {
                            boundedContexts: choices(open.model, ticked, room),
                            archetypes: choice.archetypes,
                            strict: choice.strict,
                            withoutModels: inRoom
                                .filter((b) => wanted.includes(b.number) && !ticked.includes(b.number))
                                .map((b) => b.name),
                            alsoContains: alsoExported(ticked, open.model, room),
                            undecided: undecidedAmong(modelsOf(ticked, open.model, room), room),
                        };
                    }),
            );
        },

        /**
         * One Blueprint of the chosen Bounded Contexts, each with all its Models, called after the open Model. A number
         * that the dialog doesn't list is not found, so a Model of another Room never gets into the file. Without a
         * Bounded Context or an archetype there is no Blueprint either.
         */
        exportBoundedContexts(open: ModelRef, choice: ExportChoice): AsyncResult<BlueprintFile, NotOpen | NotDecided> {
            const { archetypes, strict } = choice;
            return roomOf(open)
                .andThen((room) =>
                    chosenIn(room, contextsIn(choice, room), archetypes, open.model).map((models) => ({
                        room,
                        models,
                    })),
                )
                .andThen(({ room, models }) => {
                    const undecided = strict ? undecidedAmong(models, room) : [];
                    return undecided.length > 0
                        ? Err({ kind: "notDecided" as const, undecided })
                        : Ok({ room, models });
                })
                .map(({ room, models }) => ({
                    name: blueprintFileName(room.find((m) => m.number === open.model)!.model.title),
                    text: textFor(models, room, archetypes),
                }));
        },

        /** The Bounded Contexts that `textOf` can give, for an agent: those with a Model on a Wall. */
        readable(room: string): AsyncResult<ReadableContext[], NotOpen> {
            return modelsIn(room).map((models) =>
                choices(null, [], models).map(({ number, name, models }) => ({ number, name, models })),
            );
        },

        /**
         * The text of one Blueprint of these Bounded Contexts, for an agent, which has no Model open. It is the same that
         * `exportBoundedContexts` gives a Modeler for them, unless the one they have open is taken off. A Bounded Context
         * that isn't `readable` is not found, and without one, or without an archetype, there is no Blueprint.
         */
        textOf(room: string, boundedContexts: number[], archetypes: Archetype[]): AsyncResult<string, NotOpen> {
            return modelsIn(room).andThen((models) =>
                chosenIn(models, boundedContexts, archetypes, null).map((chosen) =>
                    textFor(chosen, models, archetypes),
                ),
            );
        },
    };
}
