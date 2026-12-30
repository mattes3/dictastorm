# A module changes only its own data

A module changes only its own data. Others learn about it through the event bus, and may read its Read Models. So a Projection runs in the transaction that stores the aggregate only if its Read Model is in the module that produces the Domain Event. For any other Read Model, an event subscription adapter runs the Projection in a transaction of its own. A Component publishes only the Domain Events that others need: a Read Model outside the module, a Policy, or something outside the application. We chose this so that the code of one module never does work for another, and so that a Read Model is updated in the same way whichever Models are exported together. Decided in #120.

_"Module" here means the inside of a Component or a Policy ([ADR 0027](0027-a-bounded-context-belongs-to-the-room.md))._

## Why ADR 0016 decided otherwise

[ADR 0016](0016-one-export-is-one-application.md) ran all Projections of a Domain Event in the transaction of the aggregate, so that an Actor always sees the result of their own Command. It rejected the event bus because an Actor could miss their own change. That reason still holds within a module, and there nothing changes. Across modules, we now accept the delay. Otherwise an operation would have to know and update the Read Models of every other module, and a Read Model in another Model would be updated at once or later, depending on what is exported.

## What the pizza example showed

No Projection in the pizza example crosses a module boundary, so no Read Model starts to lag there. Of the Domain Events of its Components, only Order Placed is still published: a Policy reacts to it, and the Model "Delivery" outside the export refers to it. The others only update Read Models of their own module. So the example doesn't test a Read Model outside the module; `platform.test.ts` does.

## Consequences

- Dictastorm computes all this. Modelers don't dictate it.
- A Read Model that several Components update belongs to the one whose Domain Event was linked to it first. The Domain Events of the others reach it through the event bus. Before, it was the Component that stands first in the Model. That did little harm while all Projections ran in one transaction. Now a second Domain Event could move the Read Model to another module, and the Command that it was made for no longer answered with it.
- A Read Model outside the module lags behind a little. It isn't in the answer to the Command, and a Policy that reacts to the same Domain Event may still read the old one.
- If the Projection of such a Read Model fails, the Command has already succeeded. Within a module, the Command still fails too.
- An event-sourced Component may differ within its module ([ADR 0026](0026-the-storage-style-is-dictated-per-component.md)): if its Domain Events and its Read Models are in different databases, the Projections run right after the Domain Events are stored, and the answer to the Command waits for them. If one fails, the Command has already succeeded.
- A lost Domain Event does more harm than before: a Read Model outside the module stays wrong, not just late. If it arrives twice, a step such as "raise the quantity" counts twice. So a published Domain Event must not be lost once its change is stored, and a Projection must apply it only once. The Blueprint says so and leaves the way to the mapping rules. One way is an outbox: store the Domain Event in the transaction of the aggregate and publish it from there.
- Aggregates and Read Models need the same database only within a module, and not even there if the Component is event-sourced.
- Something that wants to listen to every Domain Event, such as an audit log, has to be in the Model.
- What an operation produces is still in `handsOver` and `resultsFrom`, whether it is published or not.
- The Blueprints of existing Models change, and `schemaVersion` rises to 2 ([ADR 0017](0017-the-blueprint-is-a-format-of-its-own.md)). An event subscription adapter that runs a Projection has an empty `calls`, as an Inbound Event Adapter may. Version 1 promised exactly one entry there, so a reader that relies on it would break. #120 first planned to stay at version 1.

## Considered Options

- **Keep every Projection in the transaction of the aggregate.** Rejected: one module changes the data of another, and what happens depends on the export.
- **Update every Read Model through the event bus.** Rejected: an Actor could miss their own change even within one module, for no gain.
- **Publish every Domain Event.** Rejected: most have no reader, and each published one has to be kept from getting lost.
- **Let Modelers dictate which Component a Read Model belongs to.** Not done yet: the order of the Links is a good guess, and #120 wants all this computed. It can be added when the guess turns out wrong.
