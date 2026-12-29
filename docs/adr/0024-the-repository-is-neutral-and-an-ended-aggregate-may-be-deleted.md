# The repository is neutral, and an ended aggregate may be deleted

A computed repository has two operations, "Find by ID" and "Store". "Store" keeps what an operation has changed, and the Blueprint doesn't say how. A Modeler can say that a Command ends its aggregate. From then on, the aggregate behaves as if it had never existed, and the storage may really delete it. Decided in #124.

Until now, a repository had "Add" and "Remove", and the Blueprint said that adding replaces the aggregate with the same ID. That describes stored state. With event sourcing, a repository appends events and replaces nothing. The Blueprint should fit both. Also, only a free-text step could say that an aggregate goes away, and Dictastorm never interprets steps.

## What "ends" means

- It is a fourth value of the Creation, beside "creates", "changes" and "creates if missing". The Command works on an aggregate that is there. If there is none, that is "not found". It creates nothing and returns no new ID.
- "Find by ID" and Finders no longer return the aggregate. A Command that changes or ends it gets "not found". A Command that creates it if it is missing makes a new one, also with the same ID.
- The storage may delete the row or the whole event stream, or keep the history. Nobody can tell the difference from outside.
- The last Domain Events still run their Projections and are published as usual. Deleting must not lose them.

We chose this because it is the only meaning that every storage can keep without remembering anything. "Not found for every later Command" would need a list of all ended IDs, and then nothing could really be deleted, also when it has to be, such as personal data.

## Consequences

- It is always dictated. Claude never infers it, not even from "Unregister Agent", and doesn't ask about it: a wrong guess would lose data.
- A Command that leaves its Component no longer ends anything, and the summary says so, also if both Components are merged. Otherwise it would end an aggregate that nobody spoke of. The other values stay with the Command, because they lose no data.
- If an aggregate must not come back, a Modeler gives it a status such as "closed" and a Business Rule, and doesn't end it.
- It works for an aggregate of which there is only one. So "only one" now means "never more than one".
- A Component that keeps no data has no aggregate to end, so it is refused there, like the other values.
- A Model with a step such as "Remove the agent from the repository" stays as it is.
- "Add" and "Remove" are gone from the Blueprint, so `schemaVersion` rises to 3 ([ADR 0017](0017-the-blueprint-is-a-format-of-its-own.md)).
- A Finder can't be named "Store" now. "Add" and "Remove" are free.

## Considered Options

- **Keep "Add" and "Remove".** Rejected: they assume stored state.
- **Keep "Remove" beside "Store".** Rejected: the operation of the aggregate decides that it ends, and with event sourcing that is one more change to store.
- **Remember the IDs of ended aggregates.** Rejected: see above.
- **Infer it from the name of the Command or from a step.** Rejected: names and steps are plain words, and "Unregister" may just as well set a status.
