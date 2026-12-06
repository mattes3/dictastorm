# AGENTS.md

Dictastorm turns dictated Statements into an event storming Model, drawn with PlantUML. Bun + TypeScript, HTMX, the Anthropic TypeScript SDK.

## Read before changing code

- `GLOSSARY.md`: the domain language, every time. Use its terms exactly in identifiers, tests, UI text, comments and commits; each entry's _Avoid_ list names the words to replace.
- `ARCHITECTURE.md`: when deciding where code goes.
- `SPEC.md`: when changing behaviour. Its sections are cited in code comments (`SPEC §4.5`).
- `docs/adr/`: before reversing a design choice.

## Conventions the code won't tell you

- `model.ts`, `generator.ts`, `state.ts`, `responsibility.ts`, `summary.ts` stay pure, so they can be unit-tested. I/O lives in `app.ts`, `claude.ts`, `plantuml.ts`, `store.ts`, `server.ts`.
- Domain rules are enforced in `model.ts`, whatever Claude's instructions in `claude.ts` say. A new rule gets both, plus a test in `model.test.ts`.
- The generator is deterministic: the same Model gives byte-identical `.puml`. Its tests compare output strings.
- Before editing `claude.ts`, load the `claude-api` skill or read the current Anthropic SDK docs. The model and API parameters there were chosen deliberately (SPEC §5.5).
- A behaviour change updates `SPEC.md` in the same commit; a new term updates `GLOSSARY.md`; a decision between real alternatives gets an ADR.
- Write prose (docs, comments, commit bodies) in short, plain sentences and domain terms.

## Done means

`bun run check` passes (Biome format + lint with fixes, `tsc`, `bun test`). Commit messages follow Conventional Commits with a code-map scope, e.g. `feat(generator): …`, and say why in the body.
