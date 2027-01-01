# The application knows the fields of an Actor

A Modeler can say what the application knows about an Actor who uses it: "The Customer is known by customer ID". These are fields of the Actor. A field of a Command that the Actor issues, with the same name and type, then takes its value from the Actor and not from the input. So do the inputs of the Lookup of a Read Model that the Actor sees. Decided in #140.

Until now, a customer ID was a field of the Command like any other, and a coding agent took it from the request. Then any customer could order as another one, or see the orders of another one. `about` left sign-in to the mapping rules, but didn't say which fields it concerns, because the Model didn't know it.

## A wrong guess must be visible

A value wrongly taken from the Actor is a visible fault. One wrongly taken from the input is a security hole that nobody notices. So a match comes from the Actor. Where names and types don't decide it, Dictastorm asks with a Gap:

- The field is the ID of what the Command works on. "Change Address" by a Customer and "Promote Employee" by a Manager look the same, but only the first means the person who is logged in. The same holds for a Read Model that is found by the ID of the aggregate it shows.
- Another Actor of the same Command or Read Model doesn't have the field.
- The names differ, but the IDs refer to the same thing, e.g. a sender ID and a recipient ID.
- The field is inside a group, an Entity or a Value Object of the Command, and the Actor has one of the same name and type. The customer ID in the recipient may be that of the Customer or of somebody else, and only the group's name hints at it. This holds for every such field, not only for an ID (#147).
- In another Model of the Room, a Modeler said that the field comes from a field of this Actor with another name. Here nobody said it (#147).
- The names are the same, but the IDs refer to different things or identify different ones in words, e.g. a customer ID of a User and one of a Customer. Two Modelers may have used two words for one thing, so taking it from the input without a word could be the security hole.

While such a Gap is open, the origin is unknown, and nothing says that the field is entered. These rules follow from that:

- The questions are asked for a whole Command. Within a Model, what one Actor supplies is decided first. Until then, the origin is unknown for another Actor who doesn't have the field, without a Gap of its own, because the first answer may settle both.
- IDs refer to the same thing if they refer to the same aggregate or Entity, or if they identify the same in words, such as "Customer". Every ID says what it identifies, but only a few refer to an aggregate, so asking only about those would miss most of them.
- A dictated field of the Actor that no Model says at the moment rests. If the computed rule finds no match either, that is a Gap too. Otherwise a Take off in another Model would silently turn a value from the Actor into an entered one.
- A process-level Model has no such Gap, but it says "origin unknown" too.
- A Read Model shows the aggregate of the Component it belongs to. That is the one whose Domain Event was linked to it first. So the customer ID that finds "My Orders" is no question, also if a Domain Event of the Customer updates it too.
- The Actors of a Command or Read Model are those of every Model that shows the same original, across Bounded Contexts (#147). Each Model that hangs on a Wall counts, and the open one. Otherwise nobody would ask about the Support Agent who places an order in another Model than the Customer, and the customer ID would silently be an entered one.
- A decision counts in its own Model only and closes only the Gap there. Two Models may mean two different situations, and a Modeler sees only the one that is open.
- If the origin is unknown for an Actor in another Model, this Model has a Gap of its own at once. Nobody sees here that the other one asks, so a Model that waited would look finished. The Gap goes away if the answer there is that nothing comes from the Actor.
- So a change in one Model may open or close a Gap in another one. So may Take off, Hang back, Undo and erasing. Each Model that looks different then is drawn again.

There is a fourth Gap for a contradiction: a Modeler said that an Actor leaves out a field that the Command or the Lookup requires.

A Modeler can decide it for each Actor, for each Command or Read Model, and for each field: it is entered, it comes from this field of the Actor, or it is left out. That wins over what is computed.

It may be a field at any depth (#147):

- What is said about a group counts for everything inside. What is said about a single field inside wins over it, whichever was said first.
- In a list, one answer counts for every entry. An outermost list of IDs is never that of the Actor, as before.
- Two fields may hold the same Value Object, and its fields have the same IDs in both. So a dictated origin stores the fields that lead to the one it is about, and a change may name them: `recipient > customer ID`. The change schema keeps its shape.
- Every other origin is still said about the outermost fields only.

## What the fields of an Actor are

- They are fields as at other Elements, with the same changes, so the change schema gets no new shape ([ADR 0018](0018-the-change-schema-needs-a-claude-5-6-model.md)). The Actor owns them ([ADR 0013](0013-each-element-owns-its-fields.md)).
- They are never optional, also inside a group. Somebody who isn't logged in is an Actor of their own, e.g. a Visitor.
- An Actor without fields is normal, and no Gap. So nobody has to say that an Actor "carries no data", and such a change is refused. A field without a type is a Gap, as elsewhere.
- They are said once and hold in every Model of the Room that has an Actor with that name, across Bounded Contexts. Otherwise a Model where nobody repeated the sentence would silently take the ID from the input. They are changed where they were said. A Model that is taken off doesn't count, except the open one.
- Several Models add up. If two say two different types for one field, that is a Gap in each of them, and the field supplies no value in any Model. Then nobody knows where a field of that name comes from, whatever its type, and the panel and the adapter say so. A type that is still undecided is no different type.
- What another Model says is never stored here. A dictated origin may name such a field. It stays stored when that Model is taken off, erased or undone, and rests until a Model that counts says the field again. While it rests, the field is never entered because of that. If another Model says a field of the same name, it goes on with that one.

## Consequences

- A Command gets no field by itself. It shows the field where the domain needs it, because a Policy that issues the same Command has to supply it too. For a Policy, nobody is logged in, and its Commands are computed as before.
- One application has one adapter for each Actor and Command, and for each Actor and Read Model. If the Actor uses it in several exported Models, the first of these rules decides for each field, in whatever order the Models are:
    1. The origin is unknown if it is unknown in one of the Models, also if another one says that the field is entered. Otherwise the adapter would say so while the Gap is open.
    2. The origin is unknown if Modelers dictated two different ones, also if one said it about a group and the other one about a field inside. No Model has that Gap on its own, so it appears only in the export: the adapter has the mark, and a strict Blueprint stops and names each Model that says it.
    3. What is dictated wins over what is computed.
    4. The field comes from the Actor if one of the Models says so, because that mistake is visible.
- If an Actor leaves out a required field in one of these Models, the adapter always has that mark, whatever the others say.
- The answer to a Command may contain Read Models. The adapter with which the same Actor sees such a Read Model says where its inputs come from, and that holds for the answer too. So the adapter of the Command doesn't repeat it, and `about` says where to look.
- Who may do what stays a Business Rule: "Only the customer who placed the order may cancel it."
- How the application knows the Actor, e.g. from a session or a token, stays with the mapping rules.
- If "Customer" means two things in two Bounded Contexts, one of the Actors needs another name. An export already treats Actors with the same name as one.
- A Model whose Actors have no fields gives the same diagrams as before, and apart from `about` and `schemaVersion` the same Blueprint. With #140, `schemaVersion` stayed, because the Blueprint only got more properties. With #147 it is 6, because a field inside a group may now be one that isn't entered ([ADR 0017](0017-the-blueprint-is-a-format-of-its-own.md)).

## Considered Options

- **Take a match inside a group from the Actor without asking**, as for an outermost field. Rejected: a group is often about somebody else, such as a recipient, and then the customer would send the points to themselves.
- **A decision that counts in every Model with the same Command.** Rejected: it would change what other Models say without anybody seeing it there.
- **Leave it to the mapping rules.** Rejected: the Model needs no change, but the developer has to know which fields are meant, and forgetting one is a security hole.
- **Always take a match from the Actor, without asking.** Rejected: one question less for Change Address, but in Promote Employee the Managers would promote themselves.
- **Share the fields of an Actor only within a Bounded Context.** Rejected: it is stricter, but the sentence has to be repeated in each one, and forgetting it is a security hole.
- **An Origin for each field of a Command:** "the customer ID comes from the login". Rejected: it is precise, but repeated for every Command, and wrong once a second Actor or a Policy issues it.
- **A context around every Command that the Model doesn't show.** Rejected: it hides data that the domain uses, and a Command issued by a Policy has no such Actor.
