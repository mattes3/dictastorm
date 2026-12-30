# Architecture

Dictastorm serves Rooms, each with Models on its Walls. Any number of Bun processes serve any request and process Statements. All state lives in Postgres ([ADR 0006](../adr/0006-stateless-server-all-state-in-postgres.md)). The code is laid out as ports and adapters ([ADR 0007](../adr/0007-ports-and-adapters.md)). Domain terms are defined in [`GLOSSARY.md`](../../GLOSSARY.md). The original behaviour is specified in [`SPEC.md`](../outdated/SPEC.md); changes since then are tracked in GitHub issues.

## Context

Modelers dictate Statements in the browser. Dictastorm sends them to Claude, with the Room's API Key. Claude proposes changes to the Model, and Dictastorm sends the `.puml` to a PlantUML server, which draws it. The Admin, who runs the installation, sees all Rooms by name and numbers.

```mermaid
flowchart LR
    modeler(["<b>Modeler</b><br/>[Person]<br/>Dictates Statements and reads the Model"])
    admin(["<b>Admin</b><br/>[Person]<br/>Runs the installation and sees its Rooms by name and numbers"])
    dictastorm["<b>Dictastorm</b><br/>[Software System]<br/>Turns Statements into an event storming Model"]
    claude["<b>Claude API</b><br/>[External System]<br/>Proposes changes to the Model"]
    plantuml["<b>PlantUML server</b><br/>[External System]<br/>Renders .puml as SVG"]

    modeler -- "Statements, Undo, Download, Export<br/>[HTTPS]" --> dictastorm
    admin -- "Login, list of Rooms, Close, Reopen, Erase, Remove API Key<br/>[HTTPS]" --> dictastorm
    dictastorm -- "Model + Statements, Room's API Key<br/>[HTTPS]" --> claude
    dictastorm -- ".puml<br/>[HTTP]" --> plantuml

    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef external fill:#8a8a8a,stroke:#6b6b6b,color:#fff
    class modeler,admin person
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
        browser["<b>Page</b><br/>[HTML, HTMX, page.client.js, wall.client.js, room.client.js]<br/>Shows a Wall or a Model and its Statements"]
        server["<b>Bun processes, any number</b><br/>[Bun, TypeScript, Hono, pg-boss]<br/>Serve every request and process Models"]
        db[("<b>Postgres</b><br/>[postgres:19]<br/>Rooms, Walls, Bounded Contexts, Models, Statements, drawings, API Keys, pg-boss jobs")]
    end

    modeler -- "Dictates, clicks" --> browser
    browser -- "POST, HTMX polling<br/>[HTTP]" --> server
    server -- "Reads, writes with a version check;<br/>pg-boss jobs<br/>[Bun.sql]" --> db
    server -- "Proposes changes<br/>[Anthropic SDK]" --> claude
    server -- "Renders SVG<br/>[HTTP]" --> plantuml

    classDef person fill:#08427b,stroke:#052e56,color:#fff
    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef external fill:#8a8a8a,stroke:#6b6b6b,color:#fff
    class modeler person
    class browser,server,db system
    class claude,plantuml external
    style dictastorm fill:none,stroke:#888,stroke-dasharray:5 5
```

Every process is the same. `src/main.ts` runs the migrations, starts pg-boss, registers the "process Model" and "draw Model" handlers, the daily API Key cleanup and the daily erasing of closed Rooms, moves `state.json` if it finds one, sends, for open Rooms only, a "process Model" job for each Model with a Statement waiting or left `processing` and a "draw Model" job for every Model, and then serves HTTP. Such a job is dropped where one already waits, so no Statement is stranded when its job failed for good, no Model shows "Drawing…" for ever, and drawings that a new version of Dictastorm draws differently are drawn again. pg-boss decides which process works on which Model: per queue, at most one job runs per Model (policy `stately`).

## How a Statement becomes a diagram

```
web adapter ──▶ ModelService.dictate
                  run { load Model, state.submit, save (version check), EventBus.fireStatementDictated }
pg-boss ──▶ "process Model" job ──▶ ModelService.processModel   (loops while a Statement waits)
                  run { hold the Model; load, requeueInterrupted, save }
                  run { hold the Model; load, startProcessing, save }
                  run { read the Room's API Key as set now, note its use }   (before each request)
                  ChangeProposer:  Model + Statements + open diagram + the Room's other Models ──▶ Claude ──▶ change list + summary
                  model:           validate and apply the changes (one retry with the error)
                  generator:       Model ──▶ .puml (same output for the same Model, every time)
                  DiagramRenderer: .puml ──▶ SVG, so a PlantUML failure fails the Statement
                  run { take a turn in the Room; hold the Model; load; if still processing and the Model unchanged:
                        apply the changes again, to the Room's Models as they are now,
                        and complete, or fail; save (version check); on complete, if the Model
                        changed: EventBus.fireModelChanged, and fireOriginalChanged for each
                        Model that refers to it }
pg-boss ──▶ "draw Model" job ──▶ ModelService.drawModel
                  load the Model as it is now; generator ──▶ every diagram's .puml and its hash
                  DiagramRenderer: .puml ──▶ SVG, only if the hash differs from the stored drawing's
                                   or that one failed
                  upsert drawings, unless the stored version is newer; delete those of diagrams that are gone
page, Wall ◀──HTMX polling── web adapter ◀── Transactions.read (Models, drawings)
```

Undo and moving `state.json` fire `modelChanged` too. When a Model changes, `originalChanged` is fired for every Model that refers to it. It sends a "draw Model" job as well, but the Model's version and Undo stay as they are. The same goes for every other Model that shows a Component of the changed one, because its inside has the Commands of all of them. It is also fired when a Bounded Context is renamed, a Model gets another one, is taken off its Wall or is hung back, for each Model whose drawing may show that. Pages never call PlantUML: they read `drawings`, the projection of `modelChanged` ([ADR 0009](../adr/0009-views-are-drawn-by-a-projection-of-model-changed.md)). The Wall shows each View as an `<img>` whose URL carries the drawing's hash, so the browser fetches it again only when it looks different. The Model page swaps its diagram by the same hash.

Claude never writes PlantUML. It returns structured changes, and our generator draws them ([ADR 0001](../adr/0001-claude-returns-structured-model-backend-generates-plantuml.md)). This keeps the styling consistent, means the diagram source is never broken, and makes Undo a snapshot restore. The Claude call is never inside a transaction.

## Layers

```mermaid
flowchart TB
    subgraph adapters["Adapters"]
        web["<b>web/</b><br/>Hono handlers, page.tsx, wall.tsx, admin.tsx"]
        pgboss["<b>pgboss/</b><br/>EventBus, job handler, schedule"]
        postgres["<b>postgres/</b><br/>Repositories, Transactions, migrations"]
        claudeA["<b>claude/</b><br/>ChangeProposer"]
        stateFile["<b>state-file/</b><br/>Moves state.json on start-up"]
        plantumlA["<b>plantuml/</b><br/>DiagramRenderer"]
    end

    subgraph application["Application"]
        services["<b>ModelService, RoomService,<br/>BlueprintService, AdminService</b><br/>Application services"]
        outPorts["<b>Outbound ports</b><br/>Transactions, EventBus,<br/>ChangeProposer, DiagramRenderer"]
    end

    subgraph domain["Domain (pure)"]
        rules["<b>model, state, failure, state-file, room, room-overview, failed-and-stuck, erasing-models, admin-login,<br/>references, whole-components, summary, generator, responsibility,<br/>fields, words, ddd-kinds, ddd, business-rules, operations, origins, event-origins, private-events, event-sourcing, read-models, policies, lookup-inputs, gaps, undecided, sentences, offered-sentences, insides, inside, views, outline, chosen-models, platform, blueprint, file-name</b>"]
        repoPorts["<b>Repository ports</b><br/>ModelRepository, RoomRepository,<br/>ApiKeyRepository, DrawingRepository,<br/>RoomOverviewRepository"]
    end

    main["<b>main.ts</b><br/>Composition root"]

    web -- "calls" --> services
    stateFile -- "calls importFirstRoom" --> services
    pgboss -- "calls processModel, drawModel,<br/>deleteUnusedApiKeys, eraseDueRooms" --> services
    services --> rules
    services --> outPorts
    services --> repoPorts
    postgres -. "implements" .-> repoPorts
    postgres -. "implements Transactions" .-> outPorts
    pgboss -. "implements EventBus" .-> outPorts
    claudeA -. "implements" .-> outPorts
    plantumlA -. "implements" .-> outPorts
    web --> rules
    main --> adapters
    main --> services

    classDef system fill:#1168bd,stroke:#0b4884,color:#fff
    classDef pure fill:#85bbf0,stroke:#5d82a8,color:#000
    class web,pgboss,postgres,claudeA,plantumlA,stateFile,services,outPorts,main system
    class rules,repoPorts pure
    style adapters fill:none,stroke:#888,stroke-dasharray:5 5
    style application fill:none,stroke:#888,stroke-dasharray:5 5
    style domain fill:none,stroke:#888,stroke-dasharray:5 5
```

Dependencies point inwards: adapters import the application and the domain, the application imports the domain, and the domain imports nothing with I/O. Functional style: the domain is immutable data and pure functions, ports are TypeScript interfaces, and an application service is a factory function that takes its ports. `main.ts` wires them by hand, without a DI container.

### Domain: `src/domain/`

Pure, unit-tested next to each file. IDs and the time come in as arguments.

- `model.ts`: the Model, the change operations and their validation against the domain rules (SPEC §4). The rules about Elements, Links and roles live here. Those about what is attached to them live in the module that owns it: `fields.ts`, `ddd.ts`, `operations.ts`, `business-rules.ts`, `origins.ts`, `event-origins.ts`, `private-events.ts`, `event-sourcing.ts` and `references.ts`. `applyChanges` calls them all and is the only way to change a Model.
- `fields.ts`: what a field is, its rules, and how fields are added, changed, removed, copied and counted. A group holds its fields inside it, so the fields of an Element are a tree; `allFields` lists them all. `model.ts` calls it, and `applyChanges` stays the only way in ([ADR 0013](../adr/0013-each-element-owns-its-fields.md)).
- `ddd.ts`: what Modelers dictated on the DDD Layer: Entities, Value Objects, services, factories and the fields of an aggregate, or that a Component keeps no data, and how a Read Model is found. It owns their rules, such as what may contain what. `applyChanges` calls it, and checks these rules after the whole change list. `Model.ddd` stores them apart from the Elements. It has lists that are left out while they are empty, so a new kind of detail gets a list of its own or a property that may be missing, and saved Models need no conversion ([ADR 0012](../adr/0012-lower-layers-are-computed-only-dictated-details-are-stored.md)). What a field holds is stored there too, by the field's ID, also for a field of a Command ([ADR 0013](../adr/0013-each-element-owns-its-fields.md)), and so is the aggregate or Entity that an ID refers to. `identifiables` lists what an ID can refer to in a Model. Readers never look it up themselves: `withHeld` gives the fields with what they hold and refer to, and `shownFields` also with the fields inside, as pages and stickies show and count them.
- `state.ts`: a Model with its Statements: queue order, Undo snapshots, and which Elements the last processed Statement changed. Each Statement has a Modeler, and the rule for a valid Modeler name lives here. It also keeps `inside`, the ID of the Component, Policy or System whose inside was open when it was submitted, or null for a View. `submit` checks it against the Model, and `insideAsHint` gives it to Claude only while the Model still has that Element. A failed Statement keeps its failure's kind and message; `retryKeyFailure` retries it when a new API Key may cure it. `failInterrupted` fails the Statement being processed, when the Admin closes the Room. A Statement also keeps `since`, the time it got its status; while it waits or is being processed, that is when it was queued, also after an interruption. If it waited behind a failed Statement, it is when that one was retried or removed, so that it isn't stuck at once. The application services set it with `recordTimes` before they save, so the other functions need no time. It is null for a status from before Dictastorm recorded it.
- `failure.ts`: the six kinds of failure, which of them a new API Key may cure, and what the status line says about each.
- `state-file.ts`: the State as `state.json` kept it before Rooms, and the State it becomes as Model 1 of First Room Ever.
- `room.ts`: Walls, Room and Wall names, Wall order, taking a Model off its Wall, the API Key hint, and the 30-day rule. Also what a closed Room is: `opened` lets nobody into it, it is due for erasing after 30 days, `mayReopen` lets it be reopened only until then, `erasedAt` says when the daily job will erase it, and `mayErase` wants it closed and its name typed. `DAILY_JOBS_HOUR` is the hour of the daily jobs, for the schedule and for that date.
- `bounded-contexts.ts`: the Bounded Contexts of a Room: their names, when one may be removed, and which one a new Model belongs to, the one with the lowest number. A new Room gets the "Default context" from `room.ts`. The Model itself doesn't know its Bounded Context: it is no part of the stored Model, so `applyChanges` and Undo never touch it. `RoomModel` in `references.ts` brings it along with each Model ([ADR 0027](../adr/0027-a-bounded-context-belongs-to-the-room.md)).
- `room-overview.ts`: a Room and a Model as the Admin sees them, the order of the Rooms by activity, the closed ones apart, and the search by name. A Room has a number here and never its ID, which is its link.
- `erasing-models.ts`: which Model the Admin may erase, which is only one that is taken off, the other Models that refer to it, and `mayEraseModel`, which wants its Title typed too.
- `failed-and-stuck.ts`: which Statements of all Rooms the Admin sees as failed or stuck, with why and since when, but without their text. It also says when a Statement is stuck.
- `admin-login.ts`: how long the Admin's secret must be, and a login: the time it was made, signed with the secret. Any process can check it, and it lasts 12 hours ([ADR 0020](../adr/0020-the-admin-logs-in-with-one-secret-from-the-environment.md)).
- `summary.ts`: the check on Claude's one-line summary, and what the backend adds to it: about references, about fields that are undecided again, about an origin or a tie that is lost, about a Domain Event that was made private, and about an operation that creates something new each time.
- `words.ts`: when two names are the same, and what the kinds of Elements are called.
- `ddd-kinds.ts`: the kinds of DDD Elements, and which of them are services or hold data. It imports nothing, so every module about the DDD Layer can use it.
- `operations.ts`: the operations and Finders that Modelers dictate, and which Commands belong to a dictated Application Service. `Model.ddd` has a flat list of each. An operation says in `of` what it belongs to, and names the Commands that use it and the Domain Events it hands over; an operation of an aggregate stands in the place of the computed one for these Commands. All of these are ties between IDs. `withoutTiesOfMoved` drops them at the end of a Statement that moved a Command to another Component, so each Command is always an operation of exactly one Application Service. Inputs and results are fields: `fieldOwners` in `ddd.ts` lists them, so the changes for fields work on them too.
- `business-rules.ts`: the Business Rules, steps and Rejections that Modelers dictate, and their rules, such as what may have which. `ddd.ts` and `applyChanges` call it. `Model.ddd` has a flat list of each, and every entry says in `of` and `on` what it is attached to: an Entity, a Value Object or a factory, a dictated operation, a Component for its aggregate, a Command for its computed operation, a Policy with a Domain Event, or a Read Model with a Domain Event, for the steps of its Projection. So any operation can have them without storing anything itself. `dictatedOn` gives what one of them has.
- `origins.ts`: what the operation of a Command creates, reads and returns, and where the fields of its aggregate and Domain Events come from. All of it is computed from the fields, which are matched by name and type; where that doesn't decide it, the origin is unknown. `Model.ddd` has only what Modelers dictated: `creations` by Command, `origins` by place and field, `reads` by place, and `returns` by Command and field (ADR 0023). A place is `of` and `on`, as in `business-rules.ts`, so Projections have origins and reads too. `settleOrigins` checks new ones at the end of a Statement and drops old ones whose source is gone; it refuses a Statement that makes a Returned Value come from elsewhere. `insides.ts` and `gaps.ts` take the result of `originsOf`.
- `read-models.ts`: the Projections of a Read Model, one for each Domain Event that is linked to it, with their steps, reads and dictated origins; the fields of a Read Model whose origin is unknown; and the Read Models that belong to no Component.
- `policies.ts`: what a Policy does for each Domain Event that triggers it: the Read Models it uses, the dictated origins, and the fields of the Commands it issues whose origin is unknown. The latter are Gaps once the application is design-level.
- `lookup-inputs.ts`: the inputs of a lookup that are missing where an operation or a Projection has to find the Read Model, because its Command or Domain Event doesn't carry them. They are Gaps with the reason "origin unknown".
- `event-origins.ts`: where a Domain Event comes from that no Command produces: a point in time or outside. `settleEventOrigins` drops it at the end of a Statement that made a Command produce the Domain Event.
- `private-events.ts`: what a private Domain Event may do: update Read Models of its own Component, or nothing ([ADR 0025](../adr/0025-a-private-domain-event-never-leaves-its-module.md)). `privateProblems` checks the whole Model after every Statement, so the order of the Statements doesn't matter.
- `event-sourcing.ts`: what an event-sourced Component needs so that replaying its Domain Events loses nothing ([ADR 0026](../adr/0026-the-storage-style-is-dictated-per-component.md)). It has the Implied Fields, and `fieldsInNoEvent` and `leadsToNoEvent` compute what is missing; `gaps.ts` makes that Gaps. An Implied Field stays as long as its field and its Domain Event do, and has no effect while they are of different Components. `withOwnIdsKept` lets the ID of the aggregate refer to it when its Component gets another name, so that it never looks lost. The Storage Style itself is a detail of the aggregate, so `ddd.ts` has it, together with what it rules out.
- `pizza-models.ts`: the three Models of the pizza example, as change lists. Delivery is the one without a Component, and it refers to the order Model. Only tests use them.
- `stock-item-models.ts`: three Models of one Bounded Context that share the Component "Stock Item". Only tests use them.
- `whole-components.ts`: puts a Component together from all Models of its Bounded Context that show it. `resolveReferences` attaches the result to the Component as `whole`, and only if another Model has Commands for it. `wholeOf(model, component)` gives one Model that has everything about it, and the Component in it. That Model speaks from the Original's Model: IDs of any other Model have its number in front (`m9/c3`). So `insides.ts`, `origins.ts`, `gaps.ts` and the others compute on it as on any other Model, and the result is the same wherever it is opened. `inside.ts`, `gaps.ts` and `blueprint.ts` ask for the whole. `insidesOf` and both Views stay with the open Model, and `commandsElsewhere` counts what they leave out. `idInWhole` and `idWhereShown` translate IDs, and `otherPlace` says in which other Model something is. It also finds the Commands that two Models describe for the same Component.
- `references.ts`: finds the original of an Element in another Model of the Room, given the Room's Models ([ADR 0015](../adr/0015-an-element-has-one-original-and-other-models-refer-to-it.md)). `resolveReferences` gives the Model with the names and fields of the originals; the pages, the generator, `gaps.ts` and `blueprint.ts` take a Model resolved this way, and it is never stored. It does the same for an ID that refers to an aggregate or Entity of another Model. For an Element from another Bounded Context it adds which one that is, and the generator draws it as a System ([ADR 0027](../adr/0027-a-bounded-context-belongs-to-the-room.md)). It also says which Models refer to a Model, or to an Element, aggregate or Entity of it, and what Claude gets to know about the other Models. The fields of a private original are never given away; `isWithheld` says that an original was removed or is private. It also puts the Bounded Context at each dictated System that has the name of one ([ADR 0027](../adr/0027-a-bounded-context-belongs-to-the-room.md)). A Component that refers to its original gets the state of that one in `original.aggregate`, so everything that computes the inside works on it as on any other. The IDs of these fields have the number of their Model in front (`idFrom` in `fields.ts`), also where this Model stores one. `withOriginalComponents` gives `applyChanges` the same. `alsoDescribedIn` says where else a Component is described. `modelsShownDifferently` says which Models look different after a change to the Room, so that they are drawn again.
- `generator.ts`: Model → self-contained `.puml` for the Time-based View and the Responsibility-based View, and per View the aliases drawn for each Element ([ADR 0003](../adr/0003-outline-changed-elements-by-matching-plantuml-aliases-in-the-svg.md)).
- `file-name.ts`: a Title as the first part of a file name, for the `.puml` and the Blueprint.
- `inside.ts`: the inside of a Component, Policy or System → a self-contained `.puml` class diagram, and the alias of each Command, Domain Event and Read Model in it. The inside of a Component or a Policy is a package. Its computed boxes are dashed, and the dictated ones have a solid border. The aliases count within the diagram, so a change elsewhere in the Model leaves its `.puml` as it is. Dictated text stands on lines of its own there, so everything PlantUML would read as markup or a directive is escaped. In the drawing on the page, each red text is a link to the ID of its Gap; the `.puml` to download has no such links. The inside of a Component is drawn from all Models that show it (`whole-components.ts`), and what is of another Model has a line that names it. The aliases are given by the IDs that the open Model knows.
- `views.ts`: the diagrams of a Model, i.e. the two Views and the inside of each Component, Policy and System: each one's `.puml`, aliases, Elements and file name, and when it has nothing to draw. `Diagram` is what a drawing is of, and the key it is stored under: `time`, `responsibility` or `inside/<Element ID>`. `diagramsOf` lists those a Model has. `drawingSource` gives a diagram's `.puml` without the Statements, and the hash by which its drawing is recognised.
- `outline.ts`: what the last processed Statement changed, as one diagram outlines it: the aliases to outline, and the other Components, Policies and Systems to mark in the bar. Inside an Element it compares what each box says before and after, by `insideBoxes` in `inside.ts`, so computed boxes count too. A View outlines a Component for a change that only its inside shows.
- `responsibility.ts`: the Responsibility-based View's grouping by Component.
- `gaps.ts`: the one function that finds the Gaps of a Model. A Gap is a Command that goes to the System under Design, a Command, Domain Event or Read Model without described fields, a group without fields, a field without a type, an aggregate, Entity or Value Object without described fields, an Invariant of an aggregate or Entity without a named Rejection, in an event-sourced Component a field that is in no Domain Event or a Command that leads to none, a service whose sort is undecided, a dictated operation or factory of which nobody said what it takes, a field whose origin is unknown, a Read Model whose lookup is undecided, an input of a lookup that a Command or Domain Event doesn't carry although something has to find the Read Model by it, a Domain Event without a Command whose origin is undecided or whose point in time is not described, an Element whose original was removed or is private, a Component whose original is in another Bounded Context or that is described twice, or, in a Model with a Component, a Command sent to the System of another Bounded Context. `gapsOf` leaves out what is undecided about an original, because that is a Gap of its own Model; `gapsInPanel` has it, because this Model shows it. Everything that shows or marks a Gap takes it from here. `gapId` is a short name for a Gap, by which the page knows which one a red text stands for, and `findGap` finds it again. `isOfEventStorming` says which Gaps are red in a View. In a Component that several Models show, a Gap stands in one Model only: at the original for its state, and at the Command in the Model of that Command.
- `undecided.ts`: the Gaps and Hot Spots of a Model, with those in the fields and lookups of its originals in other Models, and each of them in words with the place it is at. The Blueprint marks the Gaps that `undecidedIn` gives, the Export dialog counts and lists them, and the Wall counts them, so all three agree.
- `sentences.ts`: the example sentences that show Modelers what to dictate, in English and German, with the names from the Model. The set is fixed; Claude doesn't write them. `explainGap` has those that close a Gap, one entry per reason. They are in the language of the last Statement, `Model.dictationLanguage`, which Claude doesn't get to see.
- `offered-sentences.ts`: the example sentences for what is optional and never a Gap, made of the same words: about the open diagram (`offeredInDiagram`), about one box inside a Component or Policy (`offeredInBox`), and about one Command, Domain Event or Read Model (`offeredInPanel`). It offers only what `applyChanges` allows at that place. The boxes have the IDs of `insideBoxes`.
- `offer-examples.ts`: a place for each of these sentences, with the changes that the sentence means. The tests apply them to the Model there. Only tests and trials with Claude use it.
- `gap-examples.ts`: a small Model for each sort of place where a Gap can be. Only tests and trials with Claude use it.
- `insides.ts`: the DDD Layer: a Model → the inside of each Component and each Policy, with an application part and a domain part ([ADR 0014](../adr/0014-a-component-becomes-a-module-with-one-aggregate.md), [ADR 0027](../adr/0027-a-bounded-context-belongs-to-the-room.md)). `inside.ts` draws it. It is computed each time, together with the dictated DDD Elements from `ddd.ts`, the dictated operations from `operations.ts` and what is dictated on all operations, from `business-rules.ts` ([ADR 0012](../adr/0012-lower-layers-are-computed-only-dictated-details-are-stored.md)). IDs are made from Element IDs, so a new name never changes them. In a service or an aggregate, `operations` are the computed ones and `ownOperations` the dictated ones. Everything that shows or exports the DDD Layer takes it from here. `insideOfElement` gives the inside of one Element; a Policy has one also in a Model without Components, where `insidesOf` has none, unless the caller says that another Model of the same export has a Component.
- `chosen-models.ts`: which Models of a Room an export has, and which Bounded Contexts a Modeler can choose. `modelsOf` gives the Models of whole Bounded Contexts, and also a Model that was taken off if a Component of them has its original there; `alsoExported` names those for the dialog. Inside a Component count exactly the chosen Models. `choose` splits the Room's Models into the chosen ones, with their references resolved, and those outside; the order of the choice is lost there. `choices` is the list in the Export dialog. `applicationOf` says what a chosen Model has to know about the others, such as who refers to its Elements from outside.
- `platform.ts`: the Platform Layer, which only the Blueprint has. `crossingsOf` lists, from the chosen Models and those outside, every place where something enters or leaves a Component or a Policy. That list names no archetype. `platformOf` turns it into the Platform Layer of one archetype by a table that says which Platform Element each crossing becomes, so another archetype only adds a table and its name in `ARCHETYPES`. There are two, web application and CLI. A System that is a Bounded Context of the export gets no adapter. Nothing is computed for what is undecided or whose original was removed or is private ([ADR 0016](../adr/0016-one-export-is-one-application.md)). It also decides which Domain Events are published and which Projections run through the event bus; `blueprint.ts` takes `publishes` from there ([ADR 0022](../adr/0022-a-module-changes-only-its-own-data.md)).
- `blueprint.ts`: the chosen Models and those outside → one Blueprint, with the Links written at both ends, the inside of the Components and Policies from `insides.ts`, each Component once, at its original, with the operations of all chosen Models, and the adapters from `platform.ts`, and its file name. What is outside is in it only as far as a chosen Model refers to it. The same Models and the same archetypes give a byte-identical file ([ADR 0017](../adr/0017-the-blueprint-is-a-format-of-its-own.md)).
- `schemas/blueprint/4.json`: the Blueprint's public JSON Schema, one file per version. `1.json` to `3.json` stay as they are, for the Blueprints that name them. The current one explains every property. A property added to `blueprint.ts` is added here too; `blueprint.test.ts` fails otherwise. Version 4 is stable: what it names isn't renamed or removed ([ADR 0017](../adr/0017-the-blueprint-is-a-format-of-its-own.md)). `docs/examples/` has the Blueprint of the pizza example for each archetype, made by the real export. `pizza-blueprint.test.ts` compares them byte for byte and says how to write them again, so Biome leaves that folder alone.
- Repository ports: `ModelRepository` (a Model with its Statements and its `version`; `save(state, seenVersion)` reports a conflict; `hold` makes other writes to the Model wait until the transaction ends; `erase` removes a Model with its Statements and drawings, and `keepFromErasing` makes that wait until the transaction ends; `onWall` gives the Models hanging on a Wall, each with its version and how many Statements it has, failed ones left out; `takenOff` gives the Models taken off a Wall; `findHanging` and `saveHanging` read and write where a Model hangs, and since when it is taken off; `stoppedInRoom` gives the Room's Models that a failed Statement stops, and `processingInRoom` those with one being processed; `inRoom` gives all Models of a Room, which are the only ones its Models can refer to; `setBoundedContext` stores which Bounded Context a Model belongs to, without a new version of the Model), `RoomRepository` (the Room, its ID by the number the admin pages use, its Walls, its Bounded Contexts with how many Models belong to each, the numbers it hands out, and the marker for moving `state.json`; `takeTurn` lets changes to the Models of a Room happen one after the other; `enter` keeps a Room from being closed or erased until the transaction ends, without waiting for a turn; `hold` waits for all of these, to close, reopen or erase the Room; `createWall` and `renameWall` report a Wall name another Modeler took at the same moment), `ApiKeyRepository` (kept apart so reading a Room never reads the key; `markRefused` notes on the Room that Claude refused the key, until a key is set or removed), `DrawingRepository` (one SVG or error per Model and diagram, with the hash of what the SVG was drawn from and the Model version it is right for; `save` never replaces a newer version, and a failure keeps the last good SVG and its hash; `keepOnly` deletes the drawings of diagrams that are gone; `onWall` gives the Views' drawings on a Wall without their SVGs).

### Application: `src/application/`

- `ModelService`: dictate, retry, remove, Undo, read for the page and Download, `processModel(room, model)` and `drawModel(room, model)`.
- `RoomService`: create a Room, rename it, add and rename Walls, read what hangs on a Wall (in the Wall's order, and on request with the number of Components, Gaps and Hot Spots of each Model, for which one query reads all Models of the Room) and what was taken off it, New, take a Model off its Wall and hang it back (in the Room's turn, because a Component may lose or get Commands in other Models, which are then drawn again), add, rename and remove Bounded Contexts and choose the one of a Model (each takes a turn in the Room, so none is removed while a Model gets it; Models that show something else after that are drawn again), set the API Key (checked through `ChangeProposer.checkApiKey`, which counts tokens and costs nothing) and remove it, `deleteUnusedApiKeys(now)` and `importFirstRoom(state)`.
- `BlueprintService`: reads the Models of the Room with one query, and gives what the Export dialog shows, or the Blueprint of the chosen Bounded Contexts as a file. A choice may also name Models, each for its whole Bounded Context: the open one when the dialog opens, and those of old links. For a strict Blueprint, it gives what stopped it instead of a file. It never writes, so a choice is never stored.
- `AdminService`: the Rooms by name and numbers, one Room with its Models by Title, and the failed and stuck Statements of all Rooms. It reads them through `RoomOverviewRepository`, which gives no Room ID. It also erases a Model and removes a Room's API Key. Erasing takes the Room's turn and holds the Model ([ADR 0019](../adr/0019-the-process-model-job-holds-the-model-while-it-writes.md)), and only then checks that the Model is taken off. Taking off and hanging back hold the Model too, so one of the two always sees the other. It fires `originalChanged` for each Model that referred to the erased one. Jobs that wait or run for an erased Model find nothing and stop; storing drawings calls `keepFromErasing` first, so that none is left behind. It closes, reopens and erases a Room, and `eraseDueRooms(now)` erases those closed for 30 days. Each of these holds the Room first, so it waits for changes that are being saved, and those after it see it closed or gone. Closing fails the Statement that Claude is working on, so its answer is dropped when it comes. Reopening fires `roomReopened` for each Model, because its jobs did nothing meanwhile. Erasing also deletes the Room's jobs. Erase Model works in a closed Room too; Remove API Key is refused there, because closing deleted the key.
- `open-room.ts`: the way into a Room for `ModelService`, `RoomService` and `BlueprintService`. A read calls `openRoom`. A change calls `enter`, or `enterInTurn` if it changes the Room itself or takes a turn, in its own transaction, never both. All three refuse a closed Room. [ADR 0021](../adr/0021-row-locks-keep-a-closed-or-erased-room-from-changing.md) says which row locks are behind them.
- Outbound ports:
    - `Transactions`: `run(work)` hands `work` the repositories and the `EventBus`, bound to one transaction; `work` returns a `Result`, and an `Err` rolls the transaction back. `read` hands out read-only repositories, with no transaction.
    - `EventBus`: `fireStatementDictated`, `fireStatementRetried`, `fireStatementRemoved`, `fireModelChanged` and, for each Model that refers to the changed one, `fireOriginalChanged`, and `fireRoomReopened` for each Model of a reopened Room, published inside the open transaction. `forgetRoom` deletes the jobs of an erased Room in the same way.
    - `ChangeProposer`: `propose(apiKey, input)` and `checkApiKey(apiKey)`. A failed call returns `Err({ kind, message })`, its kind one of `noApiKey`, `apiKeyRefused`, `outOfCredit`, `claudeBusy` or `statement`. `message` holds Claude's own words, for the server log only; for `statement` it is the reason the Modeler reads. `outOfCredit` also says whether the usage tier's monthly spend cap was reached.
    - `DiagramRenderer`: `render(puml)` → SVG.

An application service opens each transaction, calls the pure functions and the repositories, publishes, and closes the transaction. On a version conflict the transaction rolls back, its event included, and the service reads and decides again, up to 3 times. The changes of the "process Model" job hold the Model instead, so they have no conflict, and an answer from Claude is never lost to one. A transaction that also takes a turn in the Room does that before it holds the Model ([ADR 0019](../adr/0019-the-process-model-job-holds-the-model-while-it-writes.md)).

A Statement that fails keeps the kind of its failure, and the message the status line shows, made in `failure.ts` when it fails. Setting a new API Key retries, in every Model of the Room, on a Wall or taken off, the first failed Statement whose kind is `noApiKey`, `apiKeyRefused` or `outOfCredit`, and fires `statementRetried` for each, in the same transaction as setting the key. A Statement that fails with `apiKeyRefused` marks the key refused on the Room, for the badge. `processModel` fails a Statement with `noApiKey` itself, without calling Claude, when the Room has no API Key. It reads the key set at the moment it asks Claude, and every request made with it counts as a use, whether it succeeds or fails. Pasting a key counts as its first use.

### Adapters: `src/adapters/`

- `postgres/`: the repositories, `Transactions` on `Bun.sql`, numbered `.sql` migrations. Only `ApiKeyRepository` reads `api_keys`; it also writes the hint and when a key was deleted into `rooms`. Repositories assume a transaction is open. They never open one and never publish.
- `pgboss/`: `EventBus` (`singletonKey = <room>/<model>`, per-call `db` from the open transaction), the "process Model" and "draw Model" handlers that only call `processModel` and `drawModel` ("draw Model" retries 3 times with backoff), and the daily schedules that call `deleteUnusedApiKeys` and `eraseDueRooms`. pg-boss shares the `Bun.sql` pool through `fromBunSql` and migrates its own schema. "process Model" is subscribed to `statementDictated`, `statementRetried`, `statementRemoved` and `roomReopened`, with heartbeats every 30 s, expiry after 30 min, and NOTIFY to wake the workers. A job that waited while another ran for its Model gets no NOTIFY, so polling finds it within 5 s.
- `claude/`: `ChangeProposer`, with the instructions, which contain the whole of `GLOSSARY.md`, structured outputs, prompt caching and refusal fallbacks. A client is built per call, with the Room's API Key given explicitly, so that the SDK never reads the host's `ANTHROPIC_API_KEY` ([ADR 0004](../adr/0004-each-room-brings-its-own-api-key-kept-on-the-server.md)). `checkApiKey` counts the tokens of one word on the model. It sorts a failed call into its kind by status, `error.type` and `error_code`; only an empty credit balance and the organization's own spend limit, both a 400 without a code of their own, are told apart by their message. An error in the middle of a stream has no status, so its type and code decide. An answer is streamed, and a whole proposal may take 10 minutes; a longer one is `claudeBusy`.
    - `change-schema.ts`: the change schema and its counterpart, `fromAnswer`. Every field is required and none is nullable, because the model limits union types: Claude writes an explicit value such as `"none"`, and `fromAnswer` turns it into the `null` that `Change` expects. `errorAsAnswered` goes the other way for the Model's own errors, so that a retry never tells Claude to write `null`. `modelAsAnswered` gives the Model as Claude reads it, with what a field holds written at the field. A test counts the schema against its budget.
- `plantuml/`: `DiagramRenderer`, without a cache: the stored drawings are the cache.
- `for-log.ts`: `forLog` takes out of a thrown error what Postgres quotes from the refused row. Every adapter that logs an error passes it through there, so that no Room ID, API Key or Statement gets into the server log. For a failed request, `web/` logs the pattern of its route, never its path. Only `main.ts` prints a Room's link, that of First Room Ever.
- `state-file/`: moves `DATA_DIR/state.json`, kept from before Rooms, on start-up. `RoomService.importFirstRoom` hangs its State as Model 1 on the `default` Wall of a new Room, "First Room Ever", under `pg_advisory_xact_lock` and with a marker row, so it is moved once however many processes start. `beforeNew` is dropped, each Statement without a Modeler gets the Modeler "Unknown", and a Statement left `processing` is queued again. The file is then renamed `state.json.moved-to-<room>`, never deleted, and the server log prints the Room's link. The marker stays when First Room Ever is erased. A `state.json` that shows up once First Room Ever exists, or did, is not imported: it stays as it is, and the server log warns about it.

- `web/`: the web adapter.
    - Every route lives under `/app` (`APP` in `urls.ts`), so a reverse proxy routes on that one prefix. `GET /` and `GET /app/` redirect to `/app`; anything else outside it gets the 404.
    - Hono sub-routers for `/app/rooms/:room`, `/app/rooms/:room/walls/:wall` and `/app/rooms/:room/models/:model`. Each has one lookup middleware. It answers the same 404 for anything unknown. In a closed Room, every route answers 403 with a page that says when it was closed, until when it can be reopened and when it will be erased; a request from htmx gets `HX-Refresh`, so that an open page loads again and shows it.
    - Handlers read the Modeler's name from its cookie and call the application services.
    - `page.tsx` and `wall.tsx` are pure pages, unit-tested. `page.tsx` shows a Model, its Statements, the open diagram and, once the Room has more than one, the select for its Bounded Context; it takes the Model's URL as `base`. `wall.tsx` shows the landing page and a Wall. A Wall's Views are `<img>` tags served from `drawings`. `room-dialog.tsx` is the Room dialog both pages open, pure too.
    - `export-dialog.tsx` is the Export dialog of the Model page, pure too. `GET …/models/:model/export` gives its body, when it opens and after each change, for the choice in the query. Its Download and Copy both use `GET …/models/:model/blueprint?context=1&context=2&archetype=CLI&strict=on`, Copy with `&inline`. Old links have `model=4` instead, which stands for the whole Bounded Context of that Model. Without an archetype in it, the Blueprint is for a web application; with an unknown one there is none. The numbers are only looked up in the Room in the path.
    - `field-panel.tsx` is the field panel of the Model page, pure too: the fields of one Command, Domain Event or Read Model, in place of the Statements. A diagram brings `Openers`, which say which of its aliases open which Element, with the hash of the drawing they belong to; the page script uses them only while it shows that drawing. A View's `Openers` also hold a link inside each Component, Policy and System, which the script clicks for the Modeler. The page script opens and closes the panel. While it is open, every HTMX request names its Element in the `Open-Element` header, so the answer brings the panel as it is now. `GET …/models/:model/field-panel` with this header gives the panel alone, right after a click.
    - `sentences.tsx` shows example sentences, pure too: in the field panel, where each Gap unfolds its own, and in one box above the diagram. The page script opens the box with whatever fragment of sentences it fetches. For a red text it is `GET …/models/:model/gaps/<Gap ID>`. For "+ What can I say?" it is `GET …/models/:model/sentences` with the query of the open diagram, and for the "+" on a box also `&box=<ID>`. The script draws each "+" itself, for the boxes that `Openers` names, so the drawing and the `.puml` have none. A click on a sentence puts it into the field with its first part to replace selected, and never submits it. The text that was in the field stands in a line below, until the Modeler puts it back or dictates.
    - `diagram-link.tsx` says which diagram is open, and links to others. The query holds it: `?view=time&inside=<Element ID>&kind=<Element kind>`, where `view` is the open tab. The kind is there to name an Element that is no longer in the Model: "This Component is no longer in the Model." An HTMX request without it takes it from the page's URL, so the open diagram stays open. A new Statement remembers the open diagram the same way. While the page asks for the Modeler's name, a hidden input keeps it.
    - `Outline` in `page.tsx` tells the page script what the last Statement changed, with every answer and apart from the diagram, because a change may leave the drawing as it is. The script remembers which Statements' outlines are over: those done when the page loaded, those followed by a newer one, and those that the server marks as over, e.g. after an Undo.
    - `dialog.tsx` is the frame and the look that both dialogs share.
    - `GET /app/schemas/blueprint/4.json` serves the Blueprint's schema, without a Room, and `1.json` to `3.json` those of the older versions.
    - `urls.ts` builds the URLs of Walls and Models for both pages and routes.
    - `admin-routes.ts` has the routes under `/app/admin`, and `admin.tsx` their pages, pure too. `app.tsx` mounts the routes only when `main.ts` passes the secret from `ADMIN_SECRET`; without it, every URL there gets the 404. The login page posts the secret and gets a cookie with the signed time of the login. One middleware guards every route after it, unknown URLs too: without a valid login, the answer is the login page with a 401. Close Room, Erase now, Erase Model and Remove API Key each have a page that asks, and post to its URL. The pages need no script, and browsers don't keep them.
    - `requests.ts` has what the routes of both files share.
    - `plausible.tsx` puts Plausible's script into the `<head>` of every full page but the admin pages, when `main.ts` passes `PLAUSIBLE_SCRIPT_URL` to `webApp`. Fragments that polling brings never carry it.
    - `POST /app/rooms/:room/walls` adds a Wall.
    - `POST …/:room/bounded-contexts` adds a Bounded Context, and `…/bounded-contexts/:boundedContext/name` and `…/remove` rename and remove one. `POST …/models/:model/bounded-context` chooses the one of a Model.
    - The Wall polls `GET …/walls/:wall/models` every 5 s while its tab is visible. It sends back the fingerprint of what it shows: the Room's name, its Models with their lines of Components, Gaps and Hot Spots and the names of their Bounded Contexts, its order, the Room's Walls with their numbers of Models, and the Models taken off. While that is unchanged, the answer is 204 and htmx swaps nothing. Otherwise the Models come, with the Room's name, the tabs and the order select out of band. The full page has no such lines, so that it appears at once. Its first poll follows straight away and brings them.
    - `POST` on the same path is New.
    - `POST …/walls/:wall/order` sets the Wall's order. `POST …/models/:model/take-off` takes a Model off its Wall, and `…/hang-back` hangs it back. Each answers like the poll.
    - `wall.client.js`, served as `/app/wall.js`, keeps the "Taken off" list open across swaps in the browser that opened it.
    - The Room dialog: the Room's name, and Room… on the Wall page, open it, and `GET /app/rooms/:room/dialog` brings its body fresh. `POST /app/rooms/:room/name` renames the Room, `POST …/walls/:wall/name` renames a Wall, and `POST /app/rooms/:room/walls` from htmx adds a Wall there. Each answers with the dialog's body, a refused name with its message and a 400. A change sends `HX-Trigger: roomChanged` on `<body>`, so the page polls at once. The Wall's fingerprint holds the Room's name, and the Model page's poll brings the line above the field out of band, so every page of the Room shows a new name on its next poll. Names are never part of a URL.
    - The Room dialog's API Key section shows the key's hint, or "No API Key", and says in one line when the key was deleted after 30 days without use. `POST /app/rooms/:room/api-key` sets the key once Claude took it, and `POST /app/rooms/:room/api-key/remove` removes it. Each answers with the dialog's body, a refused key with why and a 400, never with the key. Without an API Key, a red "No API Key" badge stands next to the Room's name on both pages. The Wall's fingerprint holds whether the Room has a key, so the badge comes and goes with the next poll.
    - `room.client.js`, served as `/app/room.js` on both pages, opens the Room dialog, puts the cursor into the API Key's field when the badge opened it, and copies the invite link, the Room's absolute URL.
    - `/app/rooms/:room/models/:model/views/<view>.svg?v=<hash>` serves a stored SVG. It is cached for good when `v` is the drawing's hash. The Model page inlines the open diagram's SVG instead, so that the page script can outline the changed Elements.

## Errors

Failures a caller can act on are `Result` values from `ts-results-es`: plain objects in a discriminated union on `kind`, one union per port. Bugs and broken infrastructure (Postgres, pg-boss or the network down) throw. The web adapter's one `onError` handler logs them and puts a short message into the status line; in a job, pg-boss retries ([ADR 0010](../adr/0010-expected-failures-are-result-values.md)). The Claude adapter alone turns HTTP errors into failure kinds, and it logs each failed call to Claude, once, with Claude's own words.

Errors follow the railway style (`.claude/skills/ts-results-es/SKILL.md`). Ports, adapters and application services return `AsyncResult`, and each service operation is one chain. A lookup returns an `Option`, which becomes `{ kind: "notFound" }` on the chain. Only the boundary looks inside a `Result`: the web adapter's handlers and the job handler `switch` on `error.kind`, checked for exhaustiveness.

## Words

Dictastorm's own design and the notation it edits are two models ([ADR 0008](../adr/0008-dictastorm-and-the-notation-it-edits-are-two-models.md)). Architecture words follow DDD and ports and adapters: domain, application service and its operations, port, adapter, repository, event, page. Name an Element kind in full where a sentence could mean either.

## Tests

- Domain and pages: pure unit tests.
- Application services: in-memory fakes of every port, in `src/application/fakes.ts`. No database and no network.
- Postgres and pg-boss adapters: against a real database, failing without `DATABASE_URL`. Each test file creates a database of its own through it and drops it afterwards. CI runs a Postgres service container.
- Web handlers: through `app.request()`, with services over the in-memory fakes, and operations replaced where a test needs a conflict or a failure.

## Frontend

Server-rendered HTML with HTMX, and only as much plain JS as needed. The markup is written as Hono JSX components, rendered on the server ([ADR 0002](../adr/0002-hono-serves-the-page-and-hono-jsx-writes-the-markup.md)). The browser gets no frontend framework, and the page has no build step of its own. It has three plain scripts, served as is. `src/adapters/web/page.client.js` serves the Model page; it is checked by hand in the browser. `src/adapters/web/wall.client.js` serves the Wall: it keeps the "Taken off" list open across swaps. `src/adapters/web/room.client.js` serves both pages: it opens the Room dialog, at the API Key when the badge opened it, and copies the invite link. The tests of the last two run them against a stand-in `document`. What polling brings is swapped with htmx's `outerMorph`, which changes only what differs, so the page doesn't flicker and keeps scroll positions, the focus and a selection. `bun run build` puts htmx, the scripts and `GLOSSARY.md` into the bundle as text imports.
