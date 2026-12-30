// Which Models of a Room belong to an export (ADR 0016), and which Bounded Contexts a Modeler can choose, always as a
// whole (ADR 0027). The choice is never stored.

import { type Element, isDesignLevel } from "./model";
import { modelName, modelsReferringTo, type NamedContext, type RoomModel, resolveReferences } from "./references";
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
    /** Whether this is a Bounded Context in the export, given what a System is. */
    hasContext: (context: NamedContext | undefined) => boolean;
    /** The name of the Bounded Context of the Model with this number; undefined once the Model is erased. */
    contextNameOf: (model: number) => string | undefined;
    /** One of its Models has a Component. */
    designLevel: boolean;
    /** The Models outside that refer to this Element. None can use a private Domain Event, so it has none (ADR 0025). */
    referrersOf: (model: number, element: Element) => Referrer[];
}

export function applicationOf({ chosen, outside }: ChosenModels): Application {
    return {
        has: (model) => chosen.some((m) => m.number === model),
        hasContext: (context) => chosen.some((m) => m.boundedContext.number === context?.number),
        contextNameOf: (model) => [...chosen, ...outside].find((m) => m.number === model)?.boundedContext.name,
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

/** A Bounded Context as the Export dialog lists it. It is ticked only as a whole. */
export interface Choice {
    number: number;
    name: string;
    ticked: boolean;
    /** The names of its Models that an export has. */
    models: string[];
    /** The names of the other ticked Bounded Contexts that one of these Models refers to. */
    refersTo: string[];
    /** The names of the other ticked Bounded Contexts with a Model that refers to one of these. */
    referredToBy: string[];
}

/** The Models that an export from the Model `open` can have: those on a Wall, and the open one, also if it is taken off. */
const exportable = (open: number, room: ModelInRoom[]): ModelInRoom[] =>
    room.filter((m) => !m.takenOff || m.number === open).toSorted((a, b) => a.number - b.number);

/** Whether each of these Bounded Contexts has a Model that an export from the Model `open` can have. */
export const canChoose = (contexts: readonly number[], open: number, room: ModelInRoom[]): boolean =>
    contexts.every((n) => exportable(open, room).some((m) => m.boundedContext.number === n));

/** The numbers of the Models in an export of these Bounded Contexts, each as a whole. */
export const modelsOf = (contexts: readonly number[], open: number, room: ModelInRoom[]): number[] =>
    exportable(open, room)
        .filter((m) => contexts.includes(m.boundedContext.number))
        .map((m) => m.number);

/** The number of the Bounded Context of a Model that an export from the Model `open` can have. */
export const contextOf = (model: number, open: number, room: ModelInRoom[]): number | undefined =>
    exportable(open, room).find((m) => m.number === model)?.boundedContext.number;

/**
 * The Bounded Contexts to choose from. The ticked ones, and those that refer to one of them or that one of them refers
 * to, come first; within both parts they are in the order of their names.
 */
export function choices(open: number, ticked: readonly number[], room: ModelInRoom[]): Choice[] {
    const listed = exportable(open, room);
    const contexts = new Map(listed.map(({ boundedContext }) => [boundedContext.number, boundedContext]));
    const all = [...contexts.values()].map(({ number, name }) => {
        const models = listed.filter((m) => m.boundedContext.number === number);
        const referring = new Set(models.flatMap((m) => modelsReferringTo({ model: m.number }, room)));
        return { number, name, ticked: ticked.includes(number), models, referring };
    });
    type Listed = (typeof all)[number];
    const refersTo = (from: Listed, to: Listed) => from.models.some((m) => to.referring.has(m.number));
    const choicesOfAll = all.map(({ referring: _, ...context }, i): Choice => {
        const others = all.filter((o) => o.ticked && o.number !== context.number);
        return {
            ...context,
            models: context.models.map((m) => modelName(m.number, m.model.title)),
            refersTo: others.filter((o) => refersTo(all[i]!, o)).map((o) => o.name),
            referredToBy: others.filter((o) => refersTo(o, all[i]!)).map((o) => o.name),
        };
    });
    const isNear = (c: Choice) => c.ticked || c.refersTo.length > 0 || c.referredToBy.length > 0;
    const byName = choicesOfAll.toSorted((a, b) => a.name.localeCompare(b.name, "en") || a.number - b.number);
    return [...byName.filter(isNear), ...byName.filter((c) => !isNear(c))];
}
