// The dictated DDD Elements and their rules (ADR 0012): what Modelers say about the inside of a
// Component, Policy or Read Model and the Event Storming Layer can't know. `applyChanges` in `model.ts`
// calls this module and stays the only way in. The computed parts of the DDD Layer are in `insides.ts`.
//
// The functions are pure. Those that change something return the new `DddLayer`. What may contain what is
// checked once, by `dddProblems`, after a whole change list: a Statement may move things one by one.

import { Err, Ok, type Result } from "ts-results-es";
import type { ActorOriginList } from "./actors";
import { type RuleLists, ruleProblems, withoutPlaces, withRulesMoved } from "./business-rules";
import { DDD_KIND_NAMES, DDD_KINDS, type DddKind, holdsData, isService } from "./ddd-kinds";
import type { EventOriginList } from "./event-origins";
import type { ImpliedFieldList } from "./event-sourcing";
import {
    allFields,
    copyFields,
    type Field,
    type FieldDescription,
    type Identifiable,
    type IdReference,
    idFrom,
    isEmptyGroup,
    isFromOtherModel,
} from "./fields";
import type { Element, ElementKind, Model } from "./model";
import {
    dictatedOperations,
    findersOf,
    findOperation,
    type InvalidOperation,
    type OperationLists,
    operationProblems,
    operationsOf,
    withOperation,
    withOperationsMoved,
    withoutOperations,
} from "./operations";
import type { OriginLists } from "./origins";
import { sameWord } from "./words";

/** What a change says as the type of a field that holds an Entity or a Value Object. */
export const DDD_ELEMENT = "ddd_element";

export interface DddElement {
    /** Unique among all Elements of the Model, on every Layer. */
    id: string;
    kind: DddKind;
    name: string;
    /** The ID of the Component, Policy or Read Model it belongs to. */
    belongsTo: string;
    /** Entity and Value Object only. Left out while no fields are described; never empty. */
    fields?: Field[];
    /** Factory only: the ID of the Entity or Value Object it creates, or of its Component, for the aggregate. */
    creates?: string;
    /** Factory only: what it is called with. Empty when it takes nothing; left out while nobody has described it. */
    inputs?: Field[];
}

/** What Modelers said about the computed aggregate of a Component. */
export interface AggregateDetails {
    component: string;
    /** Left out while no fields are described; never empty. */
    fields?: Field[];
    /** The Component keeps no data, so it has neither an aggregate nor a repository. */
    keepsNoData?: true;
    /** There is never more than one such aggregate, e.g. the Menu, so nobody has to name its ID. */
    onlyOne?: true;
    /** How its repository keeps it; left out while nobody has said it, which means state-based (ADR 0026). */
    storageStyle?: StorageStyle;
}

/**
 * What this Model knows of the aggregate of a Component whose original is in another Model. Its fields are as they are
 * shown, and their IDs, and those of what they hold, have the number of that Model in front (`idFrom`).
 */
export interface OriginalAggregate extends Omit<AggregateDetails, "component"> {
    /** The Entities of the Component, with their IDs there. */
    entities: { id: string; name: string }[];
}

export const STORAGE_STYLES = ["state_based", "event_sourced"] as const;
export type StorageStyle = (typeof STORAGE_STYLES)[number];

/**
 * What Modelers said about how an Actor finds a Read Model: there is only one, or by its inputs, such as an ID. Never
 * both; without such an entry, nobody has said it.
 */
export interface Lookup {
    readModel: string;
    onlyOne?: true;
    /** Never empty. */
    inputs?: Field[];
}

/**
 * What the DDD Layer says about one field. It stands here also for a field of a Command, Domain Event or Read
 * Model, because the Event Storming Layer never refers to the Layer below it (ADR 0013). A field that
 * holds something has no type of its own.
 */
export interface FieldDetails {
    field: string;
    /** The ID of the Entity or Value Object it holds. */
    holds?: string;
    /** ID only: the aggregate or Entity it refers to. `resolveReferences` adds what is known about one in another Model. */
    refersTo?: IdReference;
}

/** What a Model stores of the DDD Layer. Every list is left out while it is empty, so more can be added later. */
export interface DddLayer
    extends RuleLists,
        OperationLists,
        OriginLists,
        EventOriginList,
        ActorOriginList,
        ImpliedFieldList {
    elements?: DddElement[];
    aggregates?: AggregateDetails[];
    lookups?: Lookup[];
    fields?: FieldDetails[];
}

export type InvalidDddElement = { kind: "invalidDddElement"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidDddElement" as const, reason });

// ---------- Reading ----------

export const dddElements = (model: Model): DddElement[] => model.ddd?.elements ?? [];

/** The DDD Elements that belong to this Component, Policy or Read Model. */
export const dddElementsOf = (model: Model, owner: string): DddElement[] =>
    dddElements(model).filter((d) => d.belongsTo === owner);

/** What is said about the aggregate of the Component: that of its original, if that is in another Model. */
export function aggregateDetails(model: Model, component: string): AggregateDetails | undefined {
    const original = model.elements.find((e) => e.id === component)?.original;
    if (original) return original.aggregate && { component, ...original.aggregate };
    return model.ddd?.aggregates?.find((a) => a.component === component);
}

/** By what an ID is recognised as that of an aggregate or Entity. `model` is left out for one of this Model. */
export interface Identity {
    id: string;
    name: string;
    model?: number;
}

/** The aggregate of the Component, or that of its original, because an ID always refers to the original. */
export function aggregateIdentity({ id, label: name, reference, original }: Element): Identity {
    const there = original ?? reference;
    return there ? { id: aggregateId(there.element), name, model: there.model } : { id: aggregateId(id), name };
}

/** The Entities of the Component, or those of its original. `heldAs` is the ID that a field names which holds one. */
export const entitiesOf = (model: Model, { id: component, original }: Element): (Identity & { heldAs: string })[] =>
    original
        ? (original.aggregate?.entities ?? []).map(({ id, name }) => ({
              id,
              name,
              model: original.model,
              heldAs: idFrom(original.model, id),
          }))
        : dddElementsOf(model, component)
              .filter((d) => d.kind === "entity")
              .map(({ id, name }) => ({ id, name, heldAs: id }));

/** The Entity that the field holds, also one of an original in another Model. */
export const entityHeld = (model: Model, { held }: Field): Identity | undefined =>
    held &&
    model.elements
        .filter((e) => e.kind === "component")
        .flatMap((e) => entitiesOf(model, e))
        .find((entity) => entity.heldAs === held.id);

/** Whether the repository of the Component stores Domain Events instead of the state of its aggregate. */
export const isEventSourced = (model: Model, component: string): boolean =>
    aggregateDetails(model, component)?.storageStyle === "event_sourced";

export const lookupOf = (model: Model, readModel: string): Lookup | undefined =>
    model.ddd?.lookups?.find((l) => l.readModel === readModel);

/** How a Read Model is found, as it is shown: its inputs like all shown fields. */
export type ShownLookup = Pick<Lookup, "onlyOne" | "inputs">;

/** How the Read Model is found, that of its original if that is in another Model. Undefined while nobody has said it. */
export function shownLookup(model: Model, readModel: Element): ShownLookup | undefined {
    if (readModel.original) return readModel.original.lookup;
    const { onlyOne, inputs } = lookupOf(model, readModel.id) ?? {};
    if (onlyOne) return { onlyOne };
    return inputs && { inputs: shownFields(model, { fields: inputs }) };
}

/**
 * What an Actor has to give for the Element: the fields of a Command that they issue, or the inputs of the Lookup of a
 * Read Model that they see. Undefined while nobody has described them; empty if the Actor has to give nothing.
 */
export const neededFrom = (model: Model, e: Element): Field[] | undefined =>
    e.kind === "read_model" ? shownLookup(model, e)?.inputs : shownFields(model, e);

/** The values that the Command returns and nobody stores, as the Model has them; undefined if there are none. */
export const unstoredBy = (model: Model, command: string): Field[] | undefined =>
    model.ddd?.returnsUnstored?.find((r) => r.command === command)?.fields;

/** Whether a Link leads from the one Element to the other. */
export const isLinked = (model: Model, from: string, to: string): boolean =>
    model.links.some((l) => l.from === from && l.to === to);

/** The Component or System that produces the Domain Event: the one that handles the Command it results from. */
export function producerOf(model: Model, { resultsFrom }: Element): Element | undefined {
    const command = model.elements.find((e) => e.id === resultsFrom);
    return command && model.elements.find((e) => e.id === command.handledBy);
}

/** The Domain Events that result from the Commands of the Component, private ones too. */
export const eventsOf = (model: Model, component: string): Element[] =>
    model.elements.filter((e) => e.kind === "domain_event" && producerOf(model, e)?.id === component);

/**
 * The Component that the Read Model belongs to: the one that produces the Domain Event linked to it first. So a Read
 * Model of several Components belongs to one of them only, and stays there when another Domain Event is linked to it later.
 */
export function componentShowing(model: Model, readModel: Element): Element | undefined {
    return model.links
        .filter((l) => l.to === readModel.id)
        .map((l) => model.elements.find((e) => e.id === l.from))
        .map((event) => event && producerOf(model, event))
        .find((producer) => producer?.kind === "component");
}

/** The ID of the computed aggregate of a Component. It stays when the Component is renamed. */
export const aggregateId = (component: string): string => `${component}/aggregate`;

/** The ID under which a Gap names the lookup of a Read Model. */
export const lookupId = (readModel: string): string => `${readModel}${LOOKUP}`;
export const LOOKUP = "/lookup";

/** The ID of the operation that is computed from a Command. */
export const commandOperationId = (command: string): string => `${command}${OPERATION}`;
export const OPERATION = "/operation";

/** The ID of the Component whose aggregate has this ID; any other ID stays as it is. */
export const withoutAggregate = (id: string): string => id.replace(/\/aggregate$/, "");

/** Everything in the Model that an ID can refer to: the aggregates, then the Entities. */
export function identifiables(model: Model): Identifiable[] {
    const components = model.elements.filter((e) => e.kind === "component");
    return [
        ...components
            .filter((c) => !aggregateDetails(model, c.id)?.keepsNoData)
            .map(({ id, label: name }) => ({
                id: aggregateId(id),
                kind: "aggregate" as const,
                name,
                component: { id, name },
            })),
        ...components.flatMap(({ id, label }) =>
            dddElementsOf(model, id)
                .filter((d) => d.kind === "entity")
                .map((d) => ({ id: d.id, kind: "entity" as const, name: d.name, component: { id, name: label } })),
        ),
    ];
}

/** What an ID can refer to by this ID, which is that of the Component for an aggregate, as in a change, or its own. */
export const identifiableIn = (its: Model | undefined, id: string): Identifiable | undefined =>
    its && identifiables(its).find((i) => i.id === id || i.id === aggregateId(id));

/** What the reference leads to in its Model, or that it is gone from there. */
export function lookedUp({ model: number, element }: IdReference, its: Model | undefined): IdReference {
    const target = its && identifiables(its).find((i) => i.id === element);
    return {
        ...(number !== undefined && { model: number, title: its?.title ?? null }),
        element,
        ...(target ? { target } : { removed: true as const }),
    };
}

/** Which fields of something are meant: its data, or what an operation or a factory takes or returns. */
export const FIELD_PARTS = ["fields", "inputs", "result"] as const;
export type FieldPart = (typeof FIELD_PARTS)[number];

/**
 * Something that has fields: an Element that carries data, an Actor, the aggregate of a Component, a DDD Element, or a
 * dictated operation, once for its inputs and once for its result. The lookup of a Read Model has inputs too, and a Command
 * a result: the values that it returns and nobody stores.
 */
export interface FieldOwner {
    /** For an aggregate, the ID of its Component. */
    id: string;
    name: string;
    fields?: Field[];
    is: "element" | "aggregate" | DddKind | "operation" | "lookup" | "returned";
    part: FieldPart;
}

/** Everything in the Model whose fields are described, on both Layers. */
export const fieldOwners = (model: Model): FieldOwner[] =>
    [
        ...model.elements.map(
            (e): FieldOwner => ({ id: e.id, name: e.label, fields: e.fields, is: "element", part: "fields" }),
        ),
        ...(model.ddd?.aggregates ?? []).map(
            ({ component: id, fields }): FieldOwner => ({
                id,
                name: labelOf(model, id),
                fields,
                is: "aggregate",
                part: "fields",
            }),
        ),
        // Those of an original come with the Component.
        ...model.elements.flatMap(({ id, label: name, original }): FieldOwner[] =>
            original?.aggregate
                ? [{ id, name, fields: original.aggregate.fields, is: "aggregate", part: "fields" }]
                : [],
        ),
        ...(model.ddd?.lookups ?? []).map(({ readModel }) => lookupFieldOwner(model, readModel)),
        ...(model.ddd?.returnsUnstored ?? []).map(({ command }) => returnedFieldOwner(model, command)),
        ...[...dddElements(model), ...dictatedOperations(model)].flatMap(({ id }) => dddFieldOwners(model, id)),
    ].filter((owner) => owner.fields);

/** The lookup of a Read Model, whose inputs are fields. It has the ID of the Read Model. */
export const lookupFieldOwner = (model: Model, id: string): FieldOwner => ({
    id,
    name: labelOf(model, id),
    fields: lookupOf(model, id)?.inputs,
    is: "lookup",
    part: "inputs",
});

/** The values that a Command returns and nobody stores. They have the ID of the Command. */
export const returnedFieldOwner = (model: Model, id: string): FieldOwner => ({
    id,
    name: labelOf(model, id),
    fields: unstoredBy(model, id),
    is: "returned",
    part: "result",
});

/** The DDD Element or dictated operation with this ID, for each part of it that can have fields; a service has none. */
export function dddFieldOwners(model: Model, id: string): FieldOwner[] {
    const d = dddElements(model).find((x) => x.id === id);
    if (d && holdsData(d.kind)) return [{ id, name: d.name, fields: d.fields, is: d.kind, part: "fields" }];
    if (d) return d.kind === "factory" ? [{ id, name: d.name, fields: d.inputs, is: d.kind, part: "inputs" }] : [];
    const operation = dictatedOperations(model).find((o) => o.id === id);
    if (!operation) return [];
    const { name, inputs, result, finder } = operation;
    return [
        { id, name, fields: inputs, is: "operation", part: "inputs" },
        ...(finder
            ? []
            : [{ id, name, fields: result && [result], is: "operation" as const, part: "result" as const }]),
    ];
}

/** Whether something on the DDD Layer that Modelers dictated has this ID: a DDD Element or an operation. */
export const isDictated = (model: Model, id: string): boolean =>
    [...dddElements(model), ...dictatedOperations(model)].some((x) => x.id === id);

const labelOf = (model: Model, id: string): string => model.elements.find((e) => e.id === id)?.label ?? id;

/**
 * The fields with both Layers taken together: a field that holds a DDD Element says so in `held`, and an ID that
 * refers to an aggregate or Entity in `refersTo`.
 */
export const withHeld = (model: Model, fields: Field[]): Field[] => opened(model, fields, () => false);

/**
 * The fields of an Element as they are shown and counted: both Layers taken together, and the fields of each
 * Entity or Value Object inside the field that holds it, like those of a group. One that is `drawn` nearby anyway
 * is only named.
 */
export function shownFields(
    model: Model,
    { fields, original }: { fields?: Field[]; original?: Element["original"] },
    drawn: (id: string) => boolean = () => false,
): Field[] | undefined {
    // Those of an original in another Model came this way with it.
    return original ? fields : fields && opened(model, fields, (id) => !drawn(id));
}

function opened(model: Model, fields: Field[], open: (id: string) => boolean): Field[] {
    return fields.map((field): Field => {
        const target = heldBy(model, field.id);
        const refersTo = model.ddd?.fields?.find((f) => f.field === field.id)?.refersTo;
        if (refersTo) return { ...field, refersTo: refersTo.model ? refersTo : lookedUp(refersTo, model) };
        if (!target) return field.fields ? { ...field, fields: opened(model, field.fields, open) } : field;
        const held = { id: target.id, name: target.name };
        if (!open(target.id)) return { ...field, held };
        if (!target.fields) return { ...field, held: { ...held, noFields: true } };
        return { ...field, held, fields: opened(model, target.fields, open) };
    });
}

/** The Entity or Value Object that the field with this ID holds. */
function heldBy(model: Model, field: string): DddElement | undefined {
    const holds = model.ddd?.fields?.find((f) => f.field === field)?.holds;
    return holds === undefined ? undefined : dddElements(model).find((d) => d.id === holds);
}

/** The fields as another Model can have them for its own: what a field holds becomes a group. */
export const withoutHeld = (fields: Field[]): Field[] =>
    fields.map(({ held, ...field }) => ({
        ...field,
        ...(held && { type: "group" as const }),
        ...(field.fields && { fields: withoutHeld(field.fields) }),
    }));

// ---------- Changing DDD Elements ----------

export function addDddElement(
    model: Model,
    { id, belongsTo, ...description }: { id: string; belongsTo: string } & DddDescription,
): Result<DddLayer, InvalidDddElement> {
    return checkNewId(model, id)
        .andThen(() => described(description))
        .map((own) => ({ ...model.ddd, elements: [...dddElements(model), { id, ...own, belongsTo }] }));
}

/** Whether a new DDD Element or operation can have this ID. */
export function checkNewId(model: Model, id: string): Result<void, InvalidDddElement> {
    if (typeof id !== "string" || id.trim() === "") return invalid("a DDD Element or operation needs an ID");
    if (id.includes("/")) return invalid(`the ID "${id}" of a DDD Element can't have a slash; computed parts have one`);
    if (model.elements.some((e) => e.id === id) || isDictated(model, id)) {
        return invalid(`an Element or operation with ID "${id}" already exists`);
    }
    return Ok.EMPTY;
}

/** Gives the DDD Element this name and kind, and lets a factory create this; everything else stays. */
export const changeDddElement = (
    model: Model,
    { id, ...description }: { id: string } & DddDescription,
): Result<DddLayer, InvalidDddElement> =>
    find(model, id).andThen((old) =>
        described(description).andThen((own) => {
            if (sortOf(old.kind) !== sortOf(own.kind)) {
                return invalid(
                    `the ${inWords(old)} can't become a ${DDD_KIND_NAMES[own.kind]}: remove it and add a new one`,
                );
            }
            return Ok(replaced(model, id, (d) => ({ ...d, ...own })));
        }),
    );

/** A DDD Element can change its kind only within its sort, because the others have other parts. */
const sortOf = (kind: DddKind) => (holdsData(kind) ? "data" : isService(kind) ? "service" : kind);

/**
 * Moves a DDD Element to another Component, Policy or Read Model. With the ID of a Component, it moves what was
 * said about its aggregate to the aggregate of another.
 */
export function moveDddElement(
    model: Model,
    { id, belongsTo }: { id: string; belongsTo: string },
): Result<DddLayer, InvalidDddElement> {
    if (kindOf(model, id) !== "component") {
        return find(model, id).map(({ belongsTo: old }) =>
            // What creates the aggregate of one Component creates that of the other from then on.
            replaced(model, id, (d) => ({ ...d, belongsTo, ...(d.creates === old && { creates: belongsTo }) })),
        );
    }
    if (kindOf(model, belongsTo) !== "component") {
        return invalid(`the details of an aggregate can only move to another Component, and "${belongsTo}" is none`);
    }
    const hasOthers = [...(model.ddd?.rules ?? []), ...dictatedOperations(model)].some((x) => x.of === id);
    const from = aggregateDetails(model, id) ?? (hasOthers ? { component: id } : undefined);
    if (!from || id === belongsTo) return invalid(`there are no details of the aggregate in "${id}" to move`);
    const to = aggregateDetails(model, belongsTo);
    const same = from.fields?.find((f) => to?.fields?.some((own) => sameWord(own.name, f.name)));
    if (same) {
        return invalid(
            `the aggregate of "${belongsTo}" already has a field "${same.name}"; rename or remove one first`,
        );
    }
    if (from.storageStyle && to?.storageStyle && from.storageStyle !== to.storageStyle) {
        return invalid(
            `"${id}" and "${belongsTo}" have different Storage Styles; give both the same one with set_storage_style ` +
                "first, or, if the Statement doesn't say which, leave the aggregate where it is and add a Hot Spot that asks",
        );
    }
    const storageStyle = from.storageStyle ?? to?.storageStyle;
    const fields = [...(to?.fields ?? []), ...(from.fields ?? [])];
    const moved = withAggregate(
        { ...model, ddd: withAggregate(model, { component: id }) },
        {
            component: belongsTo,
            ...(fields.length > 0 && { fields }),
            ...((from.keepsNoData || to?.keepsNoData) && { keepsNoData: true as const }),
            ...((from.onlyOne || to?.onlyOne) && { onlyOne: true as const }),
            ...(storageStyle && { storageStyle }),
        },
    );
    const { origins, fields: details } = moved;
    return Ok({
        ...withOperationsMoved(withRulesMoved(moved, id, belongsTo), id, belongsTo),
        // The IDs of the one aggregate are those of the other from then on.
        ...(details && {
            fields: details.map((f) =>
                f.refersTo && f.refersTo.model === undefined && withoutAggregate(f.refersTo.element) === id
                    ? { ...f, refersTo: { element: aggregateId(belongsTo) } }
                    : f,
            ),
        }),
        // What came from the one aggregate comes from the other from then on.
        ...(origins && { origins: origins.map((o) => (o.from === id ? { ...o, from: belongsTo } : o)) }),
    });
}

/** The layer without this DDD Element. The fields that held it are undecided from then on. */
export const removeDddElement = (model: Model, id: string): Result<DddLayer, InvalidDddElement> =>
    find(model, id).map(() => without(model, new Set([id])));

/** The layer without this dictated operation or finder, and without what is dictated on it. */
export const removeOperation = (model: Model, id: string): Result<DddLayer, InvalidOperation> =>
    findOperation(model, id).map(() => without(model, new Set([id])));

/**
 * The layer without everything that belongs to this Element, or is dictated on it or names it. What a Policy does
 * on a Domain Event is dictated on the Policy, so it stays.
 */
export const removeDddElementsOf = (model: Model, owner: string): DddLayer => {
    const left = without(model, new Set([owner, ...dddElementsOf(model, owner).map((d) => d.id)]));
    return {
        ...left,
        aggregates: left.aggregates?.filter((a) => a.component !== owner),
        lookups: left.lookups?.filter((l) => l.readModel !== owner),
        eventOrigins: left.eventOrigins?.filter((o) => o.domainEvent !== owner),
        impliedFields: left.impliedFields?.filter((i) => i.domainEvent !== owner),
        returnsUnstored: left.returnsUnstored?.filter((r) => r.command !== owner),
    };
};

export function setKeepsData(model: Model, component: string, keepsData: boolean): Result<DddLayer, InvalidDddElement> {
    if (kindOf(model, component) !== "component") {
        return invalid(`only a Component keeps data or not, and "${component}" is none`);
    }
    const { keepsNoData: _, ...details } = aggregateDetails(model, component) ?? { component };
    return Ok(withAggregate(model, { ...details, ...(!keepsData && { keepsNoData: true as const }) }));
}

/**
 * Says whether there is never more than one aggregate of this Component, or only one of this Read Model. For a Read Model, that
 * takes the place of the inputs it was found by.
 */
export function setOnlyOne(model: Model, component: string, onlyOne: boolean): Result<DddLayer, InvalidDddElement> {
    if (kindOf(model, component) === "read_model") {
        if (onlyOne) return Ok(withLookup(model, { readModel: component, onlyOne }));
        const { inputs } = lookupOf(model, component) ?? {};
        return Ok(withLookup(model, { readModel: component, ...(inputs && { inputs }) }));
    }
    if (kindOf(model, component) !== "component") {
        return invalid(
            `there can be only one of a Read Model or of the aggregate of a Component, and "${component}" is neither`,
        );
    }
    const { onlyOne: _, ...details } = aggregateDetails(model, component) ?? { component };
    return Ok(withAggregate(model, { ...details, ...(onlyOne && { onlyOne: true as const }) }));
}

/** Says how the repository of the Component keeps its aggregate; with null, nobody has said it. */
export function setStorageStyle(
    model: Model,
    component: string,
    storageStyle: StorageStyle | null,
): Result<DddLayer, InvalidDddElement> {
    if (kindOf(model, component) !== "component") {
        return invalid(`only a Component has a Storage Style, and "${component}" is none`);
    }
    if (storageStyle !== null && !STORAGE_STYLES.includes(storageStyle)) {
        return invalid(`unknown Storage Style "${storageStyle}"; allowed: ${STORAGE_STYLES.join(", ")}`);
    }
    const { storageStyle: _, ...details } = aggregateDetails(model, component) ?? { component };
    return Ok(withAggregate(model, { ...details, ...(storageStyle && { storageStyle }) }));
}

const find = (model: Model, id: string): Result<DddElement, InvalidDddElement> => {
    const element = dddElements(model).find((d) => d.id === id);
    return element ? Ok(element) : invalid(`there is no DDD Element with ID "${id}"`);
};

/** A DDD Element as a change describes it. */
export interface DddDescription {
    kind: DddKind;
    name: string;
    /** Factory only: the ID of what it creates; that of its Component means the aggregate. */
    creates?: string | null;
}

function described({
    kind,
    name,
    creates,
}: DddDescription): Result<Pick<DddElement, "kind" | "name" | "creates">, InvalidDddElement> {
    if (!DDD_KINDS.includes(kind)) {
        return invalid(`unknown kind "${kind}" of DDD Element; allowed: ${DDD_KINDS.join(", ")}`);
    }
    const trimmed = typeof name === "string" ? name.trim() : "";
    if (!trimmed) return invalid("a DDD Element needs a non-empty name");
    if (creates && kind !== "factory") return invalid(`only a factory creates something, and "${trimmed}" is none`);
    if (!creates && kind === "factory") {
        return invalid(
            `the factory "${trimmed}" needs the ID of what it creates, in creates: an Entity, a Value Object, or the ` +
                "Component for its aggregate. If nobody has said it, leave the factory out and add a Hot Spot that asks",
        );
    }
    return Ok({ kind, name: trimmed, ...(creates && { creates }) });
}

const replaced = (model: Model, id: string, by: (d: DddElement) => DddElement): DddLayer => ({
    ...model.ddd,
    elements: dddElements(model).map((d) => (d.id === id ? by(d) : d)),
});

/** The layer without these Elements and operations, what belongs to them and what is dictated on them. */
function without(model: Model, gone: ReadonlySet<string>): DddLayer {
    const isGone = (id: string) => gone.has(id);
    const operations = dictatedOperations(model).filter((o) => isGone(o.id) || isGone(o.of));
    const places = new Set([...gone, ...operations.map((o) => o.id)]);
    const left = {
        ...withoutOperations(model.ddd ?? {}, isGone),
        elements: dddElements(model).filter((d) => !isGone(d.id)),
        fields: model.ddd?.fields?.filter((f) => !f.holds || !isGone(f.holds)),
    };
    return withoutPlaces(left, ({ of }) => places.has(of));
}

/** The layer with these details in the place of all others about the aggregate of the same Component. */
const withAggregate = (model: Model, details: AggregateDetails): DddLayer => {
    const others = (model.ddd?.aggregates ?? []).filter((a) => a.component !== details.component);
    return { ...model.ddd, aggregates: [...others, details] };
};

/** The layer with this lookup in the place of the one the Read Model had. */
const withLookup = (model: Model, lookup: Lookup): DddLayer => ({
    ...model.ddd,
    lookups: [...(model.ddd?.lookups ?? []).filter((l) => l.readModel !== lookup.readModel), lookup],
});

const kindOf = (model: Model, id: string): ElementKind | undefined => model.elements.find((e) => e.id === id)?.kind;

// ---------- Changing fields ----------

/** A field as a change describes it, on either Layer. With the type `ddd_element`, `holds` says what it holds. */
export type AnyFieldDescription = Omit<FieldDescription, "type"> & {
    type?: FieldDescription["type"] | typeof DDD_ELEMENT;
    holds?: string | null;
    /** For an ID: the ID of the Entity it refers to, or of the Component for its aggregate. */
    refersTo?: string | null;
    /** The number of the Model that is in; 0 or left out for this Model. */
    refersToModel?: number | null;
};

/** The description without what only the DDD Layer knows, and what that is: what the field holds or refers to. */
export function splitDescription({
    type,
    holds,
    refersTo,
    refersToModel,
    ...rest
}: AnyFieldDescription): Result<{ description: FieldDescription } & Omit<FieldDetails, "field">, InvalidDddElement> {
    if (refersTo && type !== "id") {
        return invalid(`only a field of type id refers to an aggregate or Entity, and "${rest.name}" is none`);
    }
    if (refersToModel && !refersTo) {
        return invalid(`"${rest.name}" names Model ${refersToModel}, but no aggregate or Entity there, in refersTo`);
    }
    if (type !== DDD_ELEMENT) {
        if (holds) return invalid(`only a field of type ${DDD_ELEMENT} holds something, and "${rest.name}" is none`);
        const reference = refersTo && { ...(refersToModel && { model: refersToModel }), element: refersTo };
        return Ok({ description: { ...rest, type }, ...(reference && { refersTo: reference }) });
    }
    if (holds) return Ok({ description: { ...rest, type: null }, holds });
    return invalid(`"${rest.name}" needs the ID of the Entity or Value Object it holds, in holds`);
}

/**
 * Refuses a change that would replace the description of a field on one Layer by one on the other. Which one
 * applies is for a Modeler to say (ADR 0013), and then the field is removed and added again.
 */
export function checkSameLayer(
    model: Model,
    owner: FieldOwner,
    field: Field,
    next: { type?: FieldDescription["type"]; holds?: string },
): Result<void, InvalidDddElement> {
    if (owner.is !== "element") return Ok.EMPTY;
    const held = heldBy(model, field.id);
    const isDescribed = field.type !== null && !isEmptyGroup(field);
    const nowElsewhere = held ? !next.holds && !!next.type : isDescribed && !!next.holds;
    if (!nowElsewhere) return Ok.EMPTY;
    const now = held ? `holds "${held.name}"` : "is already described without an Entity or Value Object";
    return invalid(
        `the field "${field.name}" of "${owner.name}" ${now}. Leave it as it is and add a Hot Spot, attached to ` +
            `"${owner.id}", that asks which description applies. Only if the Statement itself says which one, ` +
            "remove the field with remove_field and add it again with add_field",
    );
}

/** The layer with these details in the place of all others about the same field. */
export const withFieldDetails = (model: Model, { field, holds, refersTo }: FieldDetails): DddLayer => ({
    ...model.ddd,
    fields: [
        ...(model.ddd?.fields ?? []).filter((f) => f.field !== field),
        ...(holds || refersTo ? [{ field, ...(holds && { holds }), ...(refersTo && { refersTo }) }] : []),
    ],
});

/** The layer with these fields in the aggregate of a Component, in the lookup of a Read Model, among what a Command returns, in a DDD Element or in a dictated operation. */
export function withFieldsOf(model: Model, { id, is, part }: FieldOwner, fields: Field[] | undefined): DddLayer {
    const described = fields?.length ? { fields } : {};
    // No inputs differ from inputs that nobody has described.
    const inputs = fields && { inputs: fields };
    if (is === "aggregate") {
        const { fields: _, ...details } = aggregateDetails(model, id) ?? { component: id };
        return withAggregate(model, { ...details, ...described });
    }
    // What a Read Model is found by takes the place of "there is only one".
    if (is === "lookup") return withLookup(model, { readModel: id, ...(fields?.length && inputs) });
    if (is === "returned") {
        const others = (model.ddd?.returnsUnstored ?? []).filter((r) => r.command !== id);
        return { ...model.ddd, returnsUnstored: fields?.length ? [...others, { command: id, fields }] : others };
    }
    if (is !== "operation") {
        return replaced(model, id, ({ fields: _, inputs: __, ...d }) => ({
            ...d,
            ...(part === "inputs" ? inputs : described),
        }));
    }
    const operation = dictatedOperations(model).find((o) => o.id === id)!;
    if (part === "result") {
        const { result: _, ...others } = operation;
        return withOperation(model, { ...others, ...(fields?.[0] && { result: fields[0] }) });
    }
    const { inputs: _, ...others } = operation;
    return withOperation(model, { ...others, ...inputs });
}

/**
 * The fields `to`, followed by copies of the fields `from`, which say in `held` and `refersTo` what they hold and
 * refer to; and the same about the copies, as the layer stores it.
 */
export function copyHeldFields(
    from: Field[],
    to: Field[],
    newId: (id: string) => string,
): { fields: Field[]; details: FieldDetails[] } {
    const copied = copyFields(from, to, newId);
    const details = allFields(copied).flatMap(({ id: field, held, refersTo }): FieldDetails[] => {
        if (held) return [{ field, holds: held.id }];
        if (!refersTo) return [];
        const { model, element } = refersTo;
        return [{ field, refersTo: { ...(model !== undefined && { model }), element } }];
    });
    const plain = (fields: Field[]): Field[] =>
        fields.map(({ held: _, refersTo: __, ...f }) => ({ ...f, ...(f.fields && { fields: plain(f.fields) }) }));
    return { fields: plain(copied), details };
}

/** The layer without details of what is gone and without empty lists; undefined when nothing is left. */
export function tidied(model: Model): DddLayer | undefined {
    const ids = new Set(fieldOwners(model).flatMap((o) => allFields(o.fields ?? []).map((f) => f.id)));
    const { aggregates, lookups, fields, origins, returns, impliedFields, actorOrigins } = model.ddd ?? {};
    // A Policy may issue a Command with its original in another Model, which has the field. `settleOrigins` drops the rest.
    const isAtPolicy = (o: { of: string }) => model.elements.some((e) => e.id === o.of && e.kind === "policy");
    // The same goes for the aggregate of a Component with its original there. An Undo may bring a field back.
    const refersToComponent = model.elements.some((e) => e.kind === "component" && e.reference);
    const isThere = (field: string) => ids.has(field) || (refersToComponent && isFromOtherModel(field));
    const left: DddLayer = {
        ...model.ddd,
        aggregates: aggregates?.filter((a) => a.fields || a.keepsNoData || a.onlyOne || a.storageStyle),
        lookups: lookups?.filter((l) => l.onlyOne || l.inputs),
        fields: fields?.filter((f) => ids.has(f.field)),
        origins: origins?.filter((o) => isThere(o.field) || isAtPolicy(o)),
        returns: returns?.filter((r) => isThere(r.field) && model.elements.some((e) => e.id === r.command)),
        impliedFields: impliedFields?.filter((i) => isThere(i.field)),
        // The Command or Read Model may get its reference only after this. `settleActorOrigins` looks at the fields.
        actorOrigins: actorOrigins?.filter((o) =>
            [o.actor, o.of].every((id) => model.elements.some((e) => e.id === id)),
        ),
    };
    const lists = Object.entries(left).filter(([, list]) => list?.length > 0);
    return lists.length > 0 ? Object.fromEntries(lists) : undefined;
}

/** For each DDD Element that `after` no longer has: the fields that held it and are undecided now. */
export function undecidedAgain(before: Model, after: Model): { element: string; fields: FieldPlace[] }[] {
    const kept = new Set(dddElements(after).map((d) => d.id));
    const undecided = fieldOwners(after).flatMap((owner) =>
        allFields(withHeld(after, owner.fields!))
            .filter((f) => f.type === null && !f.held)
            .map((f) => ({ id: f.id, name: f.name, of: owner.name })),
    );
    return dddElements(before)
        .filter((d) => !kept.has(d.id))
        .map((d) => {
            const holders = new Set(before.ddd?.fields?.filter((f) => f.holds === d.id).map((f) => f.field));
            const fields = undecided.filter((f) => holders.has(f.id)).map(({ name, of }) => ({ name, of }));
            return { element: d.name, fields };
        })
        .filter(({ fields }) => fields.length > 0);
}

/** A field by its name and the name of what has it. */
export interface FieldPlace {
    name: string;
    of: string;
}

// ---------- What may contain what ----------

/** Each way in which the layer breaks a rule, in words that say how to correct it. */
export const dddProblems = (model: Model): string[] => [
    ...dddElements(model).flatMap((d, i) => placeProblem(model, d, i) ?? []),
    ...(model.ddd?.aggregates ?? []).flatMap((a) => keepsNoDataProblem(model, a) ?? finderProblem(model, a) ?? []),
    ...fieldOwners(model).flatMap((owner) =>
        allFields(owner.fields!).flatMap((field) => holdingProblem(model, owner, field) ?? []),
    ),
    ...circleProblems(model),
    ...dddElements(model).flatMap((d) => createsProblem(model, d) ?? []),
    ...operationProblems(model),
    ...ruleProblems(model),
];

const inWords = (d: DddElement) => `${DDD_KIND_NAMES[d.kind]} "${d.name}" (ID "${d.id}")`;

/** What is wrong with what a factory creates. */
function createsProblem(model: Model, d: DddElement): string | undefined {
    if (d.creates === undefined || (d.creates === d.belongsTo && kindOf(model, d.creates) === "component")) {
        return undefined;
    }
    const created = dddElements(model).find((x) => x.id === d.creates);
    if (created && holdsData(created.kind) && created.belongsTo === d.belongsTo) return undefined;
    return (
        `the ${inWords(d)} creates "${d.creates}", which is no Entity, Value Object or aggregate of "${d.belongsTo}". ` +
        "Let it create something there with change_ddd_element, or remove or move it together with what it creates"
    );
}

/** What is wrong with where the DDD Element is. */
function placeProblem(model: Model, d: DddElement, index: number): string | undefined {
    const owner = model.elements.find((e) => e.id === d.belongsTo);
    if (owner?.kind !== "component" && owner?.kind !== "policy" && owner?.kind !== "read_model") {
        return (
            `the ${inWords(d)} must belong to a Component, Policy or Read Model, and "${d.belongsTo}" is none. If it is ` +
            "inside another DDD Element, give it the Component of that one and let a field there hold it. If nobody " +
            "has said where it belongs, leave it out and add a Hot Spot that asks"
        );
    }
    if (owner.reference) {
        return (
            `the ${inWords(d)} can't belong to "${owner.id}", whose original is in Model ${owner.reference.model}: ` +
            "its data is described only there. Leave it out"
        );
    }
    if (owner.kind === "read_model" && !holdsData(d.kind)) {
        return `the Read Model "${owner.id}" only shows data, so the ${inWords(d)} can't belong to it; let it belong to a Component`;
    }
    if (d.kind === "entity" && owner.kind === "policy") {
        return (
            `the Policy "${owner.id}" keeps no data, so the ${inWords(d)} can't belong to it. Make it a Value Object, ` +
            "or, if the rule needs a memory, leave it out and add a Hot Spot that proposes a Component"
        );
    }
    if (d.kind === "entity" && owner.kind === "read_model") {
        return (
            `the Read Model "${owner.id}" only shows data, so the ${inWords(d)} can't belong to it. Make it a Value ` +
            "Object, or let it belong to a Component"
        );
    }
    const same = dddElements(model)
        .slice(0, index)
        .find((other) => other.belongsTo === d.belongsTo && sameWord(other.name, d.name));
    if (same) return `"${owner.id}" already has the ${inWords(same)}; use that one instead of adding another`;
    return undefined;
}

function keepsNoDataProblem(
    model: Model,
    { component, fields, keepsNoData, onlyOne, storageStyle }: AggregateDetails,
): string | undefined {
    if (!keepsNoData) return undefined;
    const details = [
        ...(fields ?? []).map((f) => `the field "${f.name}"`),
        ...(onlyOne ? ["the note that there is only one (set_only_one)"] : []),
        ...(storageStyle ? ["the Storage Style (set_storage_style)"] : []),
        ...dddElementsOf(model, component)
            .filter((d) => d.kind === "entity")
            .map((d) => `the ${inWords(d)}`),
        ...(model.ddd?.rules ?? []).filter((r) => r.of === component).map((r) => `the Invariant "${r.text}"`),
        ...operationsOf(model, component).map((o) => `the operation "${o.name}"`),
        ...findersOf(model, component).map((o) => `the finder "${o.name}"`),
        ...dddElements(model)
            .filter((d) => d.creates === component)
            .map((d) => `the ${inWords(d)}`),
    ];
    if (details.length === 0) return undefined;
    return (
        `the Component "${component}" can't keep no data and have an aggregate with ${details.join(", ")}. Leave what ` +
        "was said first as it is, and add a Hot Spot attached to the Component that asks which is right. Only if the " +
        "Statement itself says so, use set_keeps_data with keepsData: true, or remove these details"
    );
}

/** An event store finds an aggregate only by its ID. */
function finderProblem(model: Model, { component }: AggregateDetails): string | undefined {
    const finders = findersOf(model, component).map((o) => `the finder "${o.name}"`);
    if (!isEventSourced(model, component) || finders.length === 0) return undefined;
    return (
        `the Component "${component}" can't be event-sourced and have ${finders.join(", ")}: a Read Model takes the ` +
        "place of a finder there. Leave what was said first as it is, and add a Hot Spot attached to the Component that " +
        "asks which is right. Only if the Statement itself says so, use set_storage_style, or remove the finder with " +
        "remove_operation"
    );
}

/** What is wrong with what a field holds. */
function holdingProblem(model: Model, owner: FieldOwner, field: Field): string | undefined {
    const holds = model.ddd?.fields?.find((f) => f.field === field.id)?.holds;
    if (holds === undefined) return undefined;
    const where = `the field "${field.name}" of "${owner.name}"`;
    const byId = "hold only its ID, in a field of type id";
    const held = dddElements(model).find((d) => d.id === holds);
    if (!held) {
        return kindOf(model, holds) === "component"
            ? `${where} can't hold "${holds}": another aggregate is referred to only by its ID, so ${byId}`
            : `${where} can't hold "${holds}": there is no Entity or Value Object with this ID`;
    }
    if (!holdsData(held.kind)) return `${where} can't hold the ${inWords(held)}, only an Entity or a Value Object`;
    const isOfComponent = kindOf(model, held.belongsTo) === "component";
    if (owner.is === "element" || owner.is === "lookup" || owner.is === "returned") {
        if (held.kind === "entity") {
            return `${where} can't hold the ${inWords(held)}, which never leaves its aggregate; ${byId}, or use a Value Object`;
        }
        if (isOfComponent || held.belongsTo === owner.id) return undefined;
        return (
            `${where} can't hold the ${inWords(held)}, which only "${held.belongsTo}" can use. Use a Value Object of a ` +
            "Component, or a group"
        );
    }
    if (owner.is === "value_object" && held.kind === "entity") {
        return (
            `${where} can't hold the ${inWords(held)}, because a Value Object contains only Value Objects; ${byId}, ` +
            `or make "${owner.name}" an Entity`
        );
    }
    const of = dictatedOperations(model).find((o) => o.id === owner.id)?.of ?? owner.id;
    const ofElement = dddElements(model).find((d) => d.id === of);
    if (owner.is === "operation" && ofElement?.kind === "application_service" && held.kind === "entity") {
        return (
            `${where} can't hold the ${inWords(held)}, because an Application Service is called from outside and an ` +
            `Entity never leaves its Component; ${byId}, or use a Value Object`
        );
    }
    const home = ofElement ? ofElement.belongsTo : of;
    if (held.belongsTo === home) return undefined;
    // A Read Model may use the Value Objects of every Component, and so may those that belong to it.
    if (home && kindOf(model, home) === "read_model" && isOfComponent && held.kind === "value_object") return undefined;
    return held.kind === "entity"
        ? `${where} can't hold the ${inWords(held)}, which never leaves "${held.belongsTo}"; ${byId}`
        : `${where} can't hold the ${inWords(held)}, which belongs to "${held.belongsTo}". Add a Value Object of its own ` +
              `to "${home}" and hold that one, or move both to the same place`;
}

/** Every Entity or Value Object that would contain itself, perhaps through others. */
function circleProblems(model: Model): string[] {
    const inside = new Map(
        dddElements(model).map((d) => {
            const fields = new Set(allFields(d.fields ?? []).map((f) => f.id));
            return [d.id, (model.ddd?.fields ?? []).flatMap((f) => (f.holds && fields.has(f.field) ? [f.holds] : []))];
        }),
    );
    const reached = (from: string, seen = new Set<string>()): Set<string> => {
        for (const next of inside.get(from) ?? []) {
            if (!seen.has(next)) reached(next, seen.add(next));
        }
        return seen;
    };
    return dddElements(model)
        .filter((d) => reached(d.id).has(d.id))
        .map(
            (d) =>
                `the ${inWords(d)} would contain itself. Let one of its fields hold an ID instead of the Entity or ` +
                "Value Object, or leave that field undecided and add a Hot Spot that asks",
        );
}
