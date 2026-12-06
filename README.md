# Voice-Based Process Modeler

Dictate one Statement at a time; each one updates a process-level event storming Model, drawn as a PlantUML diagram right below the field. Download the `.puml` when you're done. See `SPEC.md`, `GLOSSARY.md` and `docs/adr/`.

## Run

```sh
cp .env.example .env      # then put your ANTHROPIC_API_KEY in it
bun install
bun run build             # bundles everything into dist/server.js
docker compose up
```

Open <http://localhost:3000>. The port is bound to `127.0.0.1` only. State lives in the `data` Docker volume.

There is no Dockerfile: the stock `oven/bun` image runs `dist/server.js`, a single self-contained bundle (dependencies, the glossary and htmx included), so the container needs no `bun install`. After changing the code, run `bun run build` and `docker compose restart`.

Without Docker: `bun install`, then `ANTHROPIC_API_KEY=… bun start` (state goes to `./data`). For development, `bun run dev` serves on port 3001, next to the container on 3000, and restarts on every code change.

## Develop

```sh
bun test          # unit tests: applying changes, the generator, the State, the summary check
bun run typecheck
```

## Code map

- `src/model.ts`: the Model, the change operations and their validation against the domain rules.
- `src/generator.ts`: Model → self-contained `.puml` (boxes, System and Actor copies, colors).
- `src/claude.ts`: the instructions and the Claude call (structured outputs, prompt caching, refusal fallbacks).
- `src/summary.ts`: the check on Claude's one-line summary.
- `src/responsibility.ts`: the Responsibility-based View's grouping by Component; `generateResponsibilityPuml` in `src/generator.ts` draws it.
- `src/state.ts`: Statements, queue order, Undo snapshots (pure functions).
- `src/app.ts`: the queue worker: Claude → validate (one retry) → apply → render.
- `src/plantuml.ts`, `src/store.ts`, `src/server.ts`: PlantUML server, JSON persistence, HTTP + HTMX page.
