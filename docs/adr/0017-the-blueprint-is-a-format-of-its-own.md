# The Blueprint is a format of its own with a public schema

A Modeler exports one or more Bounded Contexts of a Room, with all their Models, as a Blueprint: one JSON file from which a coding agent builds one application (ADR 0016). The Blueprint is computed from the Models by a pure function and has a public JSON Schema. It has one section per Layer. Each fact stands in one place, and other places refer to it by ID. We chose this so that coding agents get a stable contract, even when Dictastorm stores its Models differently one day. Decided in #68.

## Consequences

- The Event Storming Layer and the DDD Layer belong to a Model. The Platform Layer belongs to the whole Blueprint, once per archetype.
- What is unknown is marked at the place itself. An empty list means "deliberately nothing". A missing list with a mark means "unknown".
- Hot Spots are in the Blueprint, because a coding agent has to ask about them. Statements are not.
- The version of the schema is one whole number. It rises only when existing readers would break. Additions keep the number: new properties, archetypes, kinds of adapters and reasons for a gap. So readers ignore properties they don't know, and treat a reason they don't know as a gap.
- Version 1 is stable since #105. Until then, names still changed while the schema was built. From now on, whatever version 1 names keeps its name and its meaning, and a list that is always there stays there. Anything else needs a new version, and the schema of version 1 stays available.
- Version 2 came with #120: an event subscription adapter that runs a Projection has an empty `calls`, where version 1 promised exactly one entry, and `publishes` has only the Domain Events that others need ([ADR 0022](0022-a-module-changes-only-its-own-data.md)). It is stable in the same way.
- Version 3 came with #124: a repository has "Store" in place of "Add" and "Remove", and an operation may end its aggregate ([ADR 0024](0024-the-repository-is-neutral-and-an-ended-aggregate-may-be-deleted.md)). With #125, a Domain Event may be `private`, and there is the reason "original is private" for a gap ([ADR 0025](0025-a-private-domain-event-never-leaves-its-module.md)). With #126, each aggregate says its `storageStyle`, and an event-sourced one its `impliedFields`, and there are the reasons "in no Domain Event" and "leads to no Domain Event" for a gap ([ADR 0026](0026-the-storage-style-is-dictated-per-component.md)). It is stable in the same way.
- Version 4 came with #129: `modules` in the DDD Layer is now `components` and `policies`, because the inside of a Component or a Policy is no longer called a module ([ADR 0027](0027-a-bounded-context-belongs-to-the-room.md)). Their entries have no `id`, because nothing refers to it, and those of `policies` leave out what a Policy never has. With #132, it has the list `boundedContexts`, and each Model says its `boundedContext`. An Element with its original outside the export has a `boundedContextName`, a System may have a `boundedContext`, and there is the reason "original not named" for a gap. It is stable in the same way.
- Version 5 came with #148: `alsoReturns` may have values that are no fields of the aggregate, where version 4 promised that all are ([ADR 0029](0029-a-command-may-return-a-value-that-nobody-stores.md)). It is stable in the same way.
- Version 6 came with #147: an adapter says it if a single field inside a group, an Entity or a Value Object comes from the Actor, is left out or has an unknown origin (`inside` in `origins`, and `leavesOutInside`). Version 5 promised that every field that isn't listed is entered. Its readers would take such a field from the request, which is the security hole that [ADR 0028](0028-the-application-knows-the-fields-of-an-actor.md) closes. It is stable in the same way. Dictastorm makes only Blueprints of version 6.
- Dictastorm serves the schema of every version. The address in a Blueprint is always the one at dictastorm.de, whichever server made it.
- The same Models and the same choices give a byte-identical Blueprint. It contains no time of export, so Git shows only real changes. `docs/examples/` has the Blueprint of the pizza example for each archetype. A test compares them byte for byte.
- The link of a Blueprint names Bounded Contexts, as in `context=2`. An older link with `model=5` stands for the whole Bounded Context of that Model (#132).
- A Modeler downloads or copies a Blueprint. When a Model changes, someone exports again.

## Considered Options

- **Publish the Model as Dictastorm stores it.** Rejected: it lacks everything that is computed, and every change inside Dictastorm would break the readers.
- **Nest everything in the module**, with a Command next to its operation and its adapter. Rejected: processes across several Components would be torn apart, and an Element used twice would appear twice.
- **Include the Statements**, as the `.puml` does. Rejected: they contain corrections and outdated sentences that a coding agent could take for requirements, and the names of the Modelers.
- **A URL that a coding agent can fetch.** Rejected for now: every Model's link contains the Room's link, and whoever has that may enter. A read-only link with its own secret can be added later without changing the format.
- **Call it "Export".** Rejected: that names what Dictastorm does. The developer who keeps the file in their project builds from a Blueprint.
