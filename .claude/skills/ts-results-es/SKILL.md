---
name: ts-results-es
description: >
  Railway-style error handling with `ts-results-es` in this codebase: `Result`,
  `AsyncResult`, `Option`, chains of `.andThen()` / `.map()` / `.mapErr()` /
  `.orElse()`, and error unions on `kind`. Use when writing or changing a
  function that can fail, a port or adapter, an application service, or code
  that handles an `Err`; when touching `try`/`catch`, `throw`, `null` returns or
  `Promise<Result>`; or when asked how to handle errors here.
---

# ts-results-es, railway style

`ts-results-es` gives TypeScript Rust's `Result<T, E>` and `Option<T>`. This codebase uses it in **railway** style: a value runs down the Ok track through one chain, an `Err` switches to the Err track and skips every later step, and the result is looked at once, at the **boundary**.

Which failures are `Result`s and which throw is decided in [ADR 0010](../../../docs/adr/0010-expected-failures-are-result-values.md). Read it before changing what a function returns.

## The rules

1. **Expected failures are `Err` values; bugs and broken infrastructure throw.** A failure a caller can act on (invalid changes, a refused API Key, a version conflict, not found, PlantUML failing to draw) is an `Err`. A bug, or Postgres, pg-boss or the network being down, throws, so the web adapter can report it and pg-boss can retry the job.
2. **Errors are plain objects in discriminated unions on `kind`.** `{ kind: "versionConflict" }`, `{ kind: "invalidRoomName", reason: "empty" }`. Each port names its own union. Errors are never strings and never `Error` subclasses.
3. **Synchronous code returns `Result`; asynchronous code returns `AsyncResult`.** The domain is pure and returns `Result`. Ports, adapters and application services return `AsyncResult<T, E>`, never `Promise<Result<T, E>>`.
4. **One chain per function.** Each step is an `.andThen()`, `.map()`, `.mapErr()` or `.orElse()`. The function returns the chain.
5. **Look inside a `Result` only at the boundary**: the Hono route handler, the pg-boss job handler, and tests. There you `await` the `AsyncResult` and branch on `isOk()` / `isErr()` or `switch` on `error.kind`.

Existing code that returns `Promise<Result>` or tests `isErr()` mid-function predates rule 3 and 4. When you touch such a function, convert it. When you only call it, wrap the call in `new AsyncResult(...)` and stay on the railway.

## Building blocks

```typescript
import { AsyncResult, Err, None, Ok, type Option, Result, Some } from "ts-results-es";

Ok(value);                       // Result<T, never>
Err({ kind: "notFound" });       // Result<never, { kind: "notFound" }>
Ok.EMPTY;                        // Result<void, never>
Ok(value).toAsyncResult();       // AsyncResult<T, never>: enter the railway from a plain value
new AsyncResult(promiseOfResult); // AsyncResult<T, E> from a Promise<Result<T, E>>
```

- `.map(f)`: `f` turns the Ok value into a new value. `f` may be async.
- `.andThen(f)`: `f` returns the next `Result`, `AsyncResult` or `Promise<Result>`. On an `AsyncResult` all three are lifted, so return `Ok(x)`, `Ok.EMPTY` or `Err(e)` directly.
- `.mapErr(f)`: `f` turns the error into another error.
- `.orElse(f)`: `f` turns an error into a new `Result`, to recover or retry.
- `result.value` and `result.error` compile only after `isOk()` / `isErr()` narrows the `Result`.

## Error unions grow along the chain

`.andThen()` widens the error type: a chain over steps that fail with `A` and with `B` fails with `A | B`. Let the union grow, and handle it once at the boundary with an exhaustive `switch` on `kind`:

```typescript
type NotFound = { kind: "notFound" };
type VersionConflict = { kind: "versionConflict" };
type InvalidChange = { kind: "invalidChange"; reason: string };

function rename(ref: ModelRef, name: string): AsyncResult<StoredModel, NotFound | InvalidChange | VersionConflict> {
    return models
        .find(ref) // AsyncResult<StoredModel, NotFound>
        .andThen((stored) =>
            renameModel(stored.model, name) // Result<Model, InvalidChange>
                .toAsyncResult()
                .andThen((model) => models.save(ref, model, stored.version)), // AsyncResult<StoredModel, VersionConflict>
        );
}

// At the boundary:
const result = await rename(ref, name);
if (result.isOk()) return c.text("renamed");
switch (result.error.kind) {
    case "notFound":
        return c.notFound();
    case "invalidChange":
        return c.text(result.error.reason, 422);
    case "versionConflict":
        return c.text("Someone else changed this Model, try again", 409);
    default:
        return result.error satisfies never;
}
```

`.mapErr()` belongs where one port's errors are translated into another's, for example in the Claude adapter, where an HTTP status becomes a `ProposeError` kind. It does not belong on every step, and it never turns an error into a string.

## Recovering and retrying with `.orElse()`

`.orElse()` reads `error.kind`, handles the kinds it can, and passes the rest on with `Err(error)`:

```typescript
function change(ref: ModelRef, attempt = 1): AsyncResult<StoredModel, ModelError> {
    return transactions
        .run((tx) => applyAndSave(tx, ref))
        .orElse((error) =>
            error.kind === "versionConflict" && attempt < 3 ? change(ref, attempt + 1) : Err(error),
        );
}
```

## Guards inside a chain

A step that has nothing to do returns `Ok.EMPTY` or `Ok(value)`. Put the guard before an expensive step, such as opening a transaction, by entering the railway with `Ok(x).toAsyncResult()` first:

```typescript
return Ok(statements)
    .toAsyncResult()
    .andThen((pending) => (pending.length === 0 ? Ok.EMPTY : transactions.run((tx) => settle(tx, pending))));
```

## Adapters: turning a library into an `AsyncResult`

An adapter is the one place where a third-party call is wrapped. It sorts what the library throws into the port's error kinds and lets everything else throw on, per ADR 0010:

```typescript
function render(puml: string): AsyncResult<string, RenderError> {
    return new AsyncResult(
        plantuml(puml).then(
            (svg) => Ok(svg),
            (thrown: unknown) => {
                if (thrown instanceof PlantUmlSyntaxError) {
                    return Err({ kind: "renderFailed" as const, message: thrown.message });
                }
                throw thrown; // infrastructure: not ours to handle
            },
        ),
    );
}
```

`Bun.sql` rolls a transaction back only when its callback throws. So the Postgres adapter throws an `Err` as a private exception inside the transaction and turns it back into the same `Err` outside. That is the one `throw` of an expected failure, and it stays inside the adapter.

## Combining

Synchronous: `Result.all([r1, r2])` gives `Ok([v1, v2])` or the first `Err`. `Result.any([r1, r2])` gives the first `Ok`, or `Err([e1, e2])`. Both take an array.

Asynchronous fan-out, all must succeed. An `AsyncResult` is thenable, so `Promise.all` awaits it directly:

```typescript
new AsyncResult(Promise.all(walls.map((wall) => drawWall(wall))).then((results) => Result.all(results)));
```

## Option

`Option<T>` is `Some(value)` or `None`. Return it from new code where a value may be absent and absence is not a failure. Where absence is a failure, turn it into an `Err` on the railway:

```typescript
rooms.find(id).andThen((room) => room.toResult({ kind: "notFound" as const }));
```

`.map()`, `.andThen()` and `isSome()` / `isNone()` work on `Option` as on `Result`. `option.toResult(error)` and `result.toOption()` convert between them.

## Getting a value out

At the boundary, branch on `isOk()` / `isErr()` as shown above. `.unwrapOr(fallback)` and `.unwrapOrElse(f)` fit a boundary with a sensible default.

`.unwrap()` and `.expect(msg)` throw on `Err`, which turns an expected failure into a crash. Use them in tests, where a crash fails the test with the error in view.

## Style

Code here is formatted by Biome: double quotes, 4-space indents, semicolons. `bun run check` applies it.
