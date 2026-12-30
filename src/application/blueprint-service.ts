// The application service for exporting: it reads what a Blueprint needs, and never writes (ADR 0017).

import { type AsyncResult, Err, Ok } from "ts-results-es";
import { blueprintFileName, blueprintOf, blueprintText } from "../domain/blueprint";
import {
    type AlsoExported,
    alsoExported,
    applicationOf,
    type Choice,
    canChoose,
    choices,
    choose,
    modelsOf,
} from "../domain/chosen-models";
import type { Archetype } from "../domain/platform";
import { contextNumberOf, modelName } from "../domain/references";
import { type ModelInRoom, type ModelRef, NOT_FOUND } from "../domain/repositories";
import { type UndecidedPlace, undecidedIn, undecidedPlaces } from "../domain/undecided";
import { type NotOpen, openRoom } from "./open-room";
import type { Transactions } from "./ports";

/** What a Modeler chose in the Export dialog. It is never stored. */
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

/** What the Export dialog shows. */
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
    /** The Room's Models as they are after the last finished Statement, if this one is among them. */
    const roomOf = (open: ModelRef): AsyncResult<ModelInRoom[], NotOpen> =>
        transactions
            .read(({ rooms, models }) => openRoom(rooms, open.room).andThen(() => models.inRoom(open.room)))
            .andThen((room) => (room.some((m) => m.number === open.model) ? Ok(room) : Err(NOT_FOUND)));

    const undecidedAmong = (numbers: number[], room: ModelInRoom[]): UndecidedModel[] => {
        const models = choose(numbers, room);
        const { has, designLevel } = applicationOf(models);
        return models.chosen
            .map(({ number, model }) => ({
                number,
                name: modelName(number, model.title),
                places: undecidedPlaces(model, undecidedIn(model, has, designLevel)),
            }))
            .filter(({ places }) => places.length > 0);
    };

    return {
        /**
         * What the Export dialog shows that was opened in this Model. A ticked Bounded Context that it doesn't list any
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
                .andThen((room) => {
                    const contexts = contextsIn(choice, room);
                    return contexts.length > 0 && archetypes.length > 0 && canChoose(contexts, open.model, room)
                        ? Ok({ room, models: modelsOf(contexts, open.model, room) })
                        : Err(NOT_FOUND);
                })
                .andThen(({ room, models }) => {
                    const undecided = strict ? undecidedAmong(models, room) : [];
                    return undecided.length > 0
                        ? Err({ kind: "notDecided" as const, undecided })
                        : Ok({ room, models });
                })
                .map(({ room, models }) => ({
                    name: blueprintFileName(room.find((m) => m.number === open.model)!.model.title),
                    text: blueprintText(blueprintOf(choose(models, room), archetypes)),
                }));
        },
    };
}
