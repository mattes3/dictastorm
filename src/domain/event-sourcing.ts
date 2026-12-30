// What an event-sourced Component needs so that its aggregate can be built again (ADR 0026): its repository stores only
// Domain Events, so every field has to be in one of them or follow from one. Modelers dictate what follows, as implied
// fields; what is missing is computed here, and `gaps.ts` makes it a Gap. The Storage Style itself is a detail of the
// aggregate, in `ddd.ts`. `applyChanges` in `model.ts` calls this module and stays the only way in.

import { Err, Ok, type Result } from "ts-results-es";
import {
    aggregateDetails,
    aggregateId,
    type DddLayer,
    eventsOf,
    fieldOwners,
    isEventSourced,
    producerOf,
    shownFields,
    withFieldDetails,
    withHeld,
} from "./ddd";
import { allFields, type Field, lacksFields } from "./fields";
import type { Element, Model } from "./model";
import { hasInside, hasNoType, isIdOf, isUndescribed, matching } from "./origins";
import { sameWord } from "./words";

/** A field of an aggregate that follows from a Domain Event, although that doesn't carry it as such. */
export interface ImpliedField {
    domainEvent: string;
    /** The ID of a field of the aggregate, at any depth; it may be one of an Entity or Value Object inside. */
    field: string;
    /** The plain sentence that says what the field becomes. Dictastorm never interprets it. */
    text: string;
}

/** What the `DddLayer` stores of them: at most one per Domain Event and field. */
export interface ImpliedFieldList {
    impliedFields?: ImpliedField[];
}

export type InvalidImpliedField = { kind: "invalidImpliedField"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidImpliedField" as const, reason });

// ---------- Reading ----------

const find = (model: Model, id: string): Element | undefined => model.elements.find((e) => e.id === id);

/** The fields of the aggregate, with those of what it holds inside. */
const aggregateFields = (model: Model, component: string): Field[] =>
    shownFields(model, { fields: aggregateDetails(model, component)?.fields }) ?? [];

/** An implied field with what its IDs stand for. */
export interface KnownImpliedField {
    event: Element;
    field: Field;
    /** The ID of what has the field: the aggregate, or an Entity or Value Object inside it. */
    of: string;
    /** The name of that Entity or Value Object; left out for the aggregate. */
    holder?: string;
    /** The names of the groups there that the field is in, from the outside. */
    groups: string[];
    text: string;
}

/** What Modelers said that replaying the Domain Events of an event-sourced Component does; of any other, nothing. */
export function impliedFieldsOf(model: Model, component: string): KnownImpliedField[] {
    if (!isEventSourced(model, component)) return [];
    const places = placesIn(aggregateFields(model, component), aggregateId(component));
    return eventsOf(model, component).flatMap((event) =>
        (model.ddd?.impliedFields ?? []).flatMap(({ domainEvent, field: id, text }) => {
            const place = domainEvent === event.id && places.find((p) => p.field.id === id);
            return place ? [{ event, ...place, text }] : [];
        }),
    );
}

/** Every field at any depth with where it is. */
const placesIn = (
    fields: Field[],
    of: string,
    groups: string[] = [],
    holder?: string,
): Omit<KnownImpliedField, "event" | "text">[] =>
    fields.flatMap((field) => [
        { field, of, groups, ...(holder !== undefined && { holder }) },
        ...(field.held
            ? placesIn(field.fields ?? [], field.held.id, [], field.held.name)
            : placesIn(field.fields ?? [], of, [...groups, field.name], holder)),
    ]);

/** Whether the Command changes an event-sourced Component without a Domain Event, so that nothing is stored. */
export const leadsToNoEvent = (model: Model, { id, kind, handledBy }: Element): boolean =>
    kind === "command" &&
    !!handledBy &&
    isEventSourced(model, handledBy) &&
    !model.elements.some((e) => e.kind === "domain_event" && e.resultsFrom === id);

/** A field that is lost, with the ID of what has it: the aggregate, or an Entity or Value Object inside it. */
export interface LostField {
    of: string;
    field: string;
}

/**
 * The fields of an event-sourced Component that no Domain Event carries, by name and type, and that nobody said to follow
 * from one. While the fields of one of its Domain Events aren't described, that is the Gap, and nothing can be compared
 * with them. The ID of the aggregate is known, because its Domain Events are stored under it.
 */
export function fieldsInNoEvent(model: Model, component: Element): LostField[] {
    // The Gap stands at the original.
    if (component.reference || !isEventSourced(model, component.id)) return [];
    const events = eventsOf(model, component.id).map((e) => shownFields(model, e));
    if (events.some((fields) => fields === undefined)) return [];
    const implied = new Set(impliedFieldsOf(model, component.id).map((i) => i.field.id));
    const aggregate = { id: aggregateId(component.id), name: component.label };
    const isKnown = (f: Field) => isUndescribed(f) || (!f.list && isIdOf(f, aggregate));

    /** `carried` has the fields to compare with, per Domain Event. */
    const check = (fields: Field[], of: string, carried: Field[][]): { lost: LostField[]; isAnyThere: boolean } => {
        const checked = fields.filter((f) => !isKnown(f)).map((f) => checkField(f, of, carried));
        return { lost: checked.flatMap((c) => c.lost), isAnyThere: checked.some((c) => c.isAnyThere) };
    };
    const checkField = (field: Field, of: string, carried: Field[][]): ReturnType<typeof check> => {
        const there = { lost: [], isAnyThere: true };
        const itself = { lost: [{ of, field: field.id }], isAnyThere: false };
        if (implied.has(field.id)) return there;
        // What is undecided in a Domain Event is the Gap, and may turn out to be this field.
        if (carried.flat().some((f) => hasNoType(f) && sameWord(f.name, field.name))) return there;
        if (!hasInside(field)) return carried.some((fields) => matching(field, fields)) ? there : itself;
        const holders = carried.map((fields) =>
            fields.filter((f) => hasInside(f) && !!f.list === !!field.list && sameWord(f.name, field.name)),
        );
        // What it has inside is still a Gap of its own.
        if (holders.flat().some(lacksFields)) return there;
        // A Domain Event has them in a field of the same name, or beside its others.
        const inside = holders.map((same, i) =>
            same.length > 0 ? same.flatMap((f) => f.fields ?? []) : (carried[i] ?? []),
        );
        const found = check(field.fields ?? [], field.held?.id ?? of, inside);
        // Only the whole field is missing then, and what it holds may be complete elsewhere.
        return found.isAnyThere || found.lost.length === 0 ? found : itself;
    };

    const { lost } = check(
        aggregateFields(model, component.id),
        aggregate.id,
        events.map((fields) => fields ?? []),
    );
    // Two fields may hold the same Entity or Value Object.
    return lost.filter((l, i) => lost.findIndex((other) => other.of === l.of && other.field === l.field) === i);
}

// ---------- Changing ----------

/** Says what a field becomes when the Domain Event is replayed; an empty `text` takes that back. */
export function setImpliedField(
    model: Model,
    { domainEvent, field, text }: ImpliedField,
): Result<DddLayer, InvalidImpliedField> {
    const before = model.ddd?.impliedFields ?? [];
    const others = before.filter((i) => i.domainEvent !== domainEvent || i.field !== field);
    const sentence = typeof text === "string" ? text.trim() : "";
    if (!sentence) {
        if (others.length < before.length) return Ok({ ...model.ddd, impliedFields: others });
        return invalid(
            `the sentence is missing that says what "${field}" becomes with "${domainEvent}". If nobody has said it, ` +
                "leave set_implied_field out and add a Hot Spot that asks",
        );
    }
    // Checked at once, because the layer drops what names something that isn't there, without a word.
    if (find(model, domainEvent)?.kind !== "domain_event") {
        return invalid(`only a Domain Event implies what a field becomes, and "${domainEvent}" is none`);
    }
    if (!fieldOwners(model).some((o) => allFields(o.fields!).some((f) => f.id === field))) {
        return invalid(`there is no field with ID "${field}"; add it to the Aggregate before set_implied_field`);
    }
    return Ok({ ...model.ddd, impliedFields: [...others, { domainEvent, field, text: sentence }] });
}

/**
 * What is wrong with the implied fields that the Statement itself dictated. One that was there before stays as long as
 * its Domain Event and its field do. While they are of different Components, as in the middle of a merge, it only has no
 * effect.
 */
export const impliedFieldProblems = (before: Model, model: Model): string[] =>
    (model.ddd?.impliedFields ?? []).flatMap((i) => {
        const isOld = before.ddd?.impliedFields?.some(
            (b) => b.domainEvent === i.domainEvent && b.field === i.field && b.text === i.text,
        );
        return (!isOld && impliedFieldProblem(model, i)) || [];
    });

function impliedFieldProblem(model: Model, { domainEvent, field }: ImpliedField): string | undefined {
    const event = find(model, domainEvent);
    const component = event && producerOf(model, event);
    if (component?.kind !== "component") {
        return (
            `the Domain Event "${domainEvent}" results from no Command that a Component of this Model handles, so no ` +
            "aggregate is built from it; leave set_implied_field out and say so in the summary"
        );
    }
    if (allFields(aggregateFields(model, component.id)).some((f) => f.id === field)) return undefined;
    return (
        `"${field}" is no field of the Aggregate of "${component.id}", which produces "${domainEvent}", nor of an Entity ` +
        "or Value Object that a field there holds. Name a field of that Aggregate, or leave set_implied_field out"
    );
}

/**
 * The layer in which the ID of an event-sourced aggregate stays its own, although its Component has another name now or
 * the aggregate moved: an ID that was known by the old name refers to the aggregate from then on.
 */
export function withOwnIdsKept(before: Model, model: Model): DddLayer | undefined {
    const wasOwnId = (f: Field) =>
        !!before.ddd?.aggregates?.some(({ component, fields }) => {
            const name = find(before, component)?.label;
            const isThere = allFields(fields ?? []).some((old) => old.id === f.id);
            return isThere && name !== undefined && isIdOf(f, { id: aggregateId(component), name });
        });
    const renamed = model.elements
        .filter((e) => isEventSourced(model, e.id))
        .flatMap(({ id: component, label: name }) => {
            const own = { id: aggregateId(component), name };
            return allFields(withHeld(model, aggregateDetails(model, component)?.fields ?? []))
                .filter((f) => !f.list && !isIdOf(f, own) && wasOwnId(f))
                .map((f) => ({ field: f.id, refersTo: { element: own.id } }));
        });
    return renamed.reduce((ddd, details) => withFieldDetails({ ...model, ddd }, details), model.ddd);
}
