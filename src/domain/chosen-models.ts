// Which Models of a Room belong to an export (ADR 0016), and which a Modeler can choose. The choice is never stored.

import { type Element, isDesignLevel } from "./model";
import { modelName, modelsReferringTo, type RoomModel, resolveReferences } from "./references";
import type { ModelInRoom } from "./repositories";

/** The Room's Models, as an export sees them: those that belong to the application, and all others. */
export interface ChosenModels {
    /** In the order of their numbers, each once, with their references resolved. */
    chosen: RoomModel[];
    /** The Room's other Models, as they are stored. They count as other Systems. */
    outside: RoomModel[];
}

/** The Model with its references resolved. */
const resolvedIn = ({ number, boundedContext, model }: RoomModel, room: RoomModel[]): RoomModel => ({
    number,
    boundedContext,
    model: resolveReferences(model, room, number),
});

/** Splits the Room's Models. A number that no Model of this Room has is left out. */
export function choose(numbers: readonly number[], room: RoomModel[]): ChosenModels {
    const byNumber = room.toSorted((a, b) => a.number - b.number);
    return {
        chosen: byNumber.filter((m) => numbers.includes(m.number)).map((m) => resolvedIn(m, room)),
        outside: byNumber.filter((m) => !numbers.includes(m.number)),
    };
}

/** Another Model of the Room that refers to something in the export and isn't in it. */
export interface Referrer {
    model: string;
    outsideThisExport: true;
}

export const referrer = ({ number, model }: RoomModel): Referrer => ({
    model: modelName(number, model.title),
    outsideThisExport: true,
});

/** What a chosen Model has to know about the other Models. */
export interface Application {
    /** Whether the Model with this number is in the export. */
    has: (model: number) => boolean;
    /** One of its Models has a Component. */
    designLevel: boolean;
    /** The Models outside that refer to this Element. None can use a private Domain Event, so it has none (ADR 0025). */
    referrersOf: (model: number, element: Element) => Referrer[];
}

export function applicationOf({ chosen, outside }: ChosenModels): Application {
    return {
        has: (model) => chosen.some((m) => m.number === model),
        designLevel: chosen.some((m) => isDesignLevel(m.model)),
        referrersOf: (model, { id, private: isPrivate }) => {
            if (isPrivate) return [];
            const referring = modelsReferringTo({ model, element: id }, [...chosen, ...outside]);
            return outside.filter((m) => referring.includes(m.number)).map(referrer);
        },
    };
}

/** An ID in the Blueprint: IDs are unique only within one Model. */
export const idIn = (modelId: string) => (id: string) => `${modelId}/${id}`;

/** A Model as the Export dialog lists it. */
export interface Choice {
    number: number;
    name: string;
    ticked: boolean;
    /** The names of the other ticked Models that it refers to. */
    refersTo: string[];
    /** The names of the other ticked Models that refer to it. */
    referredToBy: string[];
}

/** Whether the Export dialog that was opened in the Model `open` lists this one. */
const isListed = (m: ModelInRoom, open: number) => !m.takenOff || m.number === open;

/** Whether all of them can be chosen in the Export dialog that was opened in the Model `open`. */
export const canChoose = (numbers: readonly number[], open: number, room: ModelInRoom[]): boolean =>
    numbers.every((n) => room.some((m) => m.number === n && isListed(m, open)));

/**
 * The Models to choose from: those on a Wall, and the open one. The ticked ones, and those that refer to one of them
 * or that one of them refers to, come first; within both parts they are in the order of their names.
 */
export function choices(open: number, ticked: readonly number[], room: ModelInRoom[]): Choice[] {
    const listed = room.filter((m) => isListed(m, open));
    const nameOf = (m: RoomModel) => modelName(m.number, m.model.title);
    const tickedOnes = listed
        .filter((m) => ticked.includes(m.number))
        .map((m) => ({ number: m.number, name: nameOf(m), referring: modelsReferringTo({ model: m.number }, room) }));
    const all = listed.map((m): Choice => {
        const others = tickedOnes.filter((t) => t.number !== m.number);
        const referringTo = modelsReferringTo({ model: m.number }, room);
        return {
            number: m.number,
            name: nameOf(m),
            ticked: ticked.includes(m.number),
            refersTo: others.filter((t) => t.referring.includes(m.number)).map((t) => t.name),
            referredToBy: others.filter((t) => referringTo.includes(t.number)).map((t) => t.name),
        };
    });
    const isNear = (c: Choice) => c.ticked || c.refersTo.length > 0 || c.referredToBy.length > 0;
    const byName = all.toSorted((a, b) => a.name.localeCompare(b.name, "en") || a.number - b.number);
    return [...byName.filter(isNear), ...byName.filter((c) => !isNear(c))];
}
