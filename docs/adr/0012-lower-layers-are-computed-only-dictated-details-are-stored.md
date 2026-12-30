# The lower Layers are computed; the Model stores only dictated details

A Model has three Layers: the Event Storming Layer, the DDD Layer and the Platform Layer. Much of a lower Layer is already implied by the one above it: a Component implies a module, and a Command implies an operation. Dictastorm computes this implied part each time from the Event Storming Layer, with a pure function, and never stores it. The Model stores only what Modelers dictate on the DDD Layer and the upper Layer can't know, such as the Value Object "Line Item". Each of these DDD Elements names the Component, Policy or Read Model it belongs to by ID (Read Model added in #63). In the same way, a Read Model can have details about how it is looked up and the steps of its Projections, and a Domain Event can have its origin (added in #65). The Platform Layer is computed entirely. We chose this so that the Layers can't contradict each other. Decided in #62.

_"Module" here means the inside of a Component or a Policy ([ADR 0027](0027-a-bounded-context-belongs-to-the-room.md))._

## Consequences

- Modelers can't edit a computed part directly. To rename an operation, they rename its Command.
- Each Layer has a metamodel of its own, with its own kinds and rules. A Value Object is a kind of DDD Element, not a ninth kind of Event Storming Element.
- Dictated details survive when their Component is renamed. They are removed together with it, unless they are moved to another one first.
- Saved Models need no conversion. They have no dictated DDD Elements, and their implied part is computed like any other.
- Storing the computed part later stays possible: compute it once per saved Model. Going back would be harder, because edits to stored parts may not match what is computed.

## Considered Options

- **Transform once, then store and edit the result.** Rejected for now: Modelers could change everything on the lower Layer, but every later change above would need a merge, or would overwrite their edits.
- **Dictate the lower Layers completely.** Rejected: Modelers would repeat what the Event Storming Layer already says.
- **One metamodel for all Layers**, with Value Object and the others as further Element kinds. Rejected: the Link rules, Triggers and Outcomes don't apply to them, and "Domain Event" would mean two things.
