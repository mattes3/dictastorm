// Which Models of a Room belong to an export (ADR 0016), and which Bounded Contexts a Modeler can choose, always as a
// whole (ADR 0027). The choice is never stored.

import { idFrom, isFromOtherModel } from "./fields";
import { type Element, isDesignLevel } from "./model";
import {
    inSameContext,
    modelName,
    modelsReferringTo,
    type NamedContext,
    originalOf,
    type RoomModel,
    resolveReferences,
} from "./references";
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

/**
 * Splits the Room's Models. A number that no Model of this Room has is left out. A Component has the Commands of the
 * chosen Models only, also of one that is taken off, so that everything in the export refers to something in it. An Actor
 * has the fields that any Model on a Wall says, because a coding agent would otherwise take them from the request.
 */
export function choose(numbers: readonly number[], room: RoomModel[]): ChosenModels {
    const byNumber = room.toSorted((a, b) => a.number - b.number);
    const asExported = room.map(
        ({ takenOff, ...m }): RoomModel =>
            numbers.includes(m.number) ? m : { ...m, ...(takenOff && { takenOff }), outsideThisExport: true },
    );
    return {
        chosen: byNumber.filter((m) => numbers.includes(m.number)).map((m) => resolvedIn(m, asExported)),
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

/** An ID in the Blueprint: IDs are unique only within one Model. In a whole Component, one of another Model has its number already. */
export const idIn = (model: number) => (id: string) => (isFromOtherModel(id) ? id : idFrom(model, id));

/** A Bounded Context as the Blueprint dialog lists it. It is ticked only as a whole. */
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

/**
 * The Models that an export from the Model `open` can have: those on a Wall, and the open one, also if it is taken off.
 * An agent has no Model open, so `open` is null there, as in all functions below.
 */
const exportable = (open: number | null, room: ModelInRoom[]): ModelInRoom[] =>
    room.filter((m) => !m.takenOff || m.number === open).toSorted((a, b) => a.number - b.number);

/** Those of them that belong to one of these Bounded Contexts. */
const exportableIn = (contexts: readonly number[], open: number | null, room: ModelInRoom[]): ModelInRoom[] =>
    exportable(open, room).filter((m) => contexts.includes(m.boundedContext.number));

/** Whether each of these Bounded Contexts has a Model that an export from the Model `open` can have. */
export const canChoose = (contexts: readonly number[], open: number | null, room: ModelInRoom[]): boolean =>
    contexts.every((n) => exportableIn([n], open, room).length > 0);

/**
 * The numbers of the Models in an export of these Bounded Contexts, each as a whole. The Model of an original Component
 * is among them also if it was taken off, because the state of the Component would be missing without it.
 */
export function modelsOf(contexts: readonly number[], open: number | null, room: ModelInRoom[]): number[] {
    const listed = exportableIn(contexts, open, room);
    return [...listed, ...originalsTakenOff(listed, room)].map((m) => m.number).toSorted((a, b) => a - b);
}

/** A Model that an export has although it was taken off, because these Components are described there. */
export interface AlsoExported {
    model: string;
    components: string[];
}

/** Those of an export of these Bounded Contexts, in the order of their numbers. */
export const alsoExported = (contexts: readonly number[], open: number, room: ModelInRoom[]): AlsoExported[] => {
    const listed = exportableIn(contexts, open, room);
    return originalsTakenOff(listed, room).map(({ number, model, components }) => ({
        model: modelName(number, model.title),
        components,
    }));
};

/** The other Models with an original Component that one of the `listed` or of these refers to, and the names of these Components. */
function originalsTakenOff(listed: ModelInRoom[], room: ModelInRoom[]): (ModelInRoom & { components: string[] })[] {
    const found = new Map<number, Set<string>>();
    const queue = [...listed];
    for (const m of queue) {
        for (const { kind, reference } of m.model.elements) {
            const original = kind === "component" && reference && originalOf(reference, kind, room);
            if (!original || !inSameContext(m.number, original.model.number, room)) continue;
            const { number } = original.model;
            if (listed.some((l) => l.number === number)) continue;
            const names = found.get(number) ?? new Set();
            found.set(number, names.add(original.element.label));
            // It may refer to a Component of yet another one itself.
            if (names.size === 1 && !queue.some((q) => q.number === number)) {
                queue.push(room.find((r) => r.number === number)!);
            }
        }
    }
    return room
        .flatMap((m) => {
            const components = found.get(m.number);
            return components ? [{ ...m, components: [...components] }] : [];
        })
        .toSorted((a, b) => a.number - b.number);
}

/**
 * The Bounded Contexts to choose from. The ticked ones, and those that refer to one of them or that one of them refers
 * to, come first; within both parts they are in the order of their names.
 */
export function choices(open: number | null, ticked: readonly number[], room: ModelInRoom[]): Choice[] {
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
