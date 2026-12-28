# Stateless server: all state in Postgres, Models processed through pg-boss

Any number of Bun processes may serve any request. No process keeps state of its own. Rooms, Walls, Models, Statements and API Keys live in Postgres. pg-boss, a job queue that keeps its jobs in the same database, decides which process works on which Model. This replaces the files under `DATA_DIR` and supersedes [ADR 0005](0005-a-rooms-api-key-is-kept-in-plain-text-in-a-file-of-its-own.md). Decided in #28.

## Schema

- `rooms`: name, `next_wall`, `next_model`, `api_key_hint`, and when the API Key was deleted after 30 days without use.
- `walls`: per Room, number, name and order.
- `models`: per Room, number, Wall, position, when it was taken off its Wall, the Model as `jsonb`, and a `version`.
- `statements`: one row per Statement, in order: text, Modeler, status, summary, error, and `model_before` as `jsonb`.
- `api_keys`: one row per Room, holding the API Key in plain text and when it was last used.

`state.ts` stays pure. The store loads a State from these rows and writes back what a `state.ts` function changed.

## The API Key

The API Key keeps its own table, so reading a Room never reads the key. Only pasting or checking it, and the worker that calls Claude, read `api_keys`. The hint is kept in `rooms`. The reasons in ADR 0005 carry over: the key is kept apart from the Room, it is not encrypted, and it is deleted after 30 days without use. The README warns that the database and its backups hold API Keys.

## No lost updates, no locks

Every change to a Model is a write with `WHERE version = $seen` that raises `version`. If another write came first, the request reads again and decides again. No row lock is held, and the Claude call is never inside a transaction. The worker writes Claude's result only if the Statement is still `processing` and the version has not changed. A Statement dictated meanwhile is not a reason to drop the result, but an Undo or a Remove is.

_The rule that no row lock is held is superseded for the "process Model" job by [ADR 0019](0019-the-process-model-job-holds-the-model-while-it-writes.md). The Claude call is still never inside a transaction._

_It is also superseded for closing, reopening and erasing, and for every change that needs its Room to stay open meanwhile, by [ADR 0021](0021-row-locks-keep-a-closed-or-erased-room-from-changing.md). The version check stays._

## Processing through pg-boss

Dictating, retrying and removing a Statement each publish a pg-boss event (`statementDictated`, `statementRetried`, `statementRemoved`) carrying the Room and the Model. Each is published inside the transaction that changes the Statements, with `singletonKey = <room>/<model>`. One queue, "process Model", subscribes to all three. It has policy `stately`, so each Model has at most one job waiting and one running. The job works through the Model's queue as `kick()` does today, using `nextToProcess`.

A failed Statement still stops the queue through `state.ts`'s rule. Its job completes normally. pg-boss retries a job only when a process crashes, and heartbeats every 30 s notice the crash. Delivery is at least once, so a Statement that is already `done` is skipped. LISTEN/NOTIFY is on, so a dictated Statement is picked up in milliseconds.

In prose these are always "pg-boss events". _The rule that code never names them `Event` is superseded by [ADR 0008](0008-dictastorm-and-the-notation-it-edits-are-two-models.md): they are published through `EventBus` ([ADR 0007](0007-ports-and-adapters.md)). The rule for prose went with it: they are simply events, and pg-boss is named only where the mechanism matters (decided in #30)._

## Jobs that run once

- **Deleting API Keys unused for 30 days**: a daily pg-boss schedule, which pg-boss sends once across all processes.
- **Moving `state.json`**: a step on start-up, under `pg_advisory_xact_lock`, with a marker row. Only a process that sees the file can do it.

## Running Postgres

- **Database**: `postgres:19`. Its volume is mounted at `/var/lib/postgresql`, the layout used since version 18. A volume at the old `.../data` path does not keep its data when the container is re-created.
- **Driver**: `Bun.sql`, shared with pg-boss through `fromBunSql`.
- **Migrations**: our tables are created by numbered plain `.sql` migrations. pg-boss migrates its own `pgboss` schema.
- **Tests**: CI runs a Postgres service container. Store tests fail without `DATABASE_URL`, so `bun run check` means the same thing everywhere.

## To verify while building

- `stately` never starts the waiting job while another job for the same Model is running. If it does, fall back to `key_strict_fifo` with one job per Model.
- Publishing into a `stately` slot that is already taken is not reported as an error.

## Considered Options

- **One process with State in memory and files under `DATA_DIR`**, as decided in #18 and ADR 0005. Rejected: only one process could serve a Room.
- **Row locks** (`SELECT … FOR UPDATE`) for each change. Rejected in favour of a version check: the effect is the same, and no lock is held.
- **A lease we write ourselves** for claiming a Statement (token, expiry, renewal and a sweep for crashed processes). Rejected: pg-boss's heartbeats and retries do the same, already tested.
- **Event sourcing, or CQRS**: an append-only log of events per Model, with a separate read side. Rejected: once pg-boss handles the coordination, a version check covers the rest. The read side would have the same shape as the State and might lag behind it. Undo would have to change meaning.
- **One pg-boss job per Statement with `key_strict_fifo`.** Rejected: the queue would exist twice, in the Statements' status and in pg-boss's job states, and Retry and Remove would have to keep both in step. With one job per Model, the queue's rules stay in `state.ts`.
- **One JSON document per Model**, holding the whole State. Rejected: every change, and every poll, would rewrite or read all the Undo snapshots.
