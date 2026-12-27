# Expected failures are `Result` values; bugs and broken infrastructure throw

A failure that a caller can do something about is returned, not thrown. Functions and ports return `Result<T, E>` from `ts-results-es`, as in Rust. A caller then sees every failure in the type, and `tsc` checks that each one is handled. Bugs and broken infrastructure still throw, like a panic in Rust. Decided in #31.

## What is a `Result`

- Invalid changes from Claude (today's `ValidationError`) and the one retry with the error.
- Every failure of the Claude call, sorted by the Claude adapter into a kind: `noApiKey`, `apiKeyRefused`, `outOfCredit`, `claudeBusy` or `statement`. HTTP status codes never leave the adapter.
- An API Key that fails its check.
- PlantUML failing to draw.
- A version conflict when a Model is saved.
- A Room, Wall or Model that is not found.

## What throws

- Bugs: an impossible state, a property read on `undefined`.
- Postgres, pg-boss or the network being down.

These are exceptions because almost no caller can do anything with them. They reach the web adapter, which logs them and answers with one message in the status line: Dictastorm can't reach its database right now, try again in a moment. In a job, pg-boss sees the exception and retries the job. pg-boss retries only a handler that throws. A handler that returns an `Err` counts as completed, so a database failure returned as an `Err` would leave a Statement `processing` with no job to finish it.

## Error values

Errors are plain objects in discriminated unions on `kind`, such as `{ kind: "versionConflict" }` or `{ kind: "invalidChange", change, reason }`. They are not `Error` subclasses. Each port names its own error union, so a `switch` on `kind` is checked for exhaustiveness.

## Transactions

The callback of `Transactions.run` returns a `Result`. An `Err` rolls the transaction back, its events included. `Bun.sql` rolls back only when the callback throws, so the Postgres adapter throws the `Err` as a private exception inside the transaction and turns it back into the same `Err` outside. A version conflict is such an `Err`, and the service reruns up to 3 times. The "process Model" job has no such conflicts ([ADR 0019](0019-the-process-model-job-holds-the-model-while-it-writes.md)).

## Considered Options

- **Throw and catch, as the code does today.** Rejected: which failures a function has is not in its type, and a missed `catch` is found only at run time.
- **Everything a `Result`, infrastructure included.** Rejected: every port's error union would carry `databaseUnavailable`, which no caller can handle, and the job handler would have to throw it again so pg-boss retries. Bugs throw anyway.
