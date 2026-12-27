// The dictated DDD Elements and their rules (ADR 0012): what Modelers say about the inside of a
// Component, Policy or Read Model and the Event Storming Layer can't know. `applyChanges` in `model.ts`
// calls this module and stays the only way in. The computed parts of the DDD Layer are in `modules.ts`.
//
// The functions are pure. Those that change something return the new `DddLayer`. What may contain what is
// checked once, by `dddProblems`, after a whole change list: a Statement may move things one by one.

import { Err, Ok, type Result } from "ts-results-es";
import { type RuleLists, ruleProblems, withoutPlaces, withRulesMoved } from "./business-rules";
import {
    allFields,
    copyFields,
    type Field,
    type FieldDescription,
    type Identifiable,
    type IdReference,
    isEmptyGroup,
} from "./fields";
import type { Element, ElementKind, Model } from "./model";

export const DDD_KINDS = ["entity", "value_object"] as const;
export type DddKind = (typeof DDD_KINDS)[number];

/** What a change says as the type of a field that holds an Entity or a Value Object. */
export const DDD_ELEMENT = "ddd_element";

export interface DddElement {
    /** Unique among all Elements of the Model, on every Layer. */
    id: string;
    kind: DddKind;
    name: string;
    /** The ID of the Component, Policy or Read Model it belongs to. */
    belongsTo: string;
    /** Left out while no fields are described; never empty. */
    fields?: Field[];
}

/** What Modelers said about the computed aggregate of a Component. */
export interface AggregateDetails {
    component: string;
    /** Left out while no fields are described; never empty. */
    fields?: Field[];
    /** The Component keeps no data, so its module has neither an aggregate nor a repository. */
    keepsNoData?: true;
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
export interface DddLayer extends RuleLists {
    elements?: DddElement[];
    aggregates?: AggregateDetails[];
    fields?: FieldDetails[];
}

export type InvalidDddElement = { kind: "invalidDddElement"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidDddElement" as const, reason });

// ---------- Reading ----------

export const dddElements = (model: Model): DddElement[] => model.ddd?.elements ?? [];

/** The DDD Elements that belong to this Component, Policy or Read Model. */
export const dddElementsOf = (model: Model, owner: string): DddElement[] =>
    dddElements(model).filter((d) => d.belongsTo === owner);

export const aggregateDetails = (model: Model, component: string): AggregateDetails | undefined =>
    model.ddd?.aggregates?.find((a) => a.component === component);

/** The ID of the computed aggregate of a Component. It stays when the Component is renamed. */
export const aggregateId = (component: string): string => `${component}/aggregate`;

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

/** Something that has fields: an Element that carries data, the aggregate of a Component, or a DDD Element. */
export interface FieldOwner {
    /** For an aggregate, the ID of its Component. */
    id: string;
    name: string;
    fields?: Field[];
    is: "element" | "aggregate" | DddKind;
}

/** Everything in the Model whose fields are described, on both Layers. */
export const fieldOwners = (model: Model): FieldOwner[] =>
    [
        ...model.elements.map((e): FieldOwner => ({ id: e.id, name: e.label, fields: e.fields, is: "element" })),
        ...(model.ddd?.aggregates ?? []).map(
            ({ component: id, fields }): FieldOwner => ({ id, name: labelOf(model, id), fields, is: "aggregate" }),
        ),
        ...dddElements(model).map(({ id, name, fields, kind }): FieldOwner => ({ id, name, fields, is: kind })),
    ].filter((owner) => owner.fields);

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
    { id, kind, name, belongsTo }: Omit<DddElement, "fields">,
): Result<DddLayer, InvalidDddElement> {
    if (typeof id !== "string" || id.trim() === "") return invalid("a DDD Element needs an ID");
    if (id.includes("/")) return invalid(`the ID "${id}" of a DDD Element can't have a slash; computed parts have one`);
    if (model.elements.some((e) => e.id === id) || dddElements(model).some((d) => d.id === id)) {
        return invalid(`an Element with ID "${id}" already exists`);
    }
    return named(kind, name).map((own) => ({
        ...model.ddd,
        elements: [...dddElements(model), { id, ...own, belongsTo }],
    }));
}

/** Gives the DDD Element this name and kind; its fields stay. */
export const changeDddElement = (
    model: Model,
    { id, kind, name }: { id: string; kind: DddKind; name: string },
): Result<DddLayer, InvalidDddElement> =>
    find(model, id)
        .andThen(() => named(kind, name))
        .map((own) => replaced(model, id, (d) => ({ ...d, ...own })));

/**
 * Moves a DDD Element to another Component, Policy or Read Model. With the ID of a Component, it moves what was
 * said about its aggregate to the aggregate of another.
 */
export function moveDddElement(
    model: Model,
    { id, belongsTo }: { id: string; belongsTo: string },
): Result<DddLayer, InvalidDddElement> {
    if (kindOf(model, id) !== "component") {
        return find(model, id).map(() => replaced(model, id, (d) => ({ ...d, belongsTo })));
    }
    if (kindOf(model, belongsTo) !== "component") {
        return invalid(`the details of an aggregate can only move to another Component, and "${belongsTo}" is none`);
    }
    const hasRules = model.ddd?.rules?.some((r) => r.of === id);
    const from = aggregateDetails(model, id) ?? (hasRules ? { component: id } : undefined);
    if (!from || id === belongsTo) return invalid(`there are no details of the aggregate in "${id}" to move`);
    const to = aggregateDetails(model, belongsTo);
    const same = from.fields?.find((f) => to?.fields?.some((own) => sameWord(own.name, f.name)));
    if (same) {
        return invalid(
            `the aggregate of "${belongsTo}" already has a field "${same.name}"; rename or remove one first`,
        );
    }
    const fields = [...(to?.fields ?? []), ...(from.fields ?? [])];
    const moved = withAggregate(
        { ...model, ddd: withAggregate(model, { component: id }) },
        {
            component: belongsTo,
            ...(fields.length > 0 && { fields }),
            ...((from.keepsNoData || to?.keepsNoData) && { keepsNoData: true as const }),
        },
    );
    return Ok(withRulesMoved(moved, id, belongsTo));
}

/** The layer without this DDD Element. The fields that held it are undecided from then on. */
export const removeDddElement = (model: Model, id: string): Result<DddLayer, InvalidDddElement> =>
    find(model, id).map(() => without(model, (d) => d.id === id));

/**
 * The layer without everything that belongs to this Element, or is dictated on it. What a Policy does on a Domain
 * Event is dictated on the Policy, so it stays.
 */
export const removeDddElementsOf = (model: Model, owner: string): DddLayer => {
    const left = without(model, (d) => d.belongsTo === owner);
    return withoutPlaces(
        { ...left, aggregates: left.aggregates?.filter((a) => a.component !== owner) },
        ({ of }) => of === owner,
    );
};

export function setKeepsData(model: Model, component: string, keepsData: boolean): Result<DddLayer, InvalidDddElement> {
    if (kindOf(model, component) !== "component") {
        return invalid(`only a Component keeps data or not, and "${component}" is none`);
    }
    const { keepsNoData: _, ...details } = aggregateDetails(model, component) ?? { component };
    return Ok(withAggregate(model, { ...details, ...(!keepsData && { keepsNoData: true as const }) }));
}

const find = (model: Model, id: string): Result<DddElement, InvalidDddElement> => {
    const element = dddElements(model).find((d) => d.id === id);
    return element ? Ok(element) : invalid(`there is no DDD Element with ID "${id}"`);
};

function named(kind: DddKind, name: string): Result<{ kind: DddKind; name: string }, InvalidDddElement> {
    if (!DDD_KINDS.includes(kind)) {
        return invalid(`unknown kind "${kind}" of DDD Element; allowed: ${DDD_KINDS.join(", ")}`);
    }
    const trimmed = typeof name === "string" ? name.trim() : "";
    return trimmed ? Ok({ kind, name: trimmed }) : invalid("a DDD Element needs a non-empty name");
}

const replaced = (model: Model, id: string, by: (d: DddElement) => DddElement): DddLayer => ({
    ...model.ddd,
    elements: dddElements(model).map((d) => (d.id === id ? by(d) : d)),
});

function without(model: Model, isGone: (d: DddElement) => boolean): DddLayer {
    const gone = new Set(
        dddElements(model)
            .filter(isGone)
            .map((d) => d.id),
    );
    const left = {
        ...model.ddd,
        elements: dddElements(model).filter((d) => !gone.has(d.id)),
        fields: model.ddd?.fields?.filter((f) => !f.holds || !gone.has(f.holds)),
    };
    return withoutPlaces(left, ({ of }) => gone.has(of));
}

/** The layer with these details in the place of all others about the aggregate of the same Component. */
const withAggregate = (model: Model, details: AggregateDetails): DddLayer => {
    const others = (model.ddd?.aggregates ?? []).filter((a) => a.component !== details.component);
    return { ...model.ddd, aggregates: [...others, details] };
};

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

/** The layer with these fields in the aggregate of a Component or in a DDD Element. */
export function withFieldsOf(model: Model, owner: string, fields: Field[] | undefined): DddLayer {
    const described = fields?.length ? { fields } : {};
    if (kindOf(model, owner) === "component") {
        const { fields: _, ...details } = aggregateDetails(model, owner) ?? { component: owner };
        return withAggregate(model, { ...details, ...described });
    }
    return replaced(model, owner, ({ fields: _, ...d }) => ({ ...d, ...described }));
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
    const { aggregates, fields } = model.ddd ?? {};
    const left: DddLayer = {
        ...model.ddd,
        aggregates: aggregates?.filter((a) => a.fields || a.keepsNoData),
        fields: fields?.filter((f) => ids.has(f.field)),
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
    ...(model.ddd?.aggregates ?? []).flatMap((a) => keepsNoDataProblem(model, a) ?? []),
    ...fieldOwners(model).flatMap((owner) =>
        allFields(owner.fields!).flatMap((field) => holdingProblem(model, owner, field) ?? []),
    ),
    ...circleProblems(model),
    ...ruleProblems(model),
];

const KIND_WORDS: Record<DddKind, string> = { entity: "Entity", value_object: "Value Object" };
const inWords = (d: DddElement) => `${KIND_WORDS[d.kind]} "${d.name}" (ID "${d.id}")`;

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

function keepsNoDataProblem(model: Model, { component, fields, keepsNoData }: AggregateDetails): string | undefined {
    if (!keepsNoData) return undefined;
    const details = [
        ...(fields ?? []).map((f) => `the field "${f.name}"`),
        ...dddElementsOf(model, component)
            .filter((d) => d.kind === "entity")
            .map((d) => `the ${inWords(d)}`),
        ...(model.ddd?.rules ?? []).filter((r) => r.of === component).map((r) => `the Invariant "${r.text}"`),
    ];
    if (details.length === 0) return undefined;
    return (
        `the Component "${component}" can't keep no data and have an aggregate with ${details.join(", ")}. Leave what ` +
        "was said first as it is, and add a Hot Spot attached to the Component that asks which is right. Only if the " +
        "Statement itself says so, use set_keeps_data with keepsData: true, or remove these details"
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
    const isOfComponent = kindOf(model, held.belongsTo) === "component";
    if (owner.is === "element") {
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
    const home = owner.is === "aggregate" ? owner.id : dddElements(model).find((d) => d.id === owner.id)?.belongsTo;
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

const sameWord = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
