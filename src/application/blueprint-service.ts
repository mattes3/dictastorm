// The application service for exporting: it reads what a Blueprint needs, and never writes (ADR 0017).

import { type AsyncResult, Err, Ok } from "ts-results-es";
import { blueprintFileName, blueprintOf, blueprintText } from "../domain/blueprint";
import { applicationOf, type Choice, canChoose, choices, choose } from "../domain/chosen-models";
import type { Archetype } from "../domain/platform";
import { modelName } from "../domain/references";
import { type ModelInRoom, type ModelRef, NOT_FOUND } from "../domain/repositories";
import { type UndecidedPlace, undecidedIn, undecidedPlaces } from "../domain/undecided";
import { type NotOpen, openRoom } from "./open-room";
import type { Transactions } from "./ports";

/** What a Modeler chose in the Export dialog. It is never stored. */
export interface ExportChoice {
    /** The numbers of the ticked Models, in any order. */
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

/** What is undecided in one of the ticked Models. */
export interface UndecidedModel {
    number: number;
    name: string;
    places: UndecidedPlace[];
}

/** What the Export dialog shows. */
export interface ExportOptions {
    models: Choice[];
    /** The ticked ones. */
    archetypes: Archetype[];
    strict: boolean;
    /** The names of the Models that were ticked and that it doesn't list any more. */
    takenOff: string[];
    /** The ticked Models with a Gap or a Hot Spot, in the order of their numbers. */
    undecided: UndecidedModel[];
}

/** There is no strict Blueprint, because of these Gaps and Hot Spots. */
export type NotDecided = { kind: "notDecided"; undecided: UndecidedModel[] };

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
         * What the Export dialog shows that was opened in this Model. A ticked Model that it doesn't list any more, for
         * example because it was taken off meanwhile, isn't ticked any more either.
         */
        options(open: ModelRef, { models, archetypes, strict }: ExportChoice): AsyncResult<ExportOptions, NotOpen> {
            return roomOf(open).map((room) => {
                const ticked = models.filter((n) => canChoose([n], open.model, room));
                return {
                    models: choices(open.model, ticked, room),
                    archetypes,
                    strict,
                    takenOff: room
                        .filter((m) => models.includes(m.number) && !ticked.includes(m.number))
                        .map((m) => modelName(m.number, m.model.title)),
                    undecided: undecidedAmong(ticked, room),
                };
            });
        },

        /**
         * One Blueprint of the chosen Models, called after the open one. A number that the dialog doesn't list is not
         * found, so a Model of another Room never gets into the file. Without a Model or an
         * archetype there is no Blueprint either.
         */
        exportModels(
            open: ModelRef,
            { models, archetypes, strict }: ExportChoice,
        ): AsyncResult<BlueprintFile, NotOpen | NotDecided> {
            return roomOf(open)
                .andThen((room) =>
                    models.length > 0 && archetypes.length > 0 && canChoose(models, open.model, room)
                        ? Ok(room)
                        : Err(NOT_FOUND),
                )
                .andThen((room) => {
                    const undecided = strict ? undecidedAmong(models, room) : [];
                    return undecided.length > 0 ? Err({ kind: "notDecided" as const, undecided }) : Ok(room);
                })
                .map((room) => ({
                    name: blueprintFileName(room.find((m) => m.number === open.model)!.model.title),
                    text: blueprintText(blueprintOf(choose(models, room), archetypes)),
                }));
        },
    };
}
