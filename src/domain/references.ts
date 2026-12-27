// References between the Models of a Room (ADR 0015). An Element has one original, in the Model where
// it is produced or handled. An Element of another Model refers to it by that Model's number and the
// Element's ID, and shows its name and fields. References are resolved each time and never stored
// resolved, so a change to an original shows at once in the Models that refer to it.
//
// A reference holds no Room. Its number is only ever looked up among the Models of the same Room, which
// the caller passes in, so it can't lead into another Room, whatever Claude returns.

import { shownFields } from "./ddd";
import type { Element, ElementKind, Model } from "./model";

/** Where an original is: the number of its Model in the same Room, and its ID there. */
export interface Reference {
    model: number;
    element: string;
}

/** A Model of the Room, with its number. */
export interface RoomModel {
    number: number;
    model: Model;
}

/** What a resolved reference says about the original of an Element. */
export interface Original extends Reference {
    /** The Title of its Model. */
    title: string | null;
    /** The original is no longer in its Model. */
    removed?: true;
}

/** The kinds of Elements that can refer to an original in another Model. */
export const REFERRING_KINDS: ReadonlyArray<ElementKind> = ["command", "domain_event", "read_model"];

/** Every reference in the Model, with the kind of what it refers to. */
const referencesOf = (model: Model): { reference: Reference; kind: ElementKind }[] =>
    model.elements.flatMap((e) => (e.reference ? [{ reference: e.reference, kind: e.kind }] : []));

/**
 * The places a reference leads through, and the original at their end. A reference is made to an original,
 * but that one may be given a reference of its own later. Then the way goes on from there. There is no
 * original if an Element on the way is gone, or if the way leads in a circle, as after an Undo.
 */
function follow(
    reference: Reference,
    kind: ElementKind,
    models: RoomModel[],
): { way: Reference[]; original: { model: RoomModel; element: Element } | null } {
    const way: Reference[] = [];
    for (let next = reference; ; ) {
        const { model: number, element: id } = next;
        if (way.some((r) => r.model === number && r.element === id)) return { way, original: null };
        way.push(next);
        const model = models.find((m) => m.number === number);
        const element = model?.model.elements.find((e) => e.id === id && e.kind === kind);
        if (!model || !element) return { way, original: null };
        if (!element.reference) return { way, original: { model, element } };
        next = element.reference;
    }
}

/** The original that a reference to an Element of this kind leads to, given the Room's Models; null if it is gone. */
export const originalOf = (reference: Reference, kind: ElementKind, models: RoomModel[]) =>
    follow(reference, kind, models).original;

/**
 * The Model with the current name and fields of the original at each Element that refers to one, and with
 * what is known about that original in `original`. This is what pages, diagrams, Gaps and the Blueprint
 * are made from. It is never stored.
 */
export function resolveReferences(model: Model, models: RoomModel[]): Model {
    if (!hasReferences(model)) return model;
    return {
        ...model,
        elements: model.elements.map((e) => {
            if (!e.reference) return e;
            const { way, original: found } = follow(e.reference, e.kind, models);
            if (!found) {
                const last = way.at(-1)!;
                const title = models.find((m) => m.number === last.model)?.model.title ?? null;
                return { ...e, original: { ...last, title, removed: true } };
            }
            const { number, model: its } = found.model;
            const fields = shownFields(its, found.element);
            return {
                ...e,
                label: found.element.label,
                ...(fields && { fields }),
                original: { model: number, element: found.element.id, title: its.title },
            };
        }),
    };
}

export const hasReferences = (model: Model): boolean => referencesOf(model).length > 0;

/** The Model as stored, but with the current names of the originals: the names a Modeler sees and dictates. */
export function withCurrentNames(model: Model, models: RoomModel[]): Model {
    const shown = new Map(resolveReferences(model, models).elements.map((e) => [e.id, e.label]));
    return { ...model, elements: model.elements.map((e) => (e.reference ? { ...e, label: shown.get(e.id)! } : e)) };
}

/**
 * The numbers of the other Models with a reference that leads to this Model, or to this one Element of it,
 * directly or on its way, also if what it leads to is gone.
 */
export function modelsReferringTo(target: { model: number; element?: string }, models: RoomModel[]): number[] {
    const isMet = (r: Reference) =>
        r.model === target.model && (target.element === undefined || r.element === target.element);
    return models
        .filter((m) => m.number !== target.model)
        .filter((m) => referencesOf(m.model).some((r) => follow(r.reference, r.kind, models).way.some(isMet)))
        .map((m) => m.number);
}

/** Another Model of the Room as Claude gets it: what can be referred to there, without fields. */
export interface OtherModel {
    number: number;
    title: string | null;
    elements: { id: string; kind: ElementKind; name: string }[];
}

/**
 * The Room's Models other than the one with this number, each with what it can refer to there. An Element
 * whose original is gone, or is in this very Model, is left out, and so is a Model without a Title
 * and Elements.
 */
export function otherModels(number: number, models: RoomModel[]): OtherModel[] {
    return models
        .filter((m) => m.number !== number)
        .map((m) => ({
            number: m.number,
            title: m.model.title,
            elements: resolveReferences(m.model, models)
                .elements.filter((e) => REFERRING_KINDS.includes(e.kind))
                .filter((e) => !e.original?.removed && e.original?.model !== number)
                .map((e) => ({ id: e.id, kind: e.kind, name: e.label })),
        }))
        .filter((m) => m.title !== null || m.elements.length > 0);
}

/** A Model as other Models name it: its Title, or its number while it has none. */
export const modelName = (number: number, title: string | null): string => title ?? `Model ${number}`;
