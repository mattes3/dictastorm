# The Storage Style is dictated per Component

A Modeler can say how a Component keeps its Aggregate: "The Agent is event-sourced". Its repository then stores the Domain Events and replays them to build the Aggregate again. Without a word, a Component is state-based, as before. The Storage Style is part of the Model, not a choice at export. For an event-sourced Component, the Projections of its own module may run right after its Domain Events are stored, if the Read Models are in another database. Decided in #126.

_"Module" here means the inside of a Component or a Policy ([ADR 0027](0027-a-bounded-context-belongs-to-the-room.md))._

## Why the Modeler decides, and not whoever exports

- The style changes what the Model has to say. If only Domain Events are stored, a field of the Aggregate that is in none of them is lost, and a Command without a Domain Event stores nothing. Only Modelers can close such a Gap, so they have to see it while they model. At export it would be too late.
- An application may need both styles. One Component has a history that matters, another only a current state.
- It names no product. Which event store it is, stays with the mapping rules, as for a database.
- It is always dictated. Claude never infers it, not even from words such as "history".

## What "event-sourced" means

- Each field of the Aggregate needs a Domain Event of its Component that has a field with the same name and type, as for Origins. Otherwise it has the Gap "in no Domain Event". Fields inside groups, Entities and Value Objects count too, and so do optional ones. The Aggregate's own ID doesn't, because its Domain Events are stored under it.
- A field may also follow from a Domain Event that doesn't carry it: "Order Baked sets baked to yes". That is an Implied Field. Dictastorm keeps the sentence and doesn't interpret it. An Implied Field is no Origin: an Origin says where an operation gets data from, and this says what replaying does.
- A Command that leads to no Domain Event has the Gap "leads to no Domain Event".
- An event store finds an Aggregate only by its ID. So the Component has no Finder, and a Read Model takes its place. A Component that keeps no data has no Storage Style. Both are refused in whichever order they were dictated, and a Hot Spot asks which is right.

## Why its Projections may run after the append

[ADR 0022](0022-a-module-changes-only-its-own-data.md) runs the Projections of a module in the transaction that stores its Aggregate, so that an Actor sees their own change and a failed Projection leaves nothing half done. An event store is often a database of its own, which shares no transaction with that of the Read Models. If the rule stayed as strict, the Blueprint would rule out such event stores without saying so.

- If the Domain Events and the Read Models are in the same database, nothing changes.
- If not, the Projections run right after the append, and the answer to the Command waits for them. So the Actor still sees their own change, and `answersWith` stays as it is.
- If such a Projection fails, the Command has already succeeded, because its Domain Events are stored. The Projection is repeated until it is done, and applies each Domain Event only once. This is the price, and only an event-sourced Component pays it: its Domain Events are kept, so the Projection can always catch up. The state of a state-based Component says nothing about what a Projection missed.

## Consequences

- Models without a Storage Style have the same Gaps and the same diagrams as before, and nothing is converted.
- The Blueprint has the `storageStyle` of every Aggregate, also the default, and its `impliedFields`. `about` explains both styles.
- "Store" appends every Domain Event that the Aggregate handed over, also private ones and those that are never published. It refuses if another call has appended some in between.
- If one operation changes several Aggregates, all of them are stored or none. Not every event store can do that. Then the coding agent asks, and doesn't store them one after the other.
- The Domain Events are kept as long as the Aggregate exists. After it has ended, the storage may delete them ([ADR 0024](0024-the-repository-is-neutral-and-an-ended-aggregate-may-be-deleted.md)). How to erase personal data before that is left to the mapping rules.
- Implied Fields stay in the Model while its Component is state-based, but nothing shows them. So trying the other style loses nothing. The same goes while the Domain Event comes from another Component than the one with the field, as in the middle of a merge.
- While the fields of one Domain Event aren't described, no field of its Component has the Gap "in no Domain Event". The undescribed Domain Event is the Gap, and nothing can be compared with it.
- `schemaVersion` stays at 3, which is not released yet ([ADR 0017](0017-the-blueprint-is-a-format-of-its-own.md)).

## Considered Options

- **Choose the style at export, for the whole application.** Rejected: see above.
- **Leave it to the mapping rules.** Rejected: the Model would never show which fields are lost, and a coding agent would invent them.
- **Put every missing field into a Domain Event by itself.** Rejected: only Modelers know which Domain Event it belongs to, or whether it follows from one.
- **Keep the Projections in the transaction in every case.** Rejected: it rules out every event store with a database of its own.
- **Run the Projections of an event-sourced Component through the event bus.** Rejected: an Actor could miss their own change, which ADR 0022 avoids within a module.
- **Snapshots, and moving stored data from one style to the other.** Not done: the Blueprint describes what is stored, not how to make it fast or how to migrate it.
