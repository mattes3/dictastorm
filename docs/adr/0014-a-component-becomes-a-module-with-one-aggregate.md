# A Component becomes a module with one aggregate

On the DDD Layer, a Component becomes a module with an Application Service, exactly one aggregate and one repository. The Application Service has one operation per Command. A second aggregate means a second Component. If a Modeler says that a Component keeps no data, such as a price calculator, its module has no aggregate and no repository. We chose this so that each Component on the Event Storming Layer stays one unit that accepts or rejects a Command as a whole. Decided in #64.

_"Module" here means the inside of a Component or a Policy ([ADR 0027](0027-a-bounded-context-belongs-to-the-room.md))._

## Consequences

- An operation never has to say which kind of aggregate it works on. It may use several aggregates of that kind: "Transfer Money" calls "withdraw()" on one Account and "deposit()" on another. All of them are stored in one transaction (added in #65).
- The aggregate has operations. Modelers dictate them. Until they do, it has one computed operation per Command (added in #65).
- The aggregate hands its Domain Events to the Application Service, which publishes those that others need: a Read Model outside the module, a Policy, or something outside the application ([ADR 0022](0022-a-module-changes-only-its-own-data.md)). The aggregate doesn't know the event bus (added in #65, changed in #120).
- Modelers can dictate further services, and assign Commands to an Application Service of their own. All of them work on the same aggregate.
- A Policy becomes a module without an aggregate. A rule that needs a memory is modeled as a Component, so that it can be seen on the Event Storming Layer.
- A Model without Components has no modules, not even for its Policies, because it isn't design-level yet. If it is exported together with a Model that has a Component, its Policies become modules, because one export is one application ([ADR 0016](0016-one-export-is-one-application.md)) and #65 gives such a Policy adapters (added in #99).
- Allowing several aggregates per Component later would only add to this, and saved Models would stay valid. Components that were split because of this rule would stay split until a Modeler merges them.

## Considered Options

- **Several aggregates per Component.** Rejected for now: a Component could hide several units that accept or reject Commands on their own. In DDD, a module with several aggregates is common, so this is the first thing to relax if it gets in the way.
- **A Component is just an aggregate.** Rejected: a coding agent would have to invent the service and the repository.
