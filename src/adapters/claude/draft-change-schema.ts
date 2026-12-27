// A draft of the complete change schema: today's changes, and those that the later slices of #80
// need. The 5.6 models take a schema of this size, and the 5.5 models refuse it (ADR 0018). The draft
// keeps the later slices within their budget. Claude's answers don't use it. Each slice designs its
// own changes and adds them to `change-schema.ts`; once the last one has, this file goes away.
//
// The lists are flat, and things refer to each other by ID. An empty string means "none".
//
// What a rule, a step, a Rejection or an input belongs to is named by two fields:
// - `of`: a dictated DDD Element or operation; the Component, for its aggregate; the Command, for a
//   computed operation; the Policy, for its operation; the Read Model, for its Projection or lookup.
// - `on`: the Domain Event, for the operation of a Policy or for a Projection.

import { answerSchema, bool, CHANGE_VARIANTS, oneOf, str, variant } from "./change-schema";

const strings = { type: "array", items: str };
/** The number of another Model in the Room; 0 is this Model. */
const modelNumber = { type: "integer" };

/** What a field is (#84, #85), and what it holds or identifies (#91, #98). */
const field = {
    name: str,
    type: oneOf(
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
        "ddd_element",
        "undecided",
    ),
    allowedValues: strings,
    /** What an ID identifies, in words. */
    identifies: str,
    /** The Entity or Value Object the field holds, or the aggregate or Entity its ID refers to. */
    refersTo: str,
    refersToModel: modelNumber,
    list: bool,
    optional: bool,
};

const dddKind = oneOf(
    "entity",
    "value_object",
    "application_service",
    "domain_service",
    "undecided_service",
    "factory",
);

/** Those of `change-schema.ts` that are complete there are left out here. */
const FIELDS = [
    variant("add_field", {
        id: str,
        of: str,
        on: str,
        part: oneOf("fields", "inputs", "result"),
        parent: str,
        ...field,
    }),
    variant("change_field", { id: str, ...field }),
    variant("copy_fields", { from: str, to: str }),
];

/** Entities, Value Objects, services and factories (#91, #94). */
const DDD_ELEMENTS = [
    // `partOf`: the Entity or Value Object it is inside. `creates`: what a factory creates.
    variant("add_ddd_element", { id: str, kind: dddKind, name: str, owner: str, partOf: str, creates: str }),
    variant("change_ddd_element", { id: str, kind: dddKind, name: str, creates: str }),
    variant("move_ddd_element", { id: str, owner: str, partOf: str }),
    variant("remove_ddd_element", { id: str }),
    variant("set_keeps_data", { component: str, keepsData: bool }),
];

/** Business Rules, steps and Rejections (#93). The sentence is never the last field: a list may stop after it. */
const RULES = [
    variant("add_rule", { id: str, of: str, on: str, text: str, rejection: str, cannotBeBroken: bool }),
    variant("change_rule", { id: str, text: str, rejection: str, cannotBeBroken: bool }),
    variant("remove_rule", { id: str }),
    // `after`: the step before it.
    variant("add_step", { id: str, of: str, on: str, text: str, after: str }),
    variant("change_step", { text: str, id: str }),
    variant("move_step", { id: str, after: str }),
    variant("remove_step", { id: str }),
    variant("add_rejection", { of: str, on: str, name: str }),
    variant("remove_rejection", { of: str, on: str, name: str }),
];

/** Operations and finders, and which Application Service has a Command (#94). */
const operation = { name: str, commands: strings, domainEvents: strings, returnsList: bool };
const OPERATIONS = [
    variant("add_operation", { id: str, of: str, kind: oneOf("operation", "finder"), ...operation }),
    variant("change_operation", { id: str, ...operation }),
    variant("remove_operation", { id: str }),
    variant("assign_command", { command: str, service: str }),
];

/** What an operation creates and reads (#95), lookups, and where Domain Events come from (#96). */
const ORIGINS = [
    variant("set_creation", {
        command: str,
        creates: oneOf("computed", "new", "existing", "new_if_missing", "only_one"),
    }),
    // A Read Model that an operation or a Projection uses, whatever for.
    variant("add_read", { of: str, on: str, readModel: str }),
    variant("remove_read", { of: str, on: str, readModel: str }),
    // Where one input of an operation comes from: "Place Order takes the lines from the Shopping Cart."
    // `field`: the input's name. For a Command with a Domain Event in `on`, a field of that Domain Event.
    // `from`: a Read Model, the Command, or the Component, for its aggregate; "" makes it undecided again.
    // `fromField`: the field there, whose name may differ.
    variant("set_field_origin", { of: str, on: str, field: str, from: str, fromField: str }),
    variant("set_lookup", { readModel: str, lookup: oneOf("by_inputs", "only_one", "undecided") }),
    variant("set_origin", { domainEvent: str, when: str, origin: oneOf("point_in_time", "outside", "undecided") }),
];

/** References to Elements of the Room's other Models (#97). */
const REFERENCES = [
    variant("set_reference", { id: str, model: modelNumber, original: str }),
    variant("end_reference", { id: str }),
];

/** The changes that the draft still extends: they take the place of today's. */
const EXTENDED = new Set(FIELDS.map((v) => v.properties.op.const));

export const DRAFT_ANSWER_SCHEMA = answerSchema([
    ...CHANGE_VARIANTS.filter((v) => !EXTENDED.has(v.properties.op.const)),
    ...FIELDS,
    ...DDD_ELEMENTS,
    ...RULES,
    ...OPERATIONS,
    ...ORIGINS,
    ...REFERENCES,
]);
