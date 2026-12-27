# Mapping rules

How to turn the Blueprint into code. The Blueprint says what to build. These rules say how it looks in this project.

## Platform

- TypeScript (strict) on Bun. For a web application: Hono, JSON in and out. For a CLI: one executable, `bun run src/main.ts <command>`, JSON on stdin and stdout.
- Database: SQLite through `bun:sqlite`. An aggregate is stored as one JSON document per row, and so is a Read Model.
- Messaging and other Systems: write each message as a line of JSON to a file in `outbox/`.
- No packages besides Hono, TypeScript and the Bun types.

## Elements

- A module becomes a folder in `src/modules/` with `application/` and `domain/` inside. `domain/` imports nothing from `application/` or from adapters. Adapters live in `src/adapters/`.
- A Value Object, a Command, a Domain Event and a Read Model become immutable objects.
- An Entity and an aggregate become classes with a strongly typed ID that isn't a plain string.
- A repository and a Gateway become interfaces, implemented in `src/adapters/`.
- An amount of money is a whole number of cents and a currency code.

## Errors

- What can be rejected returns `Result<T, Rejection>`. It never throws. Exceptions are for technical errors only.
- An operation of an aggregate returns `Result<{ value, events }, Rejection>`.

## What is unknown

- "steps not described" becomes a function with the full signature whose body throws `new NotDescribed("<operation>")`. If the rest of the Blueprint leaves only one sensible body, write that instead and put `// NOT DESCRIBED:` above it.
- For a gap or a Hot Spot, don't choose an answer. Put the question into `QUESTIONS.md` with the ID of the Element it stands at, and mark the place in the code with `// GAP:` and that ID.

## Done

- `bunx tsc --noEmit` passes, and `bun test` passes with a test for each described operation and each adapter.
