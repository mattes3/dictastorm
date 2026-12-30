# A private Domain Event never leaves its module

A Modeler can say that a Domain Event is private: "Agent Key Generated is private". From then on it never leaves the module of the Component that handles its Command. It may update Read Models of that module, or nothing. It is never published, triggers no Policy, is no Outcome, and no other Model can refer to it. Decided in #125.

_"Module" here means the inside of a Component or a Policy ([ADR 0027](0027-a-bounded-context-belongs-to-the-room.md))._

Until now, Dictastorm only computed which Domain Events are published ([ADR 0022](0022-a-module-changes-only-its-own-data.md)): those that something outside the module needs. So one more Link, or a reference in another Model, was enough to publish a Domain Event that carries a secret, and nobody was told. A Modeler had no way to say "never".

## What "private" means

- It is a rule for the Model, not a setting for the export. Whatever contradicts it is refused, in whichever order the two were dictated, so that a Model never says both.
- "Not private" doesn't mean "published". ADR 0022 still decides that.
- It is always dictated. Claude never infers it, not even from a field that looks like a secret: a wrong guess would refuse things that a Modeler wants.
- If a new Statement contradicts it, Claude keeps what was said first and asks with a Hot Spot. If the Statement itself says which is right, Claude does that.
- It protects the Domain Event, not its data. A Read Model that it updates can be read by other modules and shown to Actors, with whatever fields a Modeler gives it.

## Consequences

- The module is that of the Component that handles the Command. While the Command still goes to the System under Design, nobody knows the module. The Domain Event can be private all the same, and its Read Models are checked as soon as a Component handles the Command. Until then the Blueprint has no adapter for its Projections.
- The mark stays when the Component is removed or the Command goes to another one, because it belongs to the Domain Event.
- A Read Model belongs to the Component whose Domain Event was linked to it first. So a change to the Links can move it out of the module of a private Domain Event. That is refused too.
- A Domain Event that leads only to Outcome Read Models has to be an Outcome, but not a private one.
- [ADR 0015](0015-an-element-has-one-original-and-other-models-refer-to-it.md) says that removing an Original is never blocked by the Elements that refer to it. The same holds here: a Domain Event can become private while other Models refer to it. The summary names them. There, the Element keeps the name, loses the fields, and has the Gap "original is private". The Gap is computed and never stored, so Undo in either Model needs no special care.
- Such a reference never causes the Domain Event to be published, whether its Model is in the export or not.
- Claude is told which Domain Events of the other Models are private. Otherwise it would find none of that name and add a second one.
- `schemaVersion` stays at 3. The mark and the new reason for a Gap are additions ([ADR 0017](0017-the-blueprint-is-a-format-of-its-own.md)).

## Considered Options

- **Only warn when a private Domain Event would be published.** Rejected: the Model would then say two things, and a coding agent would have to choose.
- **Refuse to make a Domain Event private while another Model refers to it.** Rejected: one Model would hold back another, which ADR 0015 rules out.
- **Mark single fields as private or secret.** Not done: it is a different question, namely who may see the data. "Private" would then have to follow a field through every Read Model.
- **Infer it from the fields.** Rejected: see above.
