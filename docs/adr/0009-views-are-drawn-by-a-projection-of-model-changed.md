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

## The inside of a Component

Added in #74. A Modeler can step inside a Component, Policy or System and sees one class diagram of it (#67). These diagrams are drawings too, made by the same projection.

- **All diagrams are drawn after each change**, whether somebody looks at them or not. The job generates the `.puml` of every diagram and sends PlantUML only those that differ from the stored drawing. It deletes the drawings of Components, Policies and Systems that are gone.
- **A drawing is recognised by its content.** It keeps a hash of its `.puml`, made without the Statements in the comments, because they change with every Statement and draw nothing. The hash replaces the version in the thumbnail's URL and tells the Model page when to swap the diagram.
- **The Model's version stays next to the hash**, also when the drawing itself didn't change. An older drawing never replaces a newer one, and changes are outlined only when the version equals the Model's. A drawing of the same version may replace another, because an original in another Model can change.
- **A change to an original renews the drawings of the Models that refer to it** ([ADR 0015](0015-an-element-has-one-original-and-other-models-refer-to-it.md)). A "draw Model" job is sent for each of them. Their version stays the same. One round is enough, because a reference always leads to the original.
- **The worker's check stays as it is.** It draws the Time-based View only. If the inside of a Component can't be drawn, the Statement is completed, the error is shown inside that Component, and the other diagrams are drawn as usual.

## A new version of Dictastorm

Added in #122. A new version may draw a Model differently, although nobody changed it. So every process sends a "draw Model" job at startup for every Model in an open Room, whether it has drawings or not.

- **The hash tells which drawings are outdated.** PlantUML is asked only for those, for diagrams that were never drawn, and for drawings that failed. The Model's version, its Statements and Undo stay as they are. Until the new drawing is there, the old one is shown.
- **Every start checks every Model**, not only the start of a new version. When nothing changed, that costs one job per Model and no call to PlantUML.
- **Models in closed Rooms are left out.** Reopening the Room has them drawn.
- **Old and new processes may run side by side for a while.** They share the queue, so an old process may take the job and find nothing to do, or draw a Model the old way afterwards. The next start or the next change to the Model repairs that. Stopping the old processes first avoids it.
- **The hash covers the `.puml` only.** When a new PlantUML server draws the same `.puml` differently, the drawings stay as they are.

## Considered Options

- **Check the Models only when the version of Dictastorm changed.** Rejected: the version would have to be stored, and a change to the generator without a new version would be missed.
- **Render on each request, with the per-process cache.** Rejected: with stateless processes the cache rarely hits, and a 20-entry cache cannot hold one Wall.
- **A shared cache in Postgres keyed by the `.puml`'s hash.** It needs no rule about who renders when, but GET requests would still call PlantUML on a miss, and the cache needs its own cleanup. Rejected in favour of a projection of an event the services already have the place to publish.
- **The worker stores the SVGs itself, in the transaction that completes the Statement.** Rejected: Undo and moving `state.json` change the Model without the worker, and would each need their own rendering.
- **Drop the worker's check render** and let the projection's `error` be the only sign of a broken `.puml`. Rejected: a Statement that breaks the diagram should fail, as it does today.
- **Draw the inside of a Component when a Modeler first steps inside.** Rejected: the first Modeler would wait after each change, and a GET request would have to start a drawing.
- **Give a Model a new version when an original in another Model changes.** Rejected: it would write to a Model in which nobody dictated anything, and a Statement being processed there would be sent to Claude again.
- **Check every changed diagram before a Statement is completed.** Rejected: a Statement would wait for several more calls to PlantUML. A class diagram that can't be drawn is a bug in the generator, which a Modeler can't fix by dictating differently.
