// The Gaps of a Model: where its structure is still undecided. Everything that shows or marks a Gap
// takes it from here, so that all places agree. Gaps are computed, never stored (ADR 0012).

import { createHash } from "node:crypto";
import { askedSupplies, type KnownField, knownFields, type SuppliedField } from "./actors";
import { type BusinessRule, dictatedOn, rulesWithoutRejection } from "./business-rules";
import {
    aggregateDetails,
    aggregateId,
    commandOperationId,
    dddElements,
    dddFieldOwners,
    LOOKUP,
    lookupId,
    lookupOf,
    OPERATION,
    type ShownLookup,
    shownFields,
    shownLookup,
    withHeld,
} from "./ddd";
import { eventOriginOf, needsOrigin } from "./event-origins";
import { fieldsInNoEvent, leadsToNoEvent } from "./event-sourcing";
import { allFields, type Field, isUndecided, lacksFields } from "./fields";
import { type MissingInputs, missingInputs } from "./lookup-inputs";
import { carriesData, type Element, isDesignLevel, type Model, mayHaveFields } from "./model";
import { type DictatedOperation, dictatedOperations } from "./operations";
import { originsOf } from "./origins";
import { reactionsOf } from "./policies";
import { fieldsFromNowhere } from "./read-models";
import { isWithheld, whyWithheld } from "./references";
import { wholeOf } from "./whole-components";
import { sameWord } from "./words";

/** Why a place is a Gap. The Blueprint's schema lists and explains the same reasons. */
export const GAP_REASONS = [
    "not assigned to a Component",
    "no fields described",
    "type undecided",
    "sort of service undecided",
    "rejection not named",
    "origin unknown",
    "lookup undecided",
    "origin undecided",
    "point in time not described",
    "original removed",
    "original is private",
    "in no Domain Event",
    "leads to no Domain Event",
    "original not named",
    "original in another Bounded Context",
    "Component described twice",
    "Command described twice",
    "two different types",
    "required, but left out",
] as const;
export type GapReason = (typeof GAP_REASONS)[number];

/** What the Blueprint says is open at a place. The third mark, "mapping rule needed", stands only on the Platform Layer. */
export type Mark = { mark: "gap"; reason: GapReason } | { mark: "steps not described" };

export interface Gap {
    /**
     * The ID of the Element where the structure is undecided; it may be a DDD Element, a dictated operation, a
     * computed aggregate, the computed operation of a Command, for a field of the aggregate it creates or a value it returns, or of a Policy,
     * for a field of a Command it issues, what an Actor supplies for a Command or Read Model (`AskedSupply`), or the lookup of a Read Model (`lookupId`), also where something has to find
     * that Read Model (`MissingInputs`).
     */
    element: string;
    /** The ID of the field, when only this field of the Element is undecided; it may be inside a group. */
    field?: string;
    /** The ID of the Business Rule, when only this rule of the Element is undecided. */
    rule?: string;
    reason: GapReason;
}

/**
 * Every Gap of the Model, in the order of its Elements, then those of the Policies, of the aggregates, of the dictated DDD Elements
 * and of the dictated operations; those of fields and then of rules follow the owner's own. The Model's references
 * are resolved, or an original that was removed isn't found. A field that holds a Value Object is decided: what is undecided inside is a Gap of that one.
 * Policies have operations, and so Gaps in them, only if the application is `designLevel`. The same goes for what an
 * Actor supplies.
 */
export function gapsOf(model: Model, designLevel = isDesignLevel(model)): Gap[] {
    const aggregates = model.elements.filter(
        // The state of an original in another Model is a matter of that one.
        (e) => e.kind === "component" && !e.reference && !aggregateDetails(model, e.id)?.keepsNoData,
    );
    const inRules = (id: string, of: string) => gapsInRules(id, dictatedOn(model, { of }).rules);
    const inFields = (id: string, fields: Field[] | undefined) => gapsInFields(id, fields && withHeld(model, fields));
    const inLookup = (id: string) => {
        const { onlyOne, inputs } = lookupOf(model, id) ?? {};
        return gapsInLookup(id, onlyOne ? { onlyOne } : inputs && { inputs: withHeld(model, inputs) });
    };
    return [
        ...model.elements
            .filter((e) => mayHaveFields(e.kind))
            .flatMap((e) => [
                ...ownGaps(model, e),
                ...(e.reference ? [] : inFields(e.id, fieldsToCheck(e, e.fields))),
                ...ownGapsInTypes(model, e),
                ...gapsInOrigins(model, e),
                ...gapsInUnstored(model, e),
                ...(e.kind === "read_model" && !e.reference ? inLookup(e.id) : []),
                ...missingInputs(model, e).flatMap(gapsInMissing),
            ]),
        ...(designLevel ? model.elements : []).flatMap((e) => gapsInSupply(model, e)),
        ...model.elements.filter((e) => e.kind === "component").flatMap(gapsOfComponent),
        ...(designLevel ? model.elements : []).flatMap((policy) =>
            reactionsOf(model, policy).flatMap(({ id, unknown }) =>
                unknown.map(({ field }) => ({ element: id, field: field.id, reason: "origin unknown" as const })),
            ),
        ),
        ...(designLevel ? model.elements : [])
            .filter((e) => e.kind === "policy")
            .flatMap((policy) => missingInputs(model, policy).flatMap(gapsInMissing)),
        ...aggregates.flatMap((e) => [
            ...inFields(aggregateId(e.id), aggregateDetails(model, e.id)?.fields),
            ...gapsInReplay(model, e),
            ...inRules(aggregateId(e.id), e.id),
        ]),
        ...dddElements(model).flatMap((d) => [
            ...(d.kind === "undecided_service"
                ? [{ element: d.id, reason: "sort of service undecided" as const }]
                : []),
            ...dddFieldOwners(model, d.id).flatMap(({ fields }) => inFields(d.id, fields)),
            // Breaking a rule of a Value Object is invalid data, which needs no name.
            ...(d.kind === "entity" ? inRules(d.id, d.id) : []),
        ]),
        ...dictatedOperations(model).flatMap((o) =>
            gapsInOperation({
                ...o,
                inputs: o.inputs && withHeld(model, o.inputs),
                result: o.result && withHeld(model, [o.result])[0],
            }),
        ),
    ];
}

/** The ID of what a Gap names without what it says about it: of the Read Model, Command or Component. */
export const withoutPart = (id: string): string =>
    [LOOKUP, OPERATION].reduce((left, part) => (left.endsWith(part) ? left.slice(0, -part.length) : left), id);

/** What is undecided about how a Read Model is found, given its lookup as it is shown. */
export const gapsInLookup = (readModel: string, lookup: ShownLookup | undefined): Gap[] =>
    lookup
        ? gapsInFields(lookupId(readModel), lookup.inputs ?? [])
        : [{ element: lookupId(readModel), reason: "lookup undecided" }];

/** One for each input that is missing where something has to find a Read Model. */
export const gapsInMissing = ({ id, inputs }: MissingInputs): Gap[] =>
    inputs.map((f) => ({ element: id, field: f.id, reason: "origin unknown" }));

/** One for each field of the Command, or input of the Read Model's Lookup, of which nobody knows whether it comes from an Actor, or that one must not leave out. */
const gapsInSupply = (model: Model, of: Element): Gap[] =>
    askedSupplies(model, of).flatMap(({ id, supplied }) =>
        reasonsInSupply(supplied).map((reason) => ({ element: id, field: supplied.field.id, reason })),
    );

/** Why it is undecided what an Actor supplies. Both reasons hold only if two Models of an export contradict each other. */
export const reasonsInSupply = ({ origin, question }: SuppliedField): GapReason[] => [
    ...(origin === "unknown" ? ["origin unknown" as const] : []),
    ...(question?.why === "required" ? ["required, but left out" as const] : []),
];

/** That the original of the Element can't be used here, because it was removed or is private. */
function gapInOriginal({ id: element, original }: Element): Gap[] {
    const reason = whyWithheld(original);
    return reason ? [{ element, reason }] : [];
}

/** That the Component can't use its original, or that it is one of several originals of the same name. */
export const gapsOfComponent = (component: Element): Gap[] =>
    component.alsoDescribedIn
        ? [{ element: component.id, reason: "Component described twice" }]
        : gapInOriginal(component);

/** The Gaps of an Element that are not about its data. */
function ownGaps(model: Model, e: Element): Gap[] {
    const element = e.id;
    // The original describes everything else, so what is undecided there is a Gap of its own Model.
    if (e.reference) return gapInOriginal(e);
    if (needsOrigin(e)) {
        const { origin, when } = eventOriginOf(model, element) ?? {};
        if (!origin) return [{ element, reason: "origin undecided" }];
        return origin === "point_in_time" && !when ? [{ element, reason: "point in time not described" }] : [];
    }
    const twice: Gap[] = e.alsoDescribedIn ? [{ element, reason: "Command described twice" }] : [];
    if (leadsToNoEvent(model, e)) return [...twice, { element, reason: "leads to no Domain Event" }];
    if (twice.length > 0) return twice;
    if (sentToOtherContext(model, e)) return [{ element, reason: "original not named" }];
    const systemUnderDesign = model.elements.find((x) => x.systemUnderDesign);
    return e.kind === "command" && systemUnderDesign && e.handledBy === systemUnderDesign.id
        ? [{ element, reason: "not assigned to a Component" }]
        : [];
}

/**
 * Whether the Command is sent to the System of another Bounded Context, though nobody has said which Command it is
 * there. In a Model without Components, such as an overview, nobody has to say it.
 */
function sentToOtherContext(model: Model, { kind, handledBy }: Element): boolean {
    if (kind !== "command" || !isDesignLevel(model)) return false;
    const context = model.elements.find((x) => x.id === handledBy)?.boundedContext;
    return context !== undefined && !context.own;
}

/**
 * What is undecided about the data that something shows, given the fields it shows. Some of them may be a Gap of
 * another place, as inside a Value Object or at an original in another Model, but whoever shows them has to mark them.
 * An ID is a Gap once the aggregate or Entity it refers to was removed.
 */
export function gapsInFields(element: string, fields: Field[] | undefined): Gap[] {
    if (!fields) return [{ element, reason: "no fields described" }];
    return allFields(fields)
        .filter((f) => isUndecided(f) || f.refersTo?.removed)
        .map((f) => ({ element, field: f.id, reason: reasonOf(f) }));
}

/** Every field of an Actor for which the Room's Models say two different types, once for each type. */
export const gapsInEachType = (model: Model, actor: Element): Gap[] => inEachType(actor, knownFields(model, actor));

const inEachType = ({ id: element }: Element, known: KnownField[]): Gap[] =>
    known.filter((k) => k.disputed).map(({ field }) => ({ element, field: field.id, reason: "two different types" }));

/** The same, but each field once: where this Model says it, if it does. */
const gapsInTypes = (actor: Element, known: KnownField[]): Gap[] =>
    inEachType(
        actor,
        known.filter((k, i) => known.findIndex((other) => sameWord(other.field.name, k.field.name)) === i),
    );

/** Those of them that this Model says; none for any other Element than an Actor. */
const ownGapsInTypes = (model: Model, e: Element): Gap[] =>
    e.kind === "actor"
        ? gapsInTypes(e, knownFields(model, e)).filter((gap) => e.fields?.some((f) => f.id === gap.field))
        : [];

/** What is undecided about the fields that other Models say about the Actor, for each of these Models. */
export function gapsOfActorElsewhere(model: Model, actor: Element): { saidIn: number; gaps: Gap[] }[] {
    const known = knownFields(model, actor);
    const inTypes = gapsInTypes(actor, known);
    return known.flatMap(({ field, saidIn }) =>
        saidIn
            ? [
                  {
                      saidIn: saidIn.model,
                      gaps: [...gapsInFields(actor.id, [field]), ...inTypes.filter((gap) => gap.field === field.id)],
                  },
              ]
            : [],
    );
}

/** The fields of an Element in which something may be undecided. An Actor without any is normal, and no Gap. */
const fieldsToCheck = (e: Element, fields: Field[] | undefined): Field[] | undefined =>
    fields ?? (carriesData(e.kind) ? undefined : []);

/**
 * What is undecided about the inputs and the result of a dictated operation. A finder may need no input, because its
 * name and its Business Rules say what it finds. Nobody has to say that an operation returns nothing.
 */
export const gapsInOperation = ({
    id,
    finder,
    inputs,
    result,
}: Pick<DictatedOperation, "id" | "finder" | "inputs" | "result">): Gap[] => [
    ...gapsInFields(id, finder ? (inputs ?? []) : inputs),
    ...gapsInFields(id, result ? [result] : []),
];

function reasonOf(field: Field): GapReason {
    if (field.refersTo?.removed) return "original removed";
    return lacksFields(field) ? "no fields described" : "type undecided";
}

/**
 * The fields that come from nowhere. For a Domain Event that one of our Components produces, its own fields; for a
 * Command that creates an aggregate, the fields of that aggregate, as Gaps of the operation; for a Read Model, its
 * own fields.
 */
export function gapsInOrigins(model: Model, e: Element): Gap[] {
    const reason = "origin unknown" as const;
    if (e.kind === "command") {
        const unknown = originsOf(model, e)?.unknown ?? [];
        return unknown.map((f) => ({ element: commandOperationId(e.id), field: f.id, reason }));
    }
    return fieldsFromNowhere(model, e).map((f) => ({ element: e.id, field: f.id, reason }));
}

/** What is undecided about the values that a Command returns and nobody stores, as Gaps of its operation. */
export function gapsInUnstored(model: Model, e: Element): Gap[] {
    const values = e.kind === "command" ? originsOf(model, e)?.returnsUnstored : undefined;
    return gapsInFields(commandOperationId(e.id), values ?? []);
}

/**
 * The fields of an event-sourced Component that are lost, because they are in no Domain Event. Each is a Gap of what has
 * it: the aggregate, or an Entity or Value Object inside. A Domain Event of any Model that describes the Component counts.
 */
export function gapsInReplay(model: Model, component: Element): Gap[] {
    const whole = wholeOf(model, component);
    return fieldsInNoEvent(whole.model, whole.component).map(({ of: element, field }) => ({
        element,
        field,
        reason: "in no Domain Event",
    }));
}

/** What is undecided about the Invariants of an aggregate or an Entity. */
export const gapsInRules = (element: string, rules: BusinessRule[] | undefined): Gap[] =>
    rulesWithoutRejection(rules).map((r) => ({ element, rule: r.id, reason: "rejection not named" }));

/**
 * The Gaps to mark where an Element is shown with these fields: its own, and those of what it shows of a Value
 * Object or of its original in another Model. That the original was removed or is private is not among them, because
 * whoever shows the Element says so together with where the original is. What is unknown about the aggregate that a
 * Command creates is shown at the operation instead, and what is undecided about a lookup at the lookup.
 */
export function gapsShown(model: Model, e: Element, fields = shownFields(model, e)): Gap[] {
    if (isWithheld(e.original)) return [];
    return [
        ...(e.reference ? [] : ownGaps(model, e)),
        ...gapsInFields(e.id, fieldsToCheck(e, fields)),
        ...ownGapsInTypes(model, e),
        ...(e.kind === "actor" ? gapsOfActorElsewhere(model, e).flatMap(({ gaps }) => gaps) : []),
        ...(e.kind === "command" ? [] : gapsInOrigins(model, e)),
        ...(e.original?.fromNowhere ?? []).map((field) => ({
            element: e.id,
            field,
            reason: "origin unknown" as const,
        })),
    ];
}

/**
 * By this the page knows which Gap a red text stands for. It is made from what the Gap is about, so it stays the
 * same for as long as the Gap is there. As a hash it can stand in a `.puml`, whatever the IDs are.
 */
export const gapId = ({ element, field, rule, reason }: Gap): string =>
    `gap-${createHash("sha256")
        .update(JSON.stringify([element, field, rule, reason]))
        .digest("hex")
        .slice(0, 12)}`;

/** What is undecided about the state that a Component shows of its original in another Model. */
export function gapsInState(model: Model, { id, original }: Element): Gap[] {
    if (!original || isWithheld(original) || original.aggregate?.keepsNoData) return [];
    return gapsInFields(aggregateId(id), aggregateDetails(model, id)?.fields);
}

/**
 * All that the field panel of an Element shows as undecided: also what it returns, if nobody stores that, and what its
 * Actors supply, in a Model with Components.
 */
export const gapsInPanel = (model: Model, e: Element): Gap[] => [
    ...gapsOfElement(model, e),
    ...gapsInUnstored(model, e),
    ...(isDesignLevel(model) ? gapsInSupply(model, e) : []),
];

/** What is undecided about an Element and, for a Read Model, about how it is found and updated. */
export const gapsOfElement = (model: Model, e: Element): Gap[] => [
    ...(isWithheld(e.original) ? gapInOriginal(e) : gapsShown(model, e)),
    ...(e.kind === "read_model" && !e.original?.removed ? gapsInLookup(e.id, shownLookup(model, e)) : []),
    ...(e.kind === "read_model" ? missingInputs(model, e).flatMap(gapsInMissing) : []),
];

/** Every Gap that can be explained in this Model, as `gapsOf` lists it or as an Element shows it. */
export const gapsHere = (model: Model): Gap[] => [
    ...gapsOf(model),
    ...model.elements.flatMap((e) => (mayHaveFields(e.kind) ? gapsInPanel(model, e) : gapsInState(model, e))),
];

/** The Gap with this ID, or undefined once it is closed. */
export const findGap = (model: Model, id: string): Gap | undefined => gapsHere(model).find((gap) => gapId(gap) === id);

const EVENT_STORMING_REASONS: readonly GapReason[] = [
    "not assigned to a Component",
    "no fields described",
    "type undecided",
    "original removed",
    "original is private",
    "original not named",
    "original in another Bounded Context",
    "Component described twice",
    "Command described twice",
    "two different types",
];

/**
 * Whether a Gap that an Element shows is one of the Event Storming Layer. In a View, only these are red (#76). How a
 * Read Model is found, where data comes from, what a Command returns and what an ID refers to are questions of the DDD Layer.
 */
export const isOfEventStorming = ({ element, field, reason }: Gap): boolean =>
    EVENT_STORMING_REASONS.includes(reason) &&
    !element.endsWith(LOOKUP) &&
    !element.endsWith(OPERATION) &&
    !(reason === "original removed" && field !== undefined);
