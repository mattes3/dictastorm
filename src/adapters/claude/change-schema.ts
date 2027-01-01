// The schema that Claude's structured answer keeps to: the change schema, with the language and the
// summary around it. Claude's model limits how many fields may have a union type, and every
// nullable field is one. So every field is required and none is nullable: an explicit value says
// that there is nothing, and `fromAnswer` turns it into the `null` that `Change` expects (#69).
// `change-schema.test.ts` guards the budget.

import { ACTOR_ORIGINS } from "../../domain/actors";
import { DDD_ELEMENT, FIELD_PARTS, STORAGE_STYLES, withHeld, withoutAggregate } from "../../domain/ddd";
import { DDD_KINDS } from "../../domain/ddd-kinds";
import { EVENT_ORIGINS } from "../../domain/event-origins";
import { FIELD_TYPES, type Field } from "../../domain/fields";
import { type Change, ELEMENT_KINDS, type Model } from "../../domain/model";
import { CREATIONS } from "../../domain/origins";
import type { OtherModel } from "../../domain/references";

const str = { type: "string" };
const bool = { type: "boolean" };
/** The number of a Model in the Room. */
const modelNumber = { type: "integer" };
const oneOf = (...values: string[]) => ({ type: "string", enum: values });

/** What Claude writes for no role, for no type, and for no ID and no text. */
const NO_ROLE = "none";
const UNDECIDED = "undecided";
const NO_TEXT = "";
/** What Claude writes for a creation, or an origin at an Actor, that nobody dictated. */
const COMPUTED = "computed";

const strings = { type: "array", items: str };

const role = oneOf("trigger", "outcome", NO_ROLE);

/** What a change says about a field. */
const field = {
    name: str,
    type: oneOf(...FIELD_TYPES, DDD_ELEMENT, UNDECIDED),
    /** The Entity or Value Object it holds. */
    holds: str,
    allowedValues: strings,
    identifies: str,
    /** The Entity its ID refers to, or the Component for its aggregate. */
    refersTo: str,
    /** The Model that is in; 0 is this Model. */
    refersToModel: modelNumber,
    list: bool,
    optional: bool,
};

/** What a change says about a DDD Element. `creates`: what a factory creates. */
const dddElement = { kind: oneOf(...DDD_KINDS), name: str, creates: str };

/** What a change says about a dictated operation or finder; its inputs and its result are fields. */
const operation = { name: str, commands: strings, handsOver: strings, returnsList: bool };

/** What happens when a Business Rule is broken. */
const ruleBroken = { rejection: str, cannotBeBroken: bool };

/** One kind of change: its `op` and its fields, all required. */
const variant = (op: string, properties: Record<string, object>) => ({
    type: "object",
    properties: { op: { type: "string", const: op }, ...properties },
    required: ["op", ...Object.keys(properties)],
    additionalProperties: false,
});

/** The kinds of changes that `applyChanges` takes. */
const CHANGE_VARIANTS = [
    variant("add_element", {
        id: str,
        kind: oneOf(...ELEMENT_KINDS),
        label: str,
        role,
        attachedTo: str,
        systemUnderDesign: bool,
    }),
    variant("rename_element", { id: str, label: str }),
    variant("remove_element", { id: str }),
    variant("add_link", { from: str, to: str, command: str }),
    variant("remove_link", { from: str, to: str, command: str }),
    variant("set_role", { id: str, role }),
    // Whether a Domain Event never leaves the Component that produces it.
    variant("set_private", { id: str, private: bool }),
    variant("set_title", { title: str }),
    // The number of a Module of the Model's Bounded Context; 0 for none.
    variant("set_module", { id: str, module: { type: "integer" } }),
    // With a Command in `of`, the part "result" is a value that it returns and nobody stores.
    variant("add_field", { id: str, of: str, part: oneOf(...FIELD_PARTS), parent: str, ...field }),
    variant("change_field", { id: str, ...field }),
    variant("remove_field", { id: str }),
    variant("copy_fields", { from: str, to: str }),
    variant("set_carries_no_data", { id: str, carriesNoData: bool }),
    // The original is an Element of the Room's Model with this number.
    variant("set_reference", { id: str, model: modelNumber, original: str }),
    variant("end_reference", { id: str }),
    variant("add_ddd_element", { id: str, belongsTo: str, ...dddElement }),
    variant("change_ddd_element", { id: str, ...dddElement }),
    // The ID of a Component moves the details of its aggregate.
    variant("move_ddd_element", { id: str, belongsTo: str }),
    variant("remove_ddd_element", { id: str }),
    variant("set_keeps_data", { id: str, keepsData: bool }),
    // A Component, for its aggregate, or a Read Model.
    variant("set_only_one", { id: str, onlyOne: bool }),
    variant("set_storage_style", { id: str, storageStyle: oneOf(...STORAGE_STYLES, UNDECIDED) }),
    variant("set_creation", { command: str, creation: oneOf(...CREATIONS, COMPUTED) }),
    // Where the operation of a Command takes a field from: "Place Order takes the lines from the Shopping Cart." Or, with
    // a Read Model or a Policy in `of` and a Domain Event in `on`, where a Projection or the Policy does.
    // `field`: the ID of a field of what has it; of a Command with a reference, its name. `fromField`: the ID or name of the field there.
    variant("set_field_origin", { of: str, on: str, field: str, from: str, fromField: str }),
    // `of` and `on`: a Command, a Policy with its Domain Event, or a Read Model with the Domain Event of the Projection.
    variant("add_read", { of: str, on: str, readModel: str }),
    variant("remove_read", { of: str, on: str, readModel: str }),
    // `field`: the ID of a field of the aggregate that the operation of the Command has just generated.
    variant("set_returns", { command: str, field: str, returns: bool }),
    // `when`: the sentence that says when a point in time is reached.
    variant("set_event_origin", { domainEvent: str, when: str, origin: oneOf(...EVENT_ORIGINS, UNDECIDED) }),
    // Where a field of the Command `of` comes from when this Actor issues it, or an input of the lookup of the Read Model `of` when they see it. `field` is an ID, or the way to a field inside others, as in "recipient > customer ID". `fromField` as in set_field_origin.
    variant("set_actor_origin", {
        actor: str,
        of: str,
        field: str,
        origin: oneOf(...ACTOR_ORIGINS, COMPUTED),
        fromField: str,
    }),
    // What a field of the aggregate becomes when the Domain Event is replayed; without a text, that is taken back.
    variant("set_implied_field", { domainEvent: str, text: str, field: str }),
    // `of` is a service, an Entity, a Value Object, or a Component, for its aggregate or its repository.
    variant("add_operation", { id: str, of: str, finder: bool, ...operation }),
    variant("change_operation", { id: str, ...operation }),
    variant("remove_operation", { id: str }),
    variant("assign_command", { command: str, service: str }),
    // `of` is a DDD Element, a dictated operation, a Component (for its aggregate), a Command, or a Policy or
    // Read Model with its Domain Event in `on`.
    // A sentence is never the last field, because Claude may stop the list of changes after one.
    variant("add_rule", { id: str, of: str, on: str, text: str, ...ruleBroken }),
    variant("change_rule", { id: str, text: str, ...ruleBroken }),
    variant("remove_rule", { id: str }),
    // `before`: the step it goes before.
    variant("add_step", { id: str, of: str, on: str, text: str, before: str }),
    variant("change_step", { text: str, id: str }),
    variant("move_step", { id: str, before: str }),
    variant("remove_step", { id: str }),
    variant("add_rejection", { of: str, on: str, name: str }),
    variant("remove_rejection", { of: str, on: str, name: str }),
];

/** The schema of an answer. */
export const ANSWER_SCHEMA = {
    type: "object",
    properties: {
        language: { type: "string", description: "ISO 639-1 code of the dictation language, e.g. en or de" },
        changes: { type: "array", items: { anyOf: CHANGE_VARIANTS } },
        // After the changes, so the summary describes the change list Claude actually wrote.
        summary: {
            type: "string",
            description: "One line, in the dictation language, describing exactly the changes above",
        },
    },
    required: ["language", "changes", "summary"],
    additionalProperties: false,
};

/**
 * Per kind of change, the fields where a `Change` may have `null`, and what Claude writes there
 * instead. In any other kind of change, the same field and value mean what they say.
 */
const NOTHING: Record<string, Record<string, string>> = {
    add_element: { role: NO_ROLE, attachedTo: NO_TEXT },
    add_link: { command: NO_TEXT },
    remove_link: { command: NO_TEXT },
    set_role: { role: NO_ROLE },
    set_title: { title: NO_TEXT },
    add_field: { parent: NO_TEXT, type: UNDECIDED, holds: NO_TEXT, identifies: NO_TEXT, refersTo: NO_TEXT },
    change_field: { type: UNDECIDED, holds: NO_TEXT, identifies: NO_TEXT, refersTo: NO_TEXT },
    add_ddd_element: { creates: NO_TEXT },
    change_ddd_element: { creates: NO_TEXT },
    set_storage_style: { storageStyle: UNDECIDED },
    set_creation: { creation: COMPUTED },
    set_field_origin: { on: NO_TEXT, from: NO_TEXT, fromField: NO_TEXT },
    add_read: { on: NO_TEXT },
    remove_read: { on: NO_TEXT },
    set_event_origin: { when: NO_TEXT, origin: UNDECIDED },
    set_actor_origin: { origin: COMPUTED, fromField: NO_TEXT },
    assign_command: { service: NO_TEXT },
    add_rule: { on: NO_TEXT, rejection: NO_TEXT },
    change_rule: { rejection: NO_TEXT },
    add_step: { on: NO_TEXT, before: NO_TEXT },
    move_step: { before: NO_TEXT },
    add_rejection: { on: NO_TEXT },
    remove_rejection: { on: NO_TEXT },
} satisfies Partial<Record<Change["op"], Record<string, string>>>;

/** The change with each field's value turned into another; `nothing` is what Claude writes there for `null`. */
function mapFields(change: object, turn: (field: string, value: unknown, nothing?: string) => unknown): object {
    const nothing = NOTHING[(change as { op?: string }).op ?? ""] ?? {};
    return Object.fromEntries(
        Object.entries(change).map(([field, value]) => [field, turn(field, value, nothing[field])]),
    );
}

/** A change as Claude wrote it, turned into a `Change`. */
export const fromAnswer = (change: object): Change =>
    mapFields(change, (field, value, nothing) => {
        // Claude 5.5 and earlier don't guarantee the capitalization of a value from a fixed list.
        const said = field === "role" || field === "type" ? String(value).toLowerCase() : value;
        return said === nothing ? null : said;
    }) as Change;

/** Fields as Claude reads them: what one holds or refers to stands at the field, written as in a change. */
const fieldsAsAnswered = (fields: Field[]): object[] =>
    fields.map(({ held, refersTo, ...field }) => ({
        ...field,
        ...(held && { type: DDD_ELEMENT, holds: held.id }),
        ...(refersTo && { refersTo: withoutAggregate(refersTo.element), refersToModel: refersTo.model ?? 0 }),
        ...(field.fields && { fields: fieldsAsAnswered(field.fields) }),
    }));

/** The Room's other Models as Claude reads them, with the fields of their Components and Actors written in the same way. */
export const otherModelsAsAnswered = (models: OtherModel[]): object[] =>
    models.map(({ components, actors, ...model }) => ({
        ...model,
        ...(components && {
            components: components.map(({ fields, ...component }) => ({
                ...component,
                ...(fields && { fields: fieldsAsAnswered(fields) }),
            })),
        }),
        ...(actors && { actors: actors.map(({ name, fields }) => ({ name, fields: fieldsAsAnswered(fields) })) }),
    }));

/**
 * The Model as Claude reads it. What a field holds or refers to stands at the field, written as in a change, and not in the
 * list where the Model stores it. Otherwise a change that repeats the field's description would lose it. The language of
 * the last Statement is left out, because Claude takes it from the new one.
 */
export function modelAsAnswered({ dictationLanguage: _language, ...model }: Model): object {
    if (!model.ddd) return model;
    const shown = (fields: Field[]) => fieldsAsAnswered(withHeld(model, fields));
    const described = <T extends { fields?: Field[]; inputs?: Field[]; result?: Field }>(owner: T) => ({
        ...owner,
        ...(owner.fields && { fields: shown(owner.fields) }),
        ...(owner.inputs && { inputs: shown(owner.inputs) }),
        ...(owner.result && { result: shown([owner.result])[0] }),
    });
    const { elements, aggregates, lookups, operations, returnsUnstored, fields: _, ...others } = model.ddd;
    return {
        ...model,
        elements: model.elements.map(described),
        ddd: {
            ...others,
            ...(elements && { elements: elements.map(described) }),
            ...(aggregates && { aggregates: aggregates.map(described) }),
            ...(lookups && { lookups: lookups.map(described) }),
            ...(operations && { operations: operations.map(described) }),
            ...(returnsUnstored && { returnsUnstored: returnsUnstored.map(described) }),
        },
    };
}

/** Changes as JSON, written the way Claude writes them. */
export const asAnswered = (changes: object[]): string =>
    JSON.stringify(
        changes.map((change) =>
            mapFields(change, (_field, value, nothing) => (value === null ? (nothing ?? null) : value)),
        ),
    );

/**
 * Why the Model rejected the changes, with Claude's explicit values where the Model's own words say
 * `null`: in the change they quote, and in what they advise ("Set its role to null", "use command null",
 * "set its type to null").
 */
export function errorAsAnswered(error: string, changes: object[]): string {
    const quoted = changes.reduce<string>(
        (text, change) => text.replaceAll(JSON.stringify(change), () => asAnswered([change]).slice(1, -1)),
        error,
    );
    return quoted
        .replaceAll("role to null", `role to "${NO_ROLE}"`)
        .replaceAll("type to null", `type to "${UNDECIDED}"`)
        .replaceAll("command null", `command "${NO_TEXT}"`);
}
