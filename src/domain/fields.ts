// What a field is, its rules, and how fields are counted. An Element owns its fields and shares none
// (ADR 0013). `applyChanges` in `model.ts` calls this module and stays the only way in.

import { Err, Ok, type Result } from "ts-results-es";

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
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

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
    /** Left out for a required field. */
    optional?: true;
}

/** A field as a change describes it. An empty list or text, and null, mean that nothing was said. */
export interface FieldDescription {
    name: string;
    type?: FieldType | null;
    allowedValues?: string[] | null;
    identifies?: string | null;
    optional?: boolean;
}

export type InvalidField = { kind: "invalidField"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidField" as const, reason });

/** The fields with one more at the end. The caller makes sure that the ID is new in the Model. */
export function addField(fields: Field[], id: string, description: FieldDescription): Result<Field[], InvalidField> {
    return described(fields, id, description).map((field) => [...fields, field]);
}

/** The fields with this one described anew: nothing of its old description stays, only its place. */
export function changeField(fields: Field[], id: string, description: FieldDescription): Result<Field[], InvalidField> {
    return described(fields, id, description).map((field) => fields.map((f) => (f.id === id ? field : f)));
}

/** The field that the description gives, if it keeps to the rules beside the other `fields`. */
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
        ...(description.optional && { optional: true as const }),
    });
}

export const isUndecided = (field: Field): boolean => field.type === null;

/** How many fields there are, and how many of them are undecided. */
export function countFields(fields: Field[]): { all: number; undecided: number } {
    return { all: fields.length, undecided: fields.filter(isUndecided).length };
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
        !!a.optional === !!b.optional &&
        JSON.stringify(a.allowedValues) === JSON.stringify(b.allowedValues)
    );
}

const sameWord = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const trimmed = (text: unknown): string => (typeof text === "string" ? text.trim() : "");
