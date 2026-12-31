# A Command returns only what it has just generated

A Command may return values besides the ID of a new aggregate, such as the API key that "Register Agent" generates. A Returned Value is a field of the Command's own aggregate, and the aggregate works it out in this very operation. A Command never returns data that was already there. Decided in #119.

_Since #148, a Returned Value may also be one that nobody stores, and then it is no field of the aggregate ([ADR 0029](0029-a-command-may-return-a-value-that-nobody-stores.md)). What this ADR says about fields of the aggregate still holds, and so does the rule in its title._

_"Module" here means the inside of a Component or a Policy ([ADR 0027](0027-a-bounded-context-belongs-to-the-room.md))._

Commands change something and Read Models show something, and we want to keep the two apart. But some values exist for the caller only at this moment: nobody can look up a new API key later. The ID of a new aggregate was the same kind of exception from the start.

## How Dictastorm knows the limit

It uses what the Model says about the origin of the field:

- The aggregate works it out: the Command may return it.
- It comes from the Command or from a Read Model, dictated or by name and type: refused, with a message that says how to correct it. This also counts when a later Statement changes the origin.
- Nobody has said it: the field has the Gap "origin unknown". This is so too if the field is optional or the Command only changes the aggregate, although neither needs an origin otherwise.

The ID of the aggregate is refused as well: a new one is returned by itself, and any other one is known. So is a field that holds an Entity, because an Entity never leaves its Component.

## Consequences

- It is always dictated, never inferred. A Command that returns nothing else is no Gap.
- It works for Commands that create an aggregate and for those that change one, such as "Renew Agent Key".
- In the Blueprint, `result` stays the ID, and `alsoReturns` lists the other values. This only adds to the format, so it doesn't raise `schemaVersion` ([ADR 0017](0017-the-blueprint-is-a-format-of-its-own.md)). It is 2 because of #120.
- The result of a dictated operation of the aggregate stays inside the module. Only what is said about the Command gets into the answer.
- If a Policy issues the Command, nobody uses the value, as with the ID.
- Dictastorm doesn't know which fields are secret. A key that is a field of the aggregate is stored, and a Domain Event or a Read Model may carry it if a Modeler says so.

## Considered Options

- **A Read Model that is shown only once.** Rejected: it would not be stored, could not be looked up and must not be read by anything else. It needs many rules of its own to say the same thing.
- **The caller generates the value and sends it in the Command.** This works without any change, but the caller is then responsible for a good key.
- **Return any field.** Rejected: Commands would become a second way to read data.
