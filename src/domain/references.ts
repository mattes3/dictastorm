// References between the Models of a Room (ADR 0015). An Element has one original, in the Model where
// it is produced or handled. An Element of another Model refers to it by that Model's number and the
// Element's ID, and shows its name and fields. References are resolved each time and never stored
// resolved, so a change to an original shows at once in the Models that refer to it. A field of type ID can
// refer to an aggregate or Entity in the same way. A Component refers only to one of its own Bounded Context, and only
// its state is that of the original: its Commands stay in the Model of their process (ADR 0027).
//
// A reference holds no Room. Its number is only ever looked up among the Models of the same Room, which
// the caller passes in, so it can't lead into another Room, whatever Claude returns.

import { actorsAt, type KnownElsewhere, suppliedForOthers } from "./actors";
import type { BoundedContext } from "./bounded-contexts";
import {
    aggregateDetails,
    aggregateIdentity,
    dddElements,
    dddElementsOf,
    type FieldDetails,
    fieldOwners,
    identifiableIn,
    identifiables,
    lookedUp,
    type OriginalAggregate,
    type ShownLookup,
    shownFields,
    shownLookup,
    withoutAggregate,
    withoutHeld,
} from "./ddd";
import { DDD_KIND_NAMES } from "./ddd-kinds";
import { allFields, type Field, type Identifiable, type IdReference, idFrom, idThere, modelFrom } from "./fields";
import type { Element, ElementKind, Model } from "./model";
import { dictatedOperations } from "./operations";
import { idsOfItsAggregate } from "./origins";
import { fieldsFromNowhere } from "./read-models";
import { withWholeComponents } from "./whole-components";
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
    /** It hangs on no Wall. */
    takenOff?: boolean;
    /** The Models are seen as an export has them (`choose`), and this one isn't in it. */
    outsideThisExport?: true;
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
    /** Component only: the original is in another Bounded Context now, so only its name shows here. */
    otherBoundedContext?: true;
    /** Component only: its state, left out if only its name shows. */
    aggregate?: OriginalAggregate;
    /** Read Model only: how it is found; left out while nobody has said it there. */
    lookup?: ShownLookup;
    /** The IDs of those of its fields that come from nowhere there; left out if there are none. */
    fromNowhere?: string[];
    /**
     * The IDs of those fields of a Command that are the ID of the aggregate it works on, or of those inputs of a Read
     * Model's Lookup that are the ID of the aggregate it shows; left out if there are none.
     */
    ownIds?: string[];
}

/** The Bounded Context that a dictated System is, because it has its name (ADR 0027). */
export interface NamedContext {
    /** Its number in the Room. */
    number: number;
    /** The Model with the System belongs to it. */
    own?: true;
}

/** The kinds of Elements that can refer to an original in another Model. */
export const REFERRING_KINDS: ReadonlyArray<ElementKind> = ["command", "domain_event", "read_model", "component"];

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
export function whyWithheld(
    original: Original | undefined,
): "original removed" | "original is private" | "original in another Bounded Context" | undefined {
    if (original?.removed) return "original removed";
    if (original?.otherBoundedContext) return "original in another Bounded Context";
    return original?.private ? "original is private" : undefined;
}

export const isWithheld = (original: Original | undefined): boolean => whyWithheld(original) !== undefined;

/** The Model of the Room with this number. */
export const modelOf = (number: number, models: RoomModel[]): Model | undefined =>
    models.find((m) => m.number === number)?.model;

/** The number of the Bounded Context that the Model with this number belongs to; undefined if the Model isn't there. */
export const contextNumberOf = (number: number | null | undefined, models: RoomModel[]): number | undefined =>
    models.find((m) => m.number === number)?.boundedContext.number;

/** Whether both Models are there and belong to the same Bounded Context. */
export function inSameContext(a: number | null, b: number, models: RoomModel[]): boolean {
    const context = contextNumberOf(a, models);
    return context !== undefined && context === contextNumberOf(b, models);
}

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

/**
 * The ID with the original in the place of a Component that refers to it, seen from the Model `from`, which is one of the
 * `models`. If that original is gone, it stays as it is.
 */
export function idAtOriginal(id: IdReference, from: number | null, models: RoomModel[]): IdReference {
    const { model = from, element } = id;
    const its = models.find((m) => m.number === model)?.model;
    const component = its?.elements.find((e) => e.id === withoutAggregate(element) && e.kind === "component");
    const original = component?.reference && originalOf(component.reference, "component", models);
    if (!original) return id;
    const { number } = original.model;
    return { ...(number !== from && { model: number }), element: aggregateIdentity(original.element).id };
}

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
 * what is known about that original in `original`; with what each ID refers to in another Model; and with all of each
 * Component that several Models describe, in `whole`. This is what pages, diagrams, Gaps and the Blueprint are made from.
 * It is never stored. `own` is the Model's number.
 */
export function resolveReferences(model: Model, models: RoomModel[], own: number): Model {
    const shown = withModuleNames(withOriginals(withContextsNamed(model, models, own), models, own), models, own);
    // Where a field comes from depends on what the original's Model shows of others, but not on what is unknown there.
    const theirs = new Map<number, Model>();
    const modelWith = (number: number) => {
        const its =
            theirs.get(number) ??
            withModuleNames(withOriginals(modelOf(number, models)!, models, number), models, number);
        theirs.set(number, its);
        return its;
    };
    const atOriginals = (e: Element): Element => {
        if (!e.original || isWithheld(e.original)) return e;
        const { model: number, element: id } = e.original;
        const its = modelWith(number);
        const there = its.elements.find((x) => x.id === id)!;
        const unknown = fieldsFromNowhere(its, there);
        const ownIds = e.kind === "command" || e.kind === "read_model" ? idsOfItsAggregate(its, there) : [];
        if (unknown.length + ownIds.length === 0) return e;
        return {
            ...e,
            original: {
                ...e.original,
                ...(unknown.length > 0 && { fromNowhere: unknown.map((f) => f.id) }),
                ...(ownIds.length > 0 && { ownIds }),
            },
        };
    };
    const withOrigins = (its: Model, number: number) =>
        withActorsElsewhere(mapElements(its, atOriginals), models, number);
    const withActors = withSuppliedElsewhere(withOrigins(shown, own), models, own, (number) =>
        withOrigins(modelWith(number), number),
    );
    return withWholeComponents(withDescribedTwice(withActors, models, own), models, own, (number) =>
        withDescribedTwice(modelWith(number), models, number),
    );
}

/** The Model with each Element turned into another; the same one if none changes. */
function mapElements(model: Model, turn: (e: Element) => Element): Model {
    const elements = model.elements.map(turn);
    return elements.some((e, i) => e !== model.elements[i]) ? { ...model, elements } : model;
}

/** The Model with only those Modules at its Components and Policies that its Bounded Context has now. */
export const withModulesOf = ({ modules = [] }: BoundedContext, model: Model): Model => ({
    ...model,
    elements: model.elements.map((e) => {
        if (e.module === undefined || modules.some((m) => m.number === e.module)) return e;
        const { module: _, ...others } = e;
        return others;
    }),
});

/** The Model with the Module at each Component and Policy that belongs to one. That of a Component is said at its original. */
function withModuleNames(model: Model, models: RoomModel[], own: number): Model {
    const context = models.find((m) => m.number === own)?.boundedContext;
    if (!context) return model;
    const atOriginal = (e: Element): Element => {
        if (e.kind !== "component" || !e.original || isWithheld(e.original)) return e;
        const { model: number, element: id } = e.original;
        const module = modelOf(number, models)?.elements.find((x) => x.id === id)?.module;
        return module === undefined ? e : { ...e, module };
    };
    const known = withModulesOf(context, { ...model, elements: model.elements.map(atOriginal) });
    const nameOf = (number: number) => context.modules!.find((m) => m.number === number)!.name;
    return {
        ...known,
        elements: known.elements.map((e) => (e.module === undefined ? e : { ...e, moduleName: nameOf(e.module) })),
    };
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

/** Until Modelers name a Component, Claude calls it "Component" in their language, with a number if there are several. */
const isUnnamed = ({ label }: Element): boolean => /^(component|komponente)( \d+)?$/i.test(label.trim());

/**
 * The Model with the other places of each Component that is described more than once in its Bounded Context, also if
 * the other Model is taken off. In an export, only its own Models count.
 */
function withDescribedTwice(model: Model, models: RoomModel[], own: number): Model {
    const isOriginal = (e: Element) => e.kind === "component" && !e.reference && !isUnnamed(e);
    if (!model.elements.some(isOriginal)) return model;
    const others = models.filter(
        (m) => m.number !== own && !m.outsideThisExport && inSameContext(own, m.number, models),
    );
    return mapElements(model, (e) => {
        if (!isOriginal(e)) return e;
        const alsoDescribedIn = others
            .filter((m) => m.model.elements.some((x) => isOriginal(x) && sameWord(x.label.trim(), e.label.trim())))
            .map(({ number, model: { title } }) => ({ model: number, title }));
        return alsoDescribedIn.length > 0 ? { ...e, alsoDescribedIn } : e;
    });
}

/**
 * The Model as it is stored, but each Component that refers to an original has the state of that one in `original`. By
 * this, `applyChanges` checks what a Statement says about the Commands of such a Component.
 */
export const withOriginalComponents = (model: Model, models: RoomModel[], own: number | null): Model =>
    own !== null && model.elements.some((e) => e.kind === "component" && e.reference)
        ? { ...model, elements: withOriginals(model, models, own, ["component"]).elements }
        : model;

/**
 * Gives what an ID of another Model refers to, seen from this one. It may lead back into this Model, and then it names
 * no Model, like this Model's own IDs.
 */
const idsSeenFrom =
    (model: Model, models: RoomModel[], own: number) =>
    (id: IdReference & Reference): IdReference => {
        const { model: number = own, element } = idAtOriginal(id, own, models);
        return number === own
            ? lookedUp({ element }, model)
            : lookedUp({ model: number, element }, modelOf(number, models));
    };

/** What the Model with this number says about its Actor, as the Model `own` shows it. */
function knownIn({ number, model: its }: RoomModel, actor: Element, model: Model, models: RoomModel[], own: number) {
    const resolved = idsSeenFrom(model, models, own);
    const fields = withoutHeld(shownFields(its, actor) ?? []);
    return withNumber(
        number,
        withReferences(fields, ({ model = number, element }) => resolved({ model, element })),
    );
}

/** The other Models that count for what an Actor is known by and supplies: those on a Wall, also if an export doesn't have them. */
const countingForActors = (models: RoomModel[], own: number): RoomModel[] =>
    models.filter((m) => m.number !== own && !m.takenOff).toSorted((a, b) => a.number - b.number);

/**
 * The Model with what the Room's other Models say about each of its Actors. The name decides, whatever the Bounded
 * Context, as in an export (ADR 0028).
 */
export function withActorsElsewhere(model: Model, models: RoomModel[], own: number | null): Model {
    if (own === null) return model;
    const counting = countingForActors(models, own);
    return mapElements(model, (e) => {
        if (e.kind !== "actor") return e;
        const knownElsewhere = counting.flatMap((m): KnownElsewhere[] => {
            const its = m.model.elements.find((x) => x.kind === "actor" && sameWord(x.label, e.label));
            if (!its?.fields) return [];
            return [{ model: m.number, title: m.model.title, fields: knownIn(m, its, model, models, own) }];
        });
        const formerlyKnownBy = formerNames(model, e, models, counting);
        if (knownElsewhere.length + formerlyKnownBy.length === 0) return e;
        return {
            ...e,
            ...(knownElsewhere.length > 0 && { knownElsewhere }),
            ...(formerlyKnownBy.length > 0 && { formerlyKnownBy }),
        };
    });
}

/**
 * The Model with what the Actors of the Room's other Models supply, at each Command and Read Model that has an Actor here:
 * those of every Model that shows the same original, across Bounded Contexts (ADR 0028). `withOrigins` gives another Model
 * with all that decides where its fields come from.
 */
function withSuppliedElsewhere(
    model: Model,
    models: RoomModel[],
    own: number,
    withOrigins: (number: number) => Model,
): Model {
    const counting = countingForActors(models, own);
    return mapElements(model, (e) => {
        if ((e.kind !== "command" && e.kind !== "read_model") || isWithheld(e.original)) return e;
        if (actorsAt(model, e).length === 0) return e;
        const { model: number, element } = e.original ?? { model: own, element: e.id };
        const isShown = (m: RoomModel, x: Element) => {
            if (x.kind !== e.kind) return false;
            if (!x.reference) return m.number === number && x.id === element;
            const original = originalOf(x.reference, x.kind, models);
            return original?.model.number === number && original.element.id === element;
        };
        const suppliedElsewhere = counting.flatMap((m) =>
            m.model.elements
                .filter((x) => isShown(m, x) && actorsAt(m.model, x).length > 0)
                .flatMap(({ id }) => {
                    const its = withOrigins(m.number);
                    return suppliedForOthers(its, its.elements.find((x) => x.id === id)!);
                }),
        );
        return suppliedElsewhere.length > 0 ? { ...e, suppliedElsewhere } : e;
    });
}

/** The names of the fields that the dictated origins of this Actor take from Models that don't count now. */
const formerNames = (model: Model, { id }: Element, models: RoomModel[], counting: RoomModel[]) =>
    (model.ddd?.actorOrigins ?? []).flatMap(({ actor, fromField }) => {
        const there = actor === id && fromField !== undefined && models.find((m) => m.number === modelFrom(fromField));
        if (!there || counting.includes(there)) return [];
        const field = there.model.elements
            .filter((e) => e.kind === "actor")
            .flatMap((e) => allFields(shownFields(there.model, e) ?? []))
            .find((f) => f.id === idThere(fromField));
        return field ? [{ id: fromField, name: field.name }] : [];
    });

/** The fields of the Model with this number, with the IDs that they have in another Model. */
const withNumber = (number: number, fields: Field[]): Field[] =>
    fields.map((f) => ({
        ...f,
        id: idFrom(number, f.id),
        ...(f.held && { held: { ...f.held, id: idFrom(number, f.held.id) } }),
        ...(f.fields && { fields: withNumber(number, f.fields) }),
    }));

/** The same without `fromNowhere` and `alsoDescribedIn`, only for Elements of these kinds. */
function withOriginals(model: Model, models: RoomModel[], own: number, kinds = REFERRING_KINDS): Model {
    if (!hasReferences(model)) return model;
    const elsewhere = new Set<FieldDetails>(idsElsewhere(model));
    const ownContext = models.find((m) => m.number === own)?.boundedContext;
    const resolved = idsSeenFrom(model, models, own);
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
            if (!e.reference || !kinds.includes(e.kind)) return e;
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
            const isComponent = e.kind === "component";
            const isVisible = isComponent && inSameContext(own, number, models);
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
                        boundedContext: { number: boundedContext.number, name: boundedContext.name },
                        ...(found.element.resultsFrom && { resultsFrom: found.element.resultsFrom }),
                    }),
                    ...(found.element.private && { private: true as const }),
                    ...(isComponent && !isVisible && { otherBoundedContext: true as const }),
                    ...(isVisible && { aggregate: aggregateOfOriginal(found, fromHere) }),
                    ...(lookup && { lookup: { ...lookup, ...(lookup.inputs && { inputs: fromHere(lookup.inputs) }) } }),
                },
            };
        }),
    };
}

const hasReferences = (model: Model): boolean => referencesOf(model).length > 0 || idsElsewhere(model).length > 0;

/**
 * Whether what the Model shows may depend on the Room's Models: on originals, on Bounded Contexts and their Modules, or
 * on other Components or Actors of the same name.
 */
export const dependsOnRoom = (model: Model): boolean =>
    hasReferences(model) ||
    otherSystems(model).length > 0 ||
    model.elements.some((e) => e.kind === "component" || e.kind === "actor" || e.module !== undefined);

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
/** The state of an original Component as a Model that refers to it shows it; `fromHere` gives its IDs as they are there. */
function aggregateOfOriginal(
    { model: { number, model }, element: { id } }: { model: RoomModel; element: Element },
    fromHere: (fields: Field[]) => Field[],
): OriginalAggregate {
    const { component: _, fields, ...details } = aggregateDetails(model, id) ?? { component: id };
    return {
        ...details,
        ...(fields && { fields: withNumber(number, fromHere(shownFields(model, { fields })!)) }),
        entities: dddElementsOf(model, id)
            .filter((d) => d.kind === "entity")
            .map(({ id, name }) => ({ id, name })),
    };
}

/**
 * Whether this ID is that of a field, DDD Element, operation, Business Rule or step that belongs to the state of an
 * original Component. It may have the number of its Model in front.
 */
export function isOfOriginal(
    id: string,
    { model: { number, model }, element }: { model: RoomModel; element: Element },
) {
    const its = id.startsWith(idFrom(number, "")) ? idThere(id) : id;
    const owners = [element.id, ...dddElementsOf(model, element.id).map((d) => d.id)];
    const operations = dictatedOperations(model).filter((o) => owners.includes(o.of));
    const places = [...owners, ...operations.map((o) => o.id)];
    const { rules = [], steps = [] } = model.ddd ?? {};
    return (
        places.includes(its) ||
        [...rules, ...steps].some((x) => x.id === its && places.includes(x.of)) ||
        fieldOwners(model).some((o) => places.includes(o.id) && allFields(o.fields!).some((f) => f.id === its))
    );
}

/** The fields of the aggregate of an original Component. */
const stateFields = ({ model: { model }, element }: { model: RoomModel; element: Element }): Field[] | undefined => {
    const { fields } = aggregateDetails(model, element.id) ?? {};
    return fields && shownFields(model, { fields });
};

/**
 * The places in other Models that the Model shows something of: those its references lead through, and what the IDs
 * among its own fields and those of its originals refer to.
 */
function placesShown(model: Model, models: RoomModel[]): Reference[] {
    const ofElements = referencesOf(model).flatMap(({ reference, kind }) => {
        const { way, original } = follow(reference, kind, models);
        const fields = original && (kind === "component" ? stateFields(original) : fieldsOfOriginal(original));
        const ids = allFields(fields ?? []).flatMap(({ refersTo }): Reference[] =>
            refersTo ? [{ model: refersTo.model ?? original!.model.number, element: refersTo.element }] : [],
        );
        return [...way, ...ids];
    });
    const ofIds = idsElsewhere(model).flatMap(({ refersTo }): Reference[] => {
        const { model: number = refersTo.model, element } = idAtOriginal(refersTo, null, models);
        return [refersTo, ...(element === refersTo.element ? [] : [{ model: number, element }])];
    });
    return [...ofElements, ...ofIds];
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
    /** The Components of the same Bounded Context that have their original there; left out if there are none. */
    components?: OtherComponent[];
    /** The Actors whose fields hold in the whole Room; left out if there are none, or if the Model hangs on no Wall. */
    actors?: OtherActor[];
    /** What an ID can refer to there. An aggregate has the ID of its Component, as in a change. */
    identifiables: { id: string; kind: Identifiable["kind"]; name: string; component?: string }[];
}

/** An Actor of another Model with what the application knows about them. The fields have the IDs that they have here. */
export interface OtherActor {
    name: string;
    fields: Field[];
}

/** An original Component of another Model, with what a Command here can use of its aggregate. */
export type OtherComponent = Omit<OriginalAggregate, "entities"> & { id: string; name: string };

function actorsThere(from: number, there: RoomModel): Pick<OtherModel, "actors"> {
    if (there.takenOff) return {};
    const actors = there.model.elements.flatMap((e): OtherActor[] => {
        if (e.kind !== "actor" || !e.fields) return [];
        const fields = withoutHeld(shownFields(there.model, e)!);
        return [{ name: e.label, fields: withNumber(there.number, seenFrom(fields, there.number, from)) }];
    });
    return actors.length > 0 ? { actors } : {};
}

/** Its fields have the IDs that a Model which refers to it uses. */
function componentsThere(from: number, there: RoomModel): Pick<OtherModel, "components"> {
    const components = there.model.elements
        .filter((e) => e.kind === "component" && !e.reference)
        .map((element) => {
            const fromHere = (fields: Field[]) => seenFrom(fields, there.number, from);
            const { entities: _, ...details } = aggregateOfOriginal({ model: there, element }, fromHere);
            return { id: element.id, name: element.label, ...details };
        });
    return components.length > 0 ? { components } : {};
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
                .elements.filter((e) => REFERRING_KINDS.includes(e.kind) && e.kind !== "component")
                .filter((e) => !e.original?.removed && e.original?.model !== number)
                .map((e) => ({
                    id: e.id,
                    kind: e.kind,
                    name: e.label,
                    ...((e.private || e.original?.private) && { private: true as const }),
                    ...(e.original?.boundedContext && { boundedContext: e.original.boundedContext.name }),
                })),
            ...(inSameContext(number, m.number, models) && componentsThere(number, m)),
            ...actorsThere(number, m),
            // An ID refers to the original of a Component.
            identifiables: identifiables(withoutReferring(m.model)).map(({ id, kind, name, component }) => ({
                id: withoutAggregate(id),
                kind,
                name,
                ...(kind === "entity" && { component: component.name }),
            })),
        }))
        .filter((m) => m.title !== null || m.elements.length + m.identifiables.length > 0 || m.components || m.actors);
}

const withoutReferring = (model: Model): Model => ({
    ...model,
    elements: model.elements.filter((e) => e.kind !== "component" || !e.reference),
});

/** A Model as other Models name it: its Title, or its number while it has none. */
export const modelName = (number: number, title: string | null): string => title ?? `Model ${number}`;

/** Where an original is, in words: its Model, behind the name of its Bounded Context if that is another one. */
export const placeOfOriginal = ({ model, title, boundedContext }: Original): string =>
    `${boundedContext ? `${boundedContext.name}: ` : ""}${modelName(model, title)}`;

/** The Model that an ID refers to, in words. */
export const placeOfId = ({ model, title }: IdReference): string =>
    model === undefined ? "this Model" : modelName(model, title ?? null);
