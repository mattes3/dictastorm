# Each Element owns its fields

Commands, Domain Events and Read Models carry data, described by fields. Each Element owns its fields and shares none. A field has a simple type or is a group with fields of its own, and either can be a list. On the Event Storming Layer, a field never refers to a Value Object, because that Layer would then depend on the DDD Layer below it. We accept some duplication for this, such as the pizza ID in both the Command and its Domain Event. Decided in #63.

## Consequences

- On the DDD Layer, a Read Model becomes a Value Object. Modelers can dictate there that one of its fields holds other Value Objects, such as a list of "Line Item". Fields of Commands and Domain Events can hold Value Objects there in the same way (added in #64).
- A field is described in one place only: by its own fields on the Event Storming Layer, or by a Value Object on the DDD Layer. If a Statement would describe it in both, the existing description stays and a Hot Spot asks which one applies. A further Statement says which one, and then the other description and the Hot Spot are removed.
- Fields can be copied from one Element to another by dictation. The copies are independent from then on.

## Considered Options

- **Fields that refer to Value Objects on the Event Storming Layer.** Rejected: it reverses the direction of ADR 0012, and a Read Model would depend on the inside of one Component.
- **Flat fields only.** Rejected: a Read Model with a list of lines couldn't be described, and a coding agent would have to invent the line.
- **Types shared between Elements.** Rejected: a change for one Element would change the others too.
