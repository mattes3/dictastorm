# Architecture

Dictastorm is one Bun process. It serves an HTMX page, keeps one Model, and processes Statements one at a time. Domain terms are defined in [`GLOSSARY.md`](../../GLOSSARY.md). The original behaviour is specified in [`SPEC.md`](../outdated/SPEC.md); changes since then are tracked in GitHub issues.

## Context

The modeler dictates Statements in the browser. Dictastorm sends them to Claude, which proposes changes to the Model, and sends the `.puml` to a PlantUML server, which draws it.

```mermaid
flowchart LR
    modeler(["<b>Modeler</b><br/>[Person]<br/>Dictates Statements and reads the Model"])
    dictastorm["<b>Dictastorm</b><br/>[Software System]<br/>Turns Statements into an event storming Model"]
    claude["<b>Claude API</b><br/>[External System]<br/>Proposes changes to the Model"]
    plantuml["<b>PlantUML server</b><br/>[External System]<br/>Renders .puml as SVG"]

    modeler -- "Statements, Undo, Download<br/>[HTTPS]" --> dictastorm
    dictastorm -- "Model + Statements<br/>[HTTPS]" --> claude
    dictastorm -- ".puml<br/>[HTTP]" --> plantuml

    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef external fill:#8a8a8a,stroke:#6b6b6b,color:#fff
    classDef pure fill:#85bbf0,stroke:#5d82a8,color:#000
    class modeler person
    class dictastorm system
    class claude,plantuml external
```

## Containers

```mermaid
flowchart LR
    modeler(["<b>Modeler</b><br/>[Person]"])
    claude["<b>Claude API</b><br/>[External System]"]
    plantuml["<b>PlantUML server</b><br/>[External System]<br/>plantuml/plantuml-server"]

    subgraph dictastorm["Dictastorm"]
        browser["<b>Page</b><br/>[HTML, HTMX, page.client.js]<br/>Shows the Model and the Statements"]
        server["<b>Bun process</b><br/>[Bun, TypeScript, Hono]<br/>Serves the page and processes Statements one at a time"]
        file[("<b>State file</b><br/>[JSON in DATA_DIR/state.json]<br/>Statements, Model and Undo snapshots")]
    end

    modeler -- "Dictates, clicks" --> browser
    browser -- "POST, HTMX polling<br/>[HTTP]" --> server
    server -- "Reads, writes atomically" --> file
    server -- "Proposes changes<br/>[Anthropic SDK]" --> claude
    server -- "Renders SVG<br/>[HTTP]" --> plantuml

    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef external fill:#8a8a8a,stroke:#6b6b6b,color:#fff
    classDef pure fill:#85bbf0,stroke:#5d82a8,color:#000
    class modeler person
    class browser,server,file system
    class claude,plantuml external
    style dictastorm fill:none,stroke:#888,stroke-dasharray:5 5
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

The diagram shows the modules inside the Bun process, in the style of a C4 component diagram. Here they are called modules, so they are not mistaken for the Component Element kind of the Model. Only the main dependencies are drawn.

```mermaid
flowchart TB
    subgraph io["With I/O"]
        server["<b>server.tsx</b><br/>HTTP routes"]
        app["<b>app.ts</b><br/>Queue worker"]
        claudeTs["<b>claude.ts</b><br/>The Claude call"]
        plantumlTs["<b>plantuml.ts</b><br/>Rendering, with a cache"]
        store["<b>store.ts</b><br/>JSON persistence"]
    end

    subgraph pure["Pure"]
        page["<b>page.tsx</b><br/>Page and HTMX fragments"]
        model["<b>model.ts</b><br/>Model, changes, domain rules"]
        state["<b>state.ts</b><br/>Statements, queue, Undo"]
        summary["<b>summary.ts</b><br/>Summary check"]
        generator["<b>generator.ts</b><br/>Model to .puml"]
        responsibility["<b>responsibility.ts</b><br/>Grouping by Component"]
    end

    claude["<b>Claude API</b>"]
    plantuml["<b>PlantUML server</b>"]
    file[("<b>State file</b>")]

    server -- "queues Statements" --> app
    server -- "renders" --> page
    app -- "asks for changes" --> claudeTs
    app -- "applies changes" --> model
    app -- "records" --> state
    app -- "checks summary" --> summary
    app -- "generates .puml" --> generator
    app -- "renders" --> plantumlTs
    app -- "saves" --> store
    page --> generator
    generator --> responsibility
    claudeTs --> claude
    plantumlTs --> plantuml
    store --> file

    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef external fill:#8a8a8a,stroke:#6b6b6b,color:#fff
    classDef pure fill:#85bbf0,stroke:#5d82a8,color:#000
    class server,app,claudeTs,plantumlTs,store system
    class page,model,state,summary,generator,responsibility pure
    class claude,plantuml,file external
    style io fill:none,stroke:#888,stroke-dasharray:5 5
    style pure fill:none,stroke:#888,stroke-dasharray:5 5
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
