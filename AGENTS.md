# AGENTS.md

Dictastorm turns dictated Statements into an event storming Model, drawn with PlantUML and exported as a Blueprint for coding agents. Bun + TypeScript, Hono with Hono JSX, HTMX, the Anthropic TypeScript SDK.

## Read before changing code

- `GLOSSARY.md`: the domain language, every time. Use its terms exactly in identifiers, tests, UI text, comments and commits; each entry's _Avoid_ list names the words to replace.
- The GitHub issue you're working on: it says what to change and why.
- `docs/architecture/ARCHITECTURE.md`: when deciding where code goes.
- `docs/outdated/SPEC.md`: the original spec, frozen. Read it to learn why existing behaviour is the way it is; code comments cite its sections (`SPEC §4.5`). Changes since then are described in GitHub issues, not in the spec.
- `docs/adr/`: before reversing a design choice.

## Conventions the code won't tell you

- Ports and adapters ([ADR 0007](docs/adr/0007-ports-and-adapters.md)). Everything in `src/domain/` stays pure, and so does every `.tsx` in `src/adapters/web/` except `app.tsx`, so they can be unit-tested. I/O lives in `src/adapters/`. Application services open transactions; repositories never do, and never publish.
- Domain rules are enforced in `src/domain/`, each in the module that owns it. `docs/architecture/ARCHITECTURE.md` says which one that is. `applyChanges` in `model.ts` is the only way to change a Model, except for a typed Title (`typeTitle`) and the Hot Spots of Agent Questions (`withHotSpot`, `withoutHotSpots`, `withHotSpotsKept`), all next to it, whatever Claude's instructions in the Claude adapter say. A new Model rule gets both, plus a test next to its module.
- The generator is deterministic: the same Model gives byte-identical `.puml`. Its tests compare output strings.
- Before editing `claude.ts`, load the `claude-api` skill or read the current Anthropic SDK docs. The model and API parameters there were chosen deliberately (`docs/outdated/SPEC.md` §5.5).
- `GLOSSARY.md` is part of Claude's instructions: `claude.ts` puts the whole file into them. Changing it can change what a Statement does.
- What Modelers can see, press or dictate is described in `HOWTOUSE.md`. A change to it updates that file in the same commit.
- What whoever runs an installation can set, see or do is described in `docs/HOSTING.md`: settings, the admin pages, stored data, the server log. A change to it updates that file in the same commit, not the README.
- A new or changed term updates `GLOSSARY.md`, a decision between real alternatives gets an ADR, and a change in module layout updates `ARCHITECTURE.md`, each in the same commit. `docs/outdated/SPEC.md` stays as it is.
- Write prose (docs, comments, commit bodies) in short, plain sentences and domain terms.

## Done means

`bun run check` passes (Biome format + lint with fixes, `tsc`, `bun test`). Commit messages follow Conventional Commits with a code-map scope, e.g. `feat(generator): …`, and say why in the body; the pull request names the issue it closes (`Closes #12`).

## Agent skills

### Issue tracker

Issues live in GitHub Issues for `mattes3/dictastorm`, used through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
