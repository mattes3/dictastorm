// References between the Models of a Room (ADR 0015). An Element has one original, in the Model where
// it is produced or handled. An Element of another Model refers to it by that Model's number and the
// Element's ID, and shows its name and fields. References are resolved each time and never stored
// resolved, so a change to an original shows at once in the Models that refer to it. A field of type ID can
// refer to an aggregate or Entity in the same way.
//
// A reference holds no Room. Its number is only ever looked up among the Models of the same Room, which
// the caller passes in, so it can't lead into another Room, whatever Claude returns.

import type { BoundedContext } from "./bounded-contexts";
import {
    dddElements,
    type FieldDetails,
    identifiableIn,
    identifiables,
    lookedUp,
    type ShownLookup,
    shownFields,
    shownLookup,
    withoutAggregate,
} from "./ddd";
import { DDD_KIND_NAMES } from "./ddd-kinds";
import { allFields, type Field, type Identifiable, type IdReference } from "./fields";
import type { Element, ElementKind, Model } from "./model";
import { fieldsFromNowhere } from "./read-models";
import { sameWord } from "./words";

/** Where an original is: the number of its Model in the same Room, and its ID there. */
export interface Reference {
    model: number;
    element: string;
}

/** A Model of the Room, with its number and the Bounded Context it belongs to. */
export interface RoomModel {
    number: number;
    boundedContext: BoundedContext;
    model: Model;
}

/** What a resolved reference says about the original of an Element. */
export interface Original extends Reference {
    /** The Title of its Model. */
    title: string | null;
    /** The Bounded Context of its Model, if that is another one than this Model's; left out if nothing of it shows here. */
    boundedContext?: BoundedContext;
    /** Domain Event from another Bounded Context only: the ID of the Command it results from there. */
    resultsFrom?: string;
    /** The original is no longer in its Model. */
    removed?: true;
    /** The original is private there, so only its name shows here (ADR 0025). */
    private?: true;
    /** Read Model only: how it is found; left out while nobody has said it there. */
    lookup?: ShownLookup;
    /** The IDs of those of its fields that come from nowhere there; left out if there are none. */
    fromNowhere?: string[];
}

/** The Bounded Context that a dictated System is, because it has its name (ADR 0027). */
export interface NamedContext {
    /** Its number in the Room. */
    number: number;
    /** The Model with the System belongs to it. */
    own?: true;
}

/** The kinds of Elements that can refer to an original in another Model. */
export const REFERRING_KINDS: ReadonlyArray<ElementKind> = ["command", "domain_event", "read_model"];

/** Every reference of an Element in the Model, with the kind of what it refers to. */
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

/** The fields that other Models see of an original: none if it is private. */
export const fieldsOfOriginal = ({ model, element }: { model: RoomModel; element: Element }): Field[] | undefined =>
    element.private ? undefined : shownFields(model.model, element);

/** Why this Model can't use the original; undefined if it can. That is the Gap at the Element. */
export function whyWithheld(original: Original | undefined): "original removed" | "original is private" | undefined {
    if (original?.removed) return "original removed";
    return original?.private ? "original is private" : undefined;
}

export const isWithheld = (original: Original | undefined): boolean => whyWithheld(original) !== undefined;

/** The Model of the Room with this number. */
export const modelOf = (number: number, models: RoomModel[]): Model | undefined =>
    models.find((m) => m.number === number)?.model;

/** What the Model says about each field that refers to an aggregate or Entity of another Model. */
const idsElsewhere = (model: Model): (FieldDetails & { refersTo: IdReference & Reference })[] =>
    (model.ddd?.fields ?? []).filter(
        (f): f is FieldDetails & { refersTo: IdReference & Reference } => f.refersTo?.model !== undefined,
    );

/** The fields, at every depth, with another reference in the place of each. */
const withReferences = (fields: Field[], turn: (r: IdReference) => IdReference): Field[] =>
    fields.map((f) => ({
        ...f,
        ...(f.refersTo && { refersTo: turn(f.refersTo) }),
        ...(f.fields && { fields: withReferences(f.fields, turn) }),
    }));

/** The fields of an Element in the Model `from`, with references that lead to the same places from the Model `to`. */
export const seenFrom = (fields: Field[], from: number, to: number | null): Field[] =>
    withReferences(fields, ({ model = from, element }) => ({ ...(model !== to && { model }), element }));

/** What is wrong with a new reference of the field with this name, in words that say how to correct it. */
export function idReferenceProblem(
    name: string,
    { model: number, element }: IdReference,
    own: Model,
    others: RoomModel[],
): string | undefined {
    const insteadAsk = "leave the reference out and add a Hot Spot that asks";
    const its = number === undefined ? own : modelOf(number, others);
    if (!its) return `there is no other Model ${number} in this Room for the ID "${name}" to refer to; ${insteadAsk}`;
    if (identifiableIn(its, element)) return undefined;
    const id = withoutAggregate(element);
    const where = number === undefined ? "this Model" : `Model ${number}`;
    const target = dddElements(its).find((d) => d.id === id);
    if (target) {
        return `the ID "${name}" can't refer to "${id}": a ${DDD_KIND_NAMES[target.kind]} has no ID. Refer to an Entity or an aggregate, or leave the reference out`;
    }
    if (its.elements.some((e) => e.id === id && e.kind === "component")) {
        return `the ID "${name}" can't refer to the aggregate of "${id}", because that Component keeps no data; ${insteadAsk}`;
    }
    return `there is no Entity or Component with ID "${id}" in ${where} for the ID "${name}" to refer to; ${insteadAsk}`;
}

/**
 * The Model with the current name and fields of the original at each Element that refers to one, and with
 * what is known about that original in `original`; and with what each ID refers to in another Model. This is
 * what pages, diagrams, Gaps and the Blueprint are made from. It is never stored. `own` is the Model's number.
 */
export function resolveReferences(model: Model, models: RoomModel[], own: number): Model {
    const shown = withOriginals(withContextsNamed(model, models, own), models, own);
    // Where a field comes from depends on what the original's Model shows of others, but not on what is unknown there.
    const theirs = new Map<number, Model>();
    const modelWith = (number: number) => {
        const its = theirs.get(number) ?? withOriginals(modelOf(number, models)!, models, number);
        theirs.set(number, its);
        return its;
    };
    const elements = shown.elements.map((e) => {
        if (!e.original || isWithheld(e.original)) return e;
        const { model: number, element: id } = e.original;
        const its = modelWith(number);
        const unknown = fieldsFromNowhere(its, its.elements.find((x) => x.id === id)!);
        return unknown.length > 0 ? { ...e, original: { ...e.original, fromNowhere: unknown.map((f) => f.id) } } : e;
    });
    return elements.some((e, i) => e !== shown.elements[i]) ? { ...shown, elements } : shown;
}

/** The Systems that may be a Bounded Context: never the System under Design, which is the application itself. */
const otherSystems = (model: Model): Element[] =>
    model.elements.filter((e) => e.kind === "system" && !e.systemUnderDesign);

/**
 * The Model with the Bounded Context at each System that has the name of one, ignoring case. A Bounded Context
 * without Models isn't known here. There is nothing in it that a Command could be yet.
 */
function withContextsNamed(model: Model, models: RoomModel[], own: number): Model {
    const ownContext = models.find((m) => m.number === own)?.boundedContext.number;
    const found = new Map(
        otherSystems(model).flatMap((system): [Element, NamedContext][] => {
            const named = models.find((m) => sameWord(m.boundedContext.name, system.label.trim()));
            if (!named) return [];
            const { number } = named.boundedContext;
            return [[system, { number, ...(number === ownContext && { own: true as const }) }]];
        }),
    );
    if (found.size === 0) return model;
    return {
        ...model,
        elements: model.elements.map((e) => {
            const boundedContext = found.get(e);
            return boundedContext ? { ...e, boundedContext } : e;
        }),
    };
}

/** The same without `fromNowhere`. */
function withOriginals(model: Model, models: RoomModel[], own: number): Model {
    if (!hasReferences(model)) return model;
    const elsewhere = new Set<FieldDetails>(idsElsewhere(model));
    const ownContext = models.find((m) => m.number === own)?.boundedContext;
    // An ID of an original may lead back into this Model, and then it names no Model, like this Model's own IDs.
    const resolved = ({ model: number, element }: IdReference & Reference) =>
        number === own ? lookedUp({ element }, model) : lookedUp({ model: number, element }, modelOf(number, models));
    return {
        ...model,
        ...(model.ddd?.fields && {
            ddd: {
                ...model.ddd,
                fields: model.ddd.fields.map((f) =>
                    elsewhere.has(f) ? { ...f, refersTo: resolved(f.refersTo as IdReference & Reference) } : f,
                ),
            },
        }),
        elements: model.elements.map((e) => {
            if (!e.reference) return e;
            const { way, original: found } = follow(e.reference, e.kind, models);
            if (!found) {
                const last = way.at(-1)!;
                const title = modelOf(last.model, models)?.title ?? null;
                return { ...e, original: { ...last, title, removed: true } };
            }
            const { number, boundedContext, model: its } = found.model;
            const isAcross = ownContext && ownContext.number !== boundedContext.number && !found.element.private;
            const fields = fieldsOfOriginal(found);
            // An ID there may refer to something in the Model that has it, which is another one here.
            const fromHere = (fields: Field[]) =>
                withReferences(fields, ({ model = number, element }) => resolved({ model, element }));
            const lookup = e.kind === "read_model" ? shownLookup(its, found.element) : undefined;
            return {
                ...e,
                label: found.element.label,
                ...(fields && { fields: fromHere(fields) }),
                original: {
                    model: number,
                    element: found.element.id,
                    title: its.title,
                    ...(isAcross && {
                        boundedContext,
                        ...(found.element.resultsFrom && { resultsFrom: found.element.resultsFrom }),
                    }),
                    ...(found.element.private && { private: true as const }),
                    ...(lookup && { lookup: { ...lookup, ...(lookup.inputs && { inputs: fromHere(lookup.inputs) }) } }),
                },
            };
        }),
    };
}

const hasReferences = (model: Model): boolean => referencesOf(model).length > 0 || idsElsewhere(model).length > 0;

/** Whether what the Model shows may depend on the Room's Models: on originals, or on their Bounded Contexts. */
export const dependsOnRoom = (model: Model): boolean => hasReferences(model) || otherSystems(model).length > 0;

/** The numbers of the Models, among those in both lists, that show something else once the Room's Models are as in `after`. */
export function modelsShownDifferently(before: RoomModel[], after: RoomModel[]): number[] {
    const shownIn = (models: RoomModel[], number: number) => {
        const model = modelOf(number, models);
        return model && JSON.stringify(resolveReferences(model, models, number));
    };
    return before
        .map((m) => m.number)
        .filter((number) => modelOf(number, after) && shownIn(before, number) !== shownIn(after, number));
}

/**
 * The places in other Models that the Model shows something of: those its references lead through, and what the IDs
 * among its own fields and those of its originals refer to.
 */
function placesShown(model: Model, models: RoomModel[]): Reference[] {
    const ofElements = referencesOf(model).flatMap(({ reference, kind }) => {
        const { way, original } = follow(reference, kind, models);
        const fields = original && fieldsOfOriginal(original);
        const ids = allFields(fields ?? []).flatMap(({ refersTo }): Reference[] =>
            refersTo ? [{ model: refersTo.model ?? original!.model.number, element: refersTo.element }] : [],
        );
        return [...way, ...ids];
    });
    return [...ofElements, ...idsElsewhere(model).map((f) => f.refersTo)];
}

/** The Model as stored, but with the current names of the originals: the names a Modeler sees and dictates. */
export function withCurrentNames(model: Model, models: RoomModel[]): Model {
    const shown = (e: Element) => (e.reference && originalOf(e.reference, e.kind, models)?.element.label) || e.label;
    return { ...model, elements: model.elements.map((e) => (e.reference ? { ...e, label: shown(e) } : e)) };
}

/**
 * The numbers of the other Models with a reference that leads to this Model, or to this one Element, aggregate or
 * Entity of it, directly or on its way, also if what it leads to is gone. An ID of an original leads there too,
 * because the Model that refers to the original shows it.
 */
export function modelsReferringTo(target: { model: number; element?: string }, models: RoomModel[]): number[] {
    const isMet = (r: Reference) =>
        r.model === target.model && (target.element === undefined || r.element === target.element);
    return models
        .filter((m) => m.number !== target.model)
        .filter((m) => placesShown(m.model, models).some(isMet))
        .map((m) => m.number);
}

/** Another Model of the Room as Claude gets it: what can be referred to there, without fields. */
export interface OtherModel {
    number: number;
    title: string | null;
    /** The name of the Bounded Context it belongs to. */
    boundedContext: string;
    /**
     * `private`: a Domain Event that can't be referred to. `boundedContext`: the name of the one that the Element is
     * from, if that is another one than the Model's.
     */
    elements: { id: string; kind: ElementKind; name: string; private?: true; boundedContext?: string }[];
    /** What an ID can refer to there. An aggregate has the ID of its Component, as in a change. */
    identifiables: { id: string; kind: Identifiable["kind"]; name: string; component?: string }[];
}

/**
 * The Room's Models other than the one with this number, each with what it can refer to there. An Element
 * whose original is gone, or is in this very Model, is left out, and so is a Model without a Title
 * that has nothing to refer to. A private Domain Event is there and says so, so that nobody takes it for missing.
 */
export function otherModels(number: number, models: RoomModel[]): OtherModel[] {
    return models
        .filter((m) => m.number !== number)
        .map((m) => ({
            number: m.number,
            title: m.model.title,
            boundedContext: m.boundedContext.name,
            elements: resolveReferences(m.model, models, m.number)
                .elements.filter((e) => REFERRING_KINDS.includes(e.kind))
                .filter((e) => !e.original?.removed && e.original?.model !== number)
                .map((e) => ({
                    id: e.id,
                    kind: e.kind,
                    name: e.label,
                    ...((e.private || e.original?.private) && { private: true as const }),
                    ...(e.original?.boundedContext && { boundedContext: e.original.boundedContext.name }),
                })),
            identifiables: identifiables(m.model).map(({ id, kind, name, component }) => ({
                id: withoutAggregate(id),
                kind,
                name,
                ...(kind === "entity" && { component: component.name }),
            })),
        }))
        .filter((m) => m.title !== null || m.elements.length > 0 || m.identifiables.length > 0);
}

/** A Model as other Models name it: its Title, or its number while it has none. */
export const modelName = (number: number, title: string | null): string => title ?? `Model ${number}`;

/** Where an original is, in words: its Model, behind the name of its Bounded Context if that is another one. */
export const placeOfOriginal = ({ model, title, boundedContext }: Original): string =>
    `${boundedContext ? `${boundedContext.name}: ` : ""}${modelName(model, title)}`;

/** The Model that an ID refers to, in words. */
export const placeOf = ({ model, title }: IdReference): string =>
    model === undefined ? "this Model" : modelName(model, title ?? null);
