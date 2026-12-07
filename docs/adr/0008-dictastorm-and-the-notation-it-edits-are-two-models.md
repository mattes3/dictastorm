# Dictastorm and the notation it edits are two models

Dictastorm is a tool for editing event storming Models, and it is built with Domain-Driven Design itself. So there are two models: Dictastorm's own (Rooms, Walls, Models, Statements, and the code's repositories and application services), and the event storming notation it edits (Elements, Links, and the Element kinds Domain Event, Command, Policy, Read Model, Component and so on). The two share archetype words but not their meaning. We keep them apart instead of banning the shared words: `GLOSSARY.md` has one part per model, Dictastorm's design uses DDD words such as event, command, entity and aggregate in their usual sense, and an Element kind is named in full where a sentence could mean either ("a Command Element"). Decided in #20.

## Consequences

- The notation's _Avoid_ lists apply to its Element kinds only. A dictated "aggregate" still means a Component; that rule is about reading Statements and lives in Claude's instructions and `model.ts`.
- This supersedes the naming rule in [ADR 0006](0006-stateless-server-all-state-in-postgres.md) that pg-boss events are never named `Event` in code. The publishing port is `EventBus`, with `fireStatementDictated`, `fireStatementRetried` and `fireStatementRemoved` ([ADR 0007](0007-ports-and-adapters.md)).
- In code, Element kinds are values of type `ElementKind` (`"command"`, `"domain_event"`), never type or module names, so the two models rarely meet in one identifier.

## Considered Options

- **Ban the notation's words from Dictastorm's design**, as the glossary and ADR 0006 did. Rejected: a DDD codebase without events, commands or aggregates needs invented words, and every new agent would fight them.
- **Two glossary files with a `GLOSSARY-MAP.md`.** Rejected: both models live in one source tree, and one file shows the boundary at a glance.
