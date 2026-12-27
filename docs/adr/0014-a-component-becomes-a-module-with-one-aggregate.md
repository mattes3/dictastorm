# A Component becomes a module with one aggregate

On the DDD Layer, a Component becomes a module with an Application Service, exactly one aggregate and one repository. The Application Service has one operation per Command. A second aggregate means a second Component. If a Modeler says that a Component keeps no data, such as a price calculator, its module has no aggregate and no repository. We chose this so that each Component on the Event Storming Layer stays one unit that accepts or rejects a Command as a whole. Decided in #64.

## Consequences

- An operation never has to say which aggregate it works on.
- Modelers can dictate further services, and assign Commands to an Application Service of their own. All of them work on the same aggregate.
- A Policy becomes a module without an aggregate. A rule that needs a memory is modeled as a Component, so that it can be seen on the Event Storming Layer.
- Allowing several aggregates per Component later would only add to this, and saved Models would stay valid. Components that were split because of this rule would stay split until a Modeler merges them.

## Considered Options

- **Several aggregates per Component.** Rejected for now: a Component could hide several units that accept or reject Commands on their own. In DDD, a module with several aggregates is common, so this is the first thing to relax if it gets in the way.
- **A Component is just an aggregate.** Rejected: a coding agent would have to invent the service and the repository.
