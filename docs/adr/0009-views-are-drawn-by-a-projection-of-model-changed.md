# Views are drawn by a projection of `modelChanged`, and pages read only the drawings

A Wall shows both Views of each of its Models in small, and the Model page shows one View in full. Both pages read the SVGs from a table, `drawings`. A projection of the `modelChanged` event fills that table. No GET request calls PlantUML, and the per-process cache in the PlantUML adapter goes away. We chose this because any number of stateless processes serve requests ([ADR 0006](0006-stateless-server-all-state-in-postgres.md)): a cache in each process misses on every process that hasn't drawn the Model yet, and a Wall of fifteen Models would need thirty renders on a cold process. Decided in #30.

## The event

`EventBus.fireModelChanged` publishes `modelChanged` with the Room and the Model, inside the transaction that changes the Model, as the other events are published ([ADR 0007](0007-ports-and-adapters.md)). Three changes fire it: a Statement is processed, Undo, and moving `state.json`. A failed Statement, Retry, Remove, New, renaming a Room or Wall, and taking a Model off its Wall do not fire it, because none of them changes what a View draws.

## The projection

A second pg-boss queue, "draw Model", subscribes to `modelChanged`. Like "process Model", it has policy `stately` and `singletonKey = <room>/<model>`, so a burst of changes leaves one job waiting. The job ignores the version in the event. It loads the Model as it is now, generates both Views' `.puml`, renders them through `DiagramRenderer`, and upserts one row per Model and View into `drawings`: Room, Model, View, `version`, `svg` and `error`. The upsert writes only when its `version` is newer than the row's, so at-least-once delivery and retries do no harm.

The job retries 3 times with backoff. When the last attempt fails, it writes `error` and the new `version` and keeps the last good `svg`. The next good drawing clears `error`. A View with nothing to draw (an empty Model, or a Model without Components for the Responsibility-based View) gets no `svg`; the pages show `diagramHint`'s text instead.

## The worker still renders once

`processModel` still renders the Time-based View before it completes a Statement, so a Statement whose `.puml` PlantUML can't render fails and leaves the Model unchanged (SPEC §5.2). That render is a check only. It costs one extra PlantUML call per Statement.

## The pages

- **Wall**: each View is an `<img>` at `/app/rooms/:room/models/:model/views/<view>.svg?v=<version>`, served from `drawings` with `Cache-Control: immutable`. The thumbnail is the full SVG, scaled down by CSS. `<img>` also keeps the SVGs' internal `id`s from clashing on one page. The Wall polls every 5 s while its tab is visible. Without a drawing it shows "Drawing…". After a failed drawing it shows the last good SVG, or "Can't draw" if there is none.
- **Model page**: polls every 1 s while the Model has work, otherwise every 5 s while its tab is visible, so every Modeler sees what the others dictate. It swaps the diagram only when the drawing's `version` changes, and outlines the last Statement's changes ([ADR 0003](0003-outline-changed-elements-by-matching-plantuml-aliases-in-the-svg.md)) only when that `version` equals the Model's. Without a drawing it shows "Drawing…". A drawing's `error` is shown here, in full.

## Considered Options

- **Render on each request, with the per-process cache.** Rejected: with stateless processes the cache rarely hits, and a 20-entry cache cannot hold one Wall.
- **A shared cache in Postgres keyed by the `.puml`'s hash.** It needs no rule about who renders when, but GET requests would still call PlantUML on a miss, and the cache needs its own cleanup. Rejected in favour of a projection of an event the services already have the place to publish.
- **The worker stores the SVGs itself, in the transaction that completes the Statement.** Rejected: Undo and moving `state.json` change the Model without the worker, and would each need their own rendering.
- **Drop the worker's check render** and let the projection's `error` be the only sign of a broken `.puml`. Rejected: a Statement that breaks the diagram should fail, as it does today.
