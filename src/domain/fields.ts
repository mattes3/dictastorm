// What a field is, its rules, and how fields are counted. An Element owns its fields and shares none
// (ADR 0013). `applyChanges` in `model.ts` calls this module and stays the only way in.

import { Err, Ok, type Result } from "ts-results-es";
import { sameWord } from "./words";

export const FIELD_TYPES = [
    "text",
    "whole_number",
    "decimal_number",
    "yes_no",
    "date",
    "time_of_day",
    "date_and_time",
    "amount_of_money",
    "choice",
    "id",
    "group",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** The types in words, for everything that shows them. A group has none: it has fields instead. */
export const TYPE_NAMES: Record<Exclude<FieldType, "group">, string> = {
    text: "text",
    whole_number: "whole number",
    decimal_number: "decimal number",
    yes_no: "yes/no",
    date: "date",
    time_of_day: "time of day",
    date_and_time: "date and time",
    amount_of_money: "amount of money",
    choice: "choice",
    id: "ID",
};

export interface Field {
    /** Unique in the Model, so that a change can name the field alone. */
    id: string;
    name: string;
    /** null: undecided. */
    type: FieldType | null;
    /** Choice only. */
    allowedValues?: string[];
    /** ID only: what it identifies, in words, e.g. "Pizza". */
    identifies?: string;
    /** Left out for a single value. */
    list?: true;
    /** Left out for a required field. */
    optional?: true;
    /** Group only: the fields inside it, at least one; left out while nobody has described them. */
    fields?: Field[];
    /**
     * The Entity or Value Object that the field holds, as the DDD Layer says; its type is null then, and `fields`
     * may be those of what it holds. Never stored: `withHeld` and `shownFields` in `ddd.ts` set it.
     */
    held?: Held;
    /** ID only: the aggregate or Entity it refers to, as the DDD Layer says. Never stored here: `withHeld` sets it. */
    refersTo?: IdReference;
}

/**
 * What an ID refers to: an aggregate or an Entity, in the same Model or in another one of the Room (ADR 0015). Only
 * `model` and `element` are stored.
 */
export interface IdReference {
    /** The number of its Model in the Room; left out for the Model that has the field. */
    model?: number;
    /** The ID of the aggregate or Entity there. */
    element: string;
    /** What it is now; left out when it is gone, or nobody has looked it up. */
    target?: Identifiable;
    /** The Title of its Model, for a Model that is named. */
    title?: string | null;
    /** It is no longer in its Model. */
    removed?: true;
}

/** The ID of the Model with this number, in a Blueprint and in front of the IDs of what is in it. */
export const modelId = (model: number): string => `m${model}`;

/**
 * The ID that something in another Model of the Room has here: the number of that Model stands in front, as in the
 * Blueprint, so that it never clashes with an ID of this Model.
 */
export const idFrom = (model: number, id: string): string => `${modelId(model)}/${id}`;
const FROM_OTHER_MODEL = /^m(\d+)\//;
export const isFromOtherModel = (id: string): boolean => FROM_OTHER_MODEL.test(id);
/** The number of the other Model that the ID is from; undefined for an ID of this Model. */
export const modelFrom = (id: string): number | undefined => {
    const [, number] = FROM_OTHER_MODEL.exec(id) ?? [];
    return number === undefined ? undefined : Number(number);
};
/** The ID as it is in the Model that has the thing. */
export const idThere = (id: string): string => id.replace(FROM_OTHER_MODEL, "");

/** Something that has an ID to refer to: the aggregate of a Component, or an Entity inside one. */
export interface Identifiable {
    id: string;
    kind: "aggregate" | "entity";
    name: string;
    component: { id: string; name: string };
}

/**
 * The part of a reference that Statements in the Model of the field can change. Whether something in another Model
 * was removed is no part of it.
 */
export const ownPart = ({ model, element, removed }: IdReference) =>
    model === undefined ? { element, removed } : { model, element };

export interface Held {
    id: string;
    name: string;
    /** It is shown with its fields here, but nobody has described them. */
    noFields?: true;
}

/** A field as a change describes it. An empty list or text, and null, mean that nothing was said. */
export interface FieldDescription {
    name: string;
    type?: FieldType | null;
    allowedValues?: string[] | null;
    identifies?: string | null;
    list?: boolean;
    optional?: boolean;
}

export type InvalidField = { kind: "invalidField"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidField" as const, reason });

/**
 * The fields with one more at the end, or at the end of the group `parent`. The caller makes sure
 * that the ID is new in the Model. A new field goes into a group that is already there and never
 * moves, so no group can contain itself.
 */
export function addField(
    fields: Field[],
    id: string,
    description: FieldDescription,
    parent: string | null = null,
): Result<Field[], InvalidField> {
    if (parent === null) return described(fields, id, description).map((field) => [...fields, field]);
    const group = allFields(fields).find((f) => f.id === parent);
    if (!group) return invalid(`there is no field with ID "${parent}" to add a field to`);
    if (group.type !== "group") {
        return invalid(`the field "${group.name}" is no group, so it has no fields inside; change its type first`);
    }
    return addField(group.fields ?? [], id, description).map(
        (inside) => replaceField(fields, parent, { ...group, fields: inside })!,
    );
}

/**
 * The fields with this one described anew, wherever it is: nothing of its old description stays,
 * only its place and, if it still is a group, the fields inside.
 */
export function changeField(fields: Field[], id: string, description: FieldDescription): Result<Field[], InvalidField> {
    const old = allFields(fields).find((f) => f.id === id);
    if (!old) return invalid(`there is no field with ID "${id}"`);
    return described(siblingsOf(fields, id), id, description).map((field) => {
        const inside = field.type === "group" && old.fields ? { fields: old.fields } : {};
        return replaceField(fields, id, { ...field, ...inside })!;
    });
}

/**
 * The fields without this one, wherever it is, and without the fields inside it. Without its last
 * field, a group or an Element is no longer described: undefined, never an empty list.
 */
export const removeField = (fields: Field[], id: string): Field[] | undefined => replaceField(fields, id, null);

/**
 * The fields `to`, followed by copies of the fields `from` with everything inside them. A field of
 * `to` stays as it is, and one of the same name isn't copied. `newId` gives the ID of each copy.
 */
export function copyFields(from: Field[], to: Field[], newId: (id: string) => string): Field[] {
    const copy = (field: Field): Field => ({
        ...field,
        id: newId(field.id),
        ...(field.allowedValues && { allowedValues: [...field.allowedValues] }),
        ...(field.fields && { fields: field.fields.map(copy) }),
    });
    return [...to, ...from.filter((f) => !to.some((own) => sameWord(own.name, f.name))).map(copy)];
}

/** Every field, at any depth: each group, then the fields inside it. */
export const allFields = (fields: Field[]): Field[] => fields.flatMap((f) => [f, ...allFields(f.fields ?? [])]);

/** The fields beside which this one stands, itself included. */
function siblingsOf(fields: Field[], id: string): Field[] {
    if (fields.some((f) => f.id === id)) return fields;
    const group = allFields(fields).find((f) => f.fields?.some((inside) => inside.id === id));
    return group?.fields ?? [];
}

/** The fields with another one in the place of this one, at any depth, or with none there; undefined if none is left. */
function replaceField(fields: Field[], id: string, by: Field | null): Field[] | undefined {
    const left = fields.flatMap((field): Field[] => {
        if (field.id === id) return by ? [by] : [];
        if (!field.fields) return [field];
        const { fields: inside, ...group } = field;
        const kept = replaceField(inside, id, by);
        return [kept ? { ...group, fields: kept } : group];
    });
    return left.length > 0 ? left : undefined;
}

/** The field that the description gives, if it keeps to the rules beside the other `fields`, which may hold its old self. */
function described(fields: Field[], id: string, description: FieldDescription): Result<Field, InvalidField> {
    const name = trimmed(description.name);
    const type = description.type ?? null;
    const allowedValues = (description.allowedValues ?? []).map(trimmed).filter((v) => v !== "");
    const identifies = trimmed(description.identifies);

    if (!name) return invalid("a field needs a non-empty name");
    const same = fields.find((f) => f.id !== id && sameWord(f.name, name));
    if (same) {
        return invalid(`there already is a field "${same.name}" (ID "${same.id}"); change that field instead`);
    }
    if (type !== null && !FIELD_TYPES.includes(type)) {
        return invalid(`unknown type "${type}"; allowed: ${FIELD_TYPES.join(", ")}`);
    }
    if (type === "choice" && allowedValues.length === 0) {
        return invalid(
            `the choice "${name}" needs its allowed values; while nobody has said them, set its type to null`,
        );
    }
    if (type !== "choice" && allowedValues.length > 0) {
        return invalid(`only a choice has allowed values, and "${name}" is none`);
    }
    const twice = allowedValues.find((v, i) => allowedValues.findIndex((other) => sameWord(other, v)) < i);
    if (twice !== undefined) return invalid(`the choice "${name}" has the allowed value "${twice}" twice`);
    if (type === "id" && !identifies) {
        return invalid(`the ID "${name}" needs what it identifies; while nobody has said it, set its type to null`);
    }
    if (type !== "id" && identifies) {
        return invalid(`only an ID identifies something, and "${name}" is none`);
    }
    return Ok({
        id,
        name,
        type,
        ...(type === "choice" && { allowedValues }),
        ...(type === "id" && { identifies }),
        ...(description.list && { list: true as const }),
        ...(description.optional && { optional: true as const }),
    });
}

/** Whether nobody has said yet what is in the group. */
export const isEmptyGroup = (field: Field): boolean => field.type === "group" && !field.fields;

/** Whether nobody has said yet what is in the group, or in the Entity or Value Object, that the field shows. */
export const lacksFields = (field: Field): boolean => isEmptyGroup(field) || !!field.held?.noFields;

/** Whether the field's own structure is unknown; a group with fields is decided, whatever they are. */
export const isUndecided = (field: Field): boolean => (field.type === null && !field.held) || lacksFields(field);

/** The field's type in words, with what is still undecided about it, as its Gap says. */
export function typeInWords(field: Field, gap: { reason: string } | undefined): string {
    const { type, list, held } = field;
    // Its type is known, only not where it comes from, whether anything is stored that has it, or which other one is right.
    if (gap && ["origin unknown", "in no Domain Event", "two different types"].includes(gap.reason))
        return `${typeInWords(field, undefined)}, ${gap.reason}`;
    if (held) return `${list ? "list of " : ""}${held.name}${gap ? `, ${gap.reason}` : ""}`;
    if (type === null) return list ? "list, undecided" : "undecided";
    if (type === "group") return `${list ? "list of groups" : "group"}${gap ? `, ${gap.reason}` : ""}`;
    const detail =
        type === "choice" ? `: ${field.allowedValues?.join(", ")}` : type === "id" ? ` of ${field.identifies}` : "";
    return `${list ? "list of " : ""}${TYPE_NAMES[type]}${detail}`;
}

/** How many fields there are, and how many of them are undecided. A group or a Value Object doesn't count, only the fields inside it. */
export function countFields(fields: Field[]): { all: number; undecided: number } {
    const counted = allFields(fields).filter((f) => !f.fields);
    return { all: counted.length, undecided: counted.filter(isUndecided).length };
}

/** Whether both are described the same. No list ("no fields described") differs from an empty one ("carries no data"). */
export function sameFields(a: Field[] | undefined, b: Field[] | undefined): boolean {
    if (!a || !b) return !a && !b;
    return a.length === b.length && a.every((field, i) => sameField(field, b[i]!));
}

function sameField(a: Field, b: Field): boolean {
    return (
        a.id === b.id &&
        a.name === b.name &&
        a.type === b.type &&
        a.identifies === b.identifies &&
        a.held?.id === b.held?.id &&
        JSON.stringify(a.refersTo && ownPart(a.refersTo)) === JSON.stringify(b.refersTo && ownPart(b.refersTo)) &&
        !!a.list === !!b.list &&
        !!a.optional === !!b.optional &&
        sameFields(a.fields, b.fields) &&
        JSON.stringify(a.allowedValues) === JSON.stringify(b.allowedValues)
    );
}

const trimmed = (text: unknown): string => (typeof text === "string" ? text.trim() : "");

/** Every field at any depth, each after the fields it is in. One Value Object may be in two fields, so an ID may be there twice. */
export const allWays = (fields: Field[], inside: Field[] = []): Field[][] =>
    fields.flatMap((f) => [[...inside, f], ...allWays(f.fields ?? [], [...inside, f])]);

/** The way to the field that these steps lead to, from the outermost one on; undefined if there is none. */
export function wayAlong<T>(fields: Field[], steps: T[], isIt: (f: Field, step: T) => boolean): Field[] | undefined {
    const [step, ...others] = steps;
    const field = step === undefined ? undefined : fields.find((f) => isIt(f, step));
    if (!field || others.length === 0) return field && [field];
    const way = wayAlong(field.fields ?? [], others, isIt);
    return way && [field, ...way];
}

/** The field with this ID, after the groups it is in. */
export function wayTo(fields: Field[], id: string): Field[] | undefined {
    for (const field of fields) {
        if (field.id === id) return [field];
        const way = wayTo(field.fields ?? [], id);
        if (way) return [field, ...way];
    }
    return undefined;
}
