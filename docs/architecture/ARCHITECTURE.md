# Architecture

Dictastorm is one Bun process. It serves an HTMX page, keeps one Model, and processes Statements one at a time. Domain terms are defined in [`GLOSSARY.md`](../../GLOSSARY.md). The original behaviour is specified in [`SPEC.md`](../outdated/SPEC.md); changes since then are tracked in GitHub issues.

## How a Statement becomes a diagram

```
page ──POST──▶ server ──▶ app (queue worker)
                            │ 1. claude:    Model + Statements ──▶ Claude ──▶ change list + summary
                            │ 2. model:     validate and apply the changes (one retry with the error)
                            │ 3. state:     record the Statement, its summary and an Undo snapshot
                            │ 4. generator: Model ──▶ .puml (same output for the same Model, every time)
                            ▼ 5. plantuml:  .puml ──▶ SVG from the PlantUML server
page ◀──HTMX polling── server
```

Claude never writes PlantUML. It returns structured changes, and our generator draws them ([ADR 0001](../adr/0001-claude-returns-structured-model-backend-generates-plantuml.md)). This keeps the styling consistent, means the diagram source is never broken, and makes Undo a snapshot restore.

## Modules

Pure (no I/O, unit-tested next to the file as `*.test.ts`):

- `src/model.ts`: the Model, the change operations and their validation against the domain rules (SPEC §4). The domain core: every rule about what a valid Model is lives here.
- `src/generator.ts`: Model → self-contained `.puml` for the Time-based View (boxes, System and Actor copies, colors) and the Responsibility-based View, and per View the aliases drawn for each Element, so the page can outline them ([ADR 0003](../adr/0003-outline-changed-elements-by-matching-plantuml-aliases-in-the-svg.md)).
- `src/responsibility.ts`: the Responsibility-based View's grouping by Component.
- `src/state.ts`: Statements, queue order, Undo snapshots, and which Elements the last processed Statement changed.
- `src/summary.ts`: the check on Claude's one-line summary.
- `src/page.tsx`: the page and its HTMX fragments as Hono JSX components, drawn from the State, the open View and the rendered diagram. It also gives the diagram key, a short hash of what the diagram area shows, so the server renders and sends the diagram only when it would look different. It also gives the `.puml` file that the download route serves: as an attachment for Download, or inline for Copy .puml.

With I/O, at the edges:

- `src/claude.ts`: the instructions and the Claude call (structured outputs, prompt caching, refusal fallbacks).
- `src/app.ts`: the queue worker that ties the steps above together.
- `src/plantuml.ts`: rendering on the PlantUML server, with a small cache.
- `src/store.ts`: JSON persistence of the State, written atomically.
- `src/server.tsx`: the HTTP routes, with Hono. It reads the request, renders the diagram and passes both to `page.tsx`.

Dependencies point inwards: the edge modules import the pure ones, and the pure ones import nothing with I/O. New domain rules go into `model.ts` with tests. New drawing goes into `generator.ts` with tests. Claude's instructions teach the same rules but don't replace them: `model.ts` checks every change Claude proposes.

## Frontend

Server-rendered HTML with HTMX, and only as much plain JS as needed. The markup is written as Hono JSX components, rendered on the server ([ADR 0002](../adr/0002-hono-serves-the-page-and-hono-jsx-writes-the-markup.md)). The browser gets no frontend framework, and the page has no build step of its own. Its one plain script, `src/page.client.js`, is served as is; it is checked by hand in the browser. `bun run build` puts htmx, that script and `GLOSSARY.md` into the bundle as text imports.
