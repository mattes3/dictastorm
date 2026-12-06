# Architecture

Dictastorm is one Bun process. It serves an HTMX page, keeps one Model, and processes Statements one at a time. Domain terms are defined in [`GLOSSARY.md`](../../GLOSSARY.md). The original behaviour is specified in [`SPEC.md`](../outdated/SPEC.md); changes since then are tracked in GitHub issues.

## Context

The modeler dictates Statements in the browser. Dictastorm sends them to Claude, which proposes changes to the Model, and sends the `.puml` to a PlantUML server, which draws it.

```mermaid
C4Context
    title Dictastorm in its context
    Person(modeler, "Modeler", "Dictates Statements and reads the Model")
    System(dictastorm, "Dictastorm", "Turns Statements into an event storming Model")
    System_Ext(claude, "Claude API", "Anthropic")
    System_Ext(plantuml, "PlantUML server", "Renders .puml as SVG")

    Rel(modeler, dictastorm, "Statements, Undo, Download", "HTTPS")
    Rel(dictastorm, claude, "Model + Statements", "HTTPS")
    Rel(dictastorm, plantuml, ".puml", "HTTP")
```

## Containers

```mermaid
C4Container
    title Dictastorm containers
    Person(modeler, "Modeler")
    System_Ext(claude, "Claude API")
    System_Ext(plantuml, "PlantUML server", "Docker image plantuml/plantuml-server")

    System_Boundary(dictastorm, "Dictastorm") {
        Container(browser, "Page", "HTML, HTMX, page.client.js", "Shows the Model and the Statements")
        Container(server, "Bun process", "Bun, TypeScript, Hono", "Serves the page and processes Statements one at a time")
        ContainerDb(file, "State file", "JSON in DATA_DIR/state.json", "Statements, Model and Undo snapshots")
    }

    Rel(modeler, browser, "Dictates, clicks")
    Rel(browser, server, "POST, HTMX polling", "HTTP")
    Rel(server, file, "Reads, writes atomically")
    Rel(server, claude, "Proposes changes", "Anthropic SDK")
    Rel(server, plantuml, "Renders SVG", "HTTP")
```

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

The diagram shows the modules inside the Bun process. C4 calls them components; here they are modules, not the Component Element kind of the Model. Only the main dependencies are drawn.

```mermaid
C4Component
    title Modules of the Bun process
    System_Ext(claude, "Claude API")
    System_Ext(plantuml, "PlantUML server")
    ContainerDb(file, "State file", "JSON")

    Container_Boundary(edge, "With I/O") {
        Component(server, "server.tsx", "Hono", "HTTP routes")
        Component(app, "app.ts", "", "Queue worker")
        Component(claudeTs, "claude.ts", "Anthropic SDK", "Instructions and the Claude call")
        Component(plantumlTs, "plantuml.ts", "", "Rendering, with a cache")
        Component(store, "store.ts", "", "JSON persistence")
    }

    Container_Boundary(pure, "Pure") {
        Component(page, "page.tsx", "Hono JSX", "Page and HTMX fragments")
        Component(model, "model.ts", "", "Model, changes, domain rules")
        Component(state, "state.ts", "", "Statements, queue, Undo")
        Component(generator, "generator.ts", "", "Model to .puml")
        Component(responsibility, "responsibility.ts", "", "Grouping by Component")
        Component(summary, "summary.ts", "", "Summary check")
    }

    Rel(server, app, "Queues Statements")
    Rel(server, page, "Renders")
    Rel(app, claudeTs, "Asks for changes")
    Rel(app, model, "Applies changes")
    Rel(app, state, "Records")
    Rel(app, summary, "Checks summary")
    Rel(app, generator, "Generates .puml")
    Rel(app, plantumlTs, "Renders")
    Rel(app, store, "Saves")
    Rel(page, generator, "Uses")
    Rel(generator, responsibility, "Uses")
    Rel(claudeTs, claude, "Messages API")
    Rel(plantumlTs, plantuml, "HTTP")
    Rel(store, file, "Writes")
```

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
