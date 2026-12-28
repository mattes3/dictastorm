# Ports and adapters, with application services that own transactions

Dictastorm's code is laid out by Domain-Driven Design and hexagonal architecture ("ports and adapters"), replacing "pure modules with I/O at the edges". The domain holds the pure rules and the repository ports. The application holds the application services, which are the inbound ports, and the outbound ports for publishing, Claude and PlantUML. Adapters implement the ports for Postgres, pg-boss, Claude, PlantUML and Hono. `main.ts` wires them together. We chose this because stateless processes ([ADR 0006](0006-stateless-server-all-state-in-postgres.md)) put a database, a job queue and transactions behind every change, and ports let the application services be tested with in-memory fakes instead. Decided in #20.

## Layers

- `src/domain/`: `model`, `state`, `room`, `summary`, `generator`, `responsibility`, all pure, and the ports `ModelRepository`, `RoomRepository` and `ApiKeyRepository`. IDs and the time come in as arguments: the domain makes no random IDs and never calls `Date.now()`. It may compute a hash with `node:crypto`, because the same input always gives the same hash.
- `src/application/`: `ModelService` and `RoomService`, and the outbound ports `Transactions`, `EventBus`, `ChangeProposer` and `DiagramRenderer`.
- `src/adapters/`: `postgres/`, `pgboss/`, `claude/`, `plantuml/`, `web/`. Pages (`page.tsx`, `wall.tsx`) are part of the web adapter. They stay pure and unit-tested.
- `src/main.ts`: the composition root. Every process runs the migrations, starts pg-boss, registers the "process Model" handler and the daily schedule, and serves HTTP. Nothing starts on import.

Functional style: the domain is immutable data and pure functions. Ports are TypeScript interfaces. An application service is a factory function that takes its ports and returns plain functions. There are no classes and no DI container.

## Transactions belong to application services

An application service opens a transaction with `Transactions.run(({ models, rooms, apiKeys, eventBus }) => …)`, calls the pure functions and the repositories, and closes it. Repositories assume a transaction is open. They never open one and never publish. `Transactions.read` hands out read-only repositories without a transaction, for GET requests.

The application service publishes ADR 0006's pg-boss events through `EventBus` (`fireStatementDictated`, `fireStatementRetried`, `fireStatementRemoved`). Each is published inside the open transaction, through pg-boss's per-call `db` option. A version conflict reported by `ModelRepository.save` rolls back the whole transaction, its pg-boss event included. The service then reads again and decides again, up to 3 times.

`ModelService.processModel` starts with `requeueInterrupted`, which is safe because `stately` runs one job per Model. Each Statement then takes two short transactions with Claude between them, never inside one. The job fires nothing itself: it loops over `nextToProcess`.

## Naming

The word `EventBus` is allowed next to the Domain Event Element kind by [ADR 0008](0008-dictastorm-and-the-notation-it-edits-are-two-models.md). We say "application service" and call its functions operations, not "use cases".

## To verify while building

- `fromBunSql(tx)` works on an open `Bun.sql` transaction. If it doesn't, write a small wrapper that copies its array expansion, result flattening, and `errno` to `err.code`.
- A rolled-back transaction leaves no pg-boss job behind.
- Publishing into a taken `stately` slot returns `null` and does not abort the transaction.

## Considered Options

- **Repositories that publish**, deciding from the saved State whether there is work. Rejected: a repository only stores, and the application decides what happens.
- **The open transaction kept in `AsyncLocalStorage`.** Rejected: a forgotten `run` would write outside any transaction without notice.
- **A transaction handle passed to every repository method.** Rejected: noisy, and it leaks a handle type into the domain's ports.
- **Separate web and worker processes (`ROLE=web|worker`).** Rejected for tens of Rooms. One kind of process is simpler to run.
