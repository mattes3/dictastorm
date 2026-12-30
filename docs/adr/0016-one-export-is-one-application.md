# One export is one application

The Platform Layer describes how calls enter and leave the modules of the DDD Layer. It needs to know where the application ends. We decided that all Models in one export form one application with one event bus, and that everything outside the export counts as another System. Inside the application, a Projection updates a Read Model in the same transaction that stores the aggregate. Policies react after that transaction, through the event bus. We chose this so that an Actor always sees the result of their own Command, and so that a reference to another Model needs no Platform Elements of its own. Decided in #65.

_The sentences about updating Read Models are superseded by [ADR 0022](0022-a-module-changes-only-its-own-data.md): a Projection runs in the transaction of the aggregate only if its Read Model is in the same module. Otherwise the event bus brings the Domain Event there. So an Actor always sees the result of their own Command only within a module. The main decision stays: one export is one application._

_"Module" here means the inside of a Component or a Policy ([ADR 0027](0027-a-bounded-context-belongs-to-the-room.md))._

_Since #132, Modelers choose whole Bounded Contexts for an export, and no longer single Models ([ADR 0027](0027-a-bounded-context-belongs-to-the-room.md)). All of them together are still one application with one event bus._

## Consequences

- The archetype (web application, CLI or both) is chosen per export. The Model doesn't store it.
- A Domain Event from a Model in the same export arrives through the event bus. From a Model outside the export it arrives through an Inbound Event Adapter, as from any other System.
- A Command that a Policy sends to a Component of another Bounded Context in the same export is a direct call, without a Gateway. So is one to a dictated System with the name of such a Bounded Context. A Domain Event that results from that Command doesn't come from outside either (added in #132).
- An Outcome that another System produces gets no Outbound Event Adapter. It is already outside, and handing it out again would announce it twice.
- To get two applications, a Modeler makes two exports.
- The answer to a Command can carry the updated Read Models. If a Projection fails, the Command fails too. _Superseded for Read Models outside the module by [ADR 0022](0022-a-module-changes-only-its-own-data.md)._
- Aggregates and Read Models have to be stored in the same database. A developer who can't accept that chooses otherwise in the mapping rules. _Superseded by [ADR 0022](0022-a-module-changes-only-its-own-data.md): only within a module._
- A Command that a Policy issues can be rejected without undoing the Command before it.
- Domain Events are published only after their change is stored. What happens when publishing fails is left to the mapping rules.

## Considered Options

- **Each Model is an application.** Rejected: Models are split so that people can discuss them, not to deploy them separately.
- **The archetype is stored in the Model, or dictated per Actor.** Rejected: it says nothing about the business process, and nothing is dictated on the Platform Layer (ADR 0012).
- **Update Read Models through the event bus.** Rejected as the default: an Actor could miss their own change, and would need a second request to see it. _Superseded for Read Models outside the module by [ADR 0022](0022-a-module-changes-only-its-own-data.md)._
