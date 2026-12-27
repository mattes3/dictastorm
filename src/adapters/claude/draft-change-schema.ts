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

/** What is read beyond the origins of fields, lookups, and where Domain Events come from (#96). */
const ORIGINS = [
    // A Read Model that an operation or a Projection uses, whatever for.
    variant("add_read", { of: str, on: str, readModel: str }),
    variant("remove_read", { of: str, on: str, readModel: str }),
    variant("set_lookup", { readModel: str, lookup: oneOf("by_inputs", "only_one", "undecided") }),
    variant("set_origin", { domainEvent: str, when: str, origin: oneOf("point_in_time", "outside", "undecided") }),
];

export const DRAFT_ANSWER_SCHEMA = answerSchema([...CHANGE_VARIANTS, ...ORIGINS]);
