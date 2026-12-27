// A draft of the complete change schema: today's changes, and those that the later slices of #80
// need. The 5.6 models take a schema of this size, and the 5.5 models refuse it (ADR 0018). The draft
// keeps the later slices within their budget. Claude's answers don't use it. Each slice designs its
// own changes and adds them to `change-schema.ts`; once the last one has, this file goes away.
//
// The lists are flat, and things refer to each other by ID. An empty string means "none".
//
// The inputs with which a Read Model is looked up are fields: `add_field` with the part "inputs" (#96).
// What a read belongs to is named by two fields, as for a rule or a step today:
// - `of`: a dictated DDD Element or operation; the Component, for its aggregate; the Command, for a
//   computed operation; the Policy, for its operation; the Read Model, for its Projection or lookup.
// - `on`: the Domain Event, for the operation of a Policy or for a Projection.

import { answerSchema, CHANGE_VARIANTS, oneOf, str, variant } from "./change-schema";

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

export const DRAFT_ANSWER_SCHEMA = answerSchema([...CHANGE_VARIANTS, ...ORIGINS]);
