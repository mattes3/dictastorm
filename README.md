# Dictastorm

[![Website](https://img.shields.io/website?url=https%3A%2F%2Fdictastorm.de&label=dictastorm.de)](https://dictastorm.de)
[![CI](https://github.com/mattes3/dictastorm/actions/workflows/ci.yml/badge.svg)](https://github.com/mattes3/dictastorm/actions/workflows/ci.yml)
[![License: FSL-1.1-ALv2](https://img.shields.io/badge/license-FSL--1.1--ALv2-blue)](LICENSE.md)
[![Bun](https://img.shields.io/badge/runtime-Bun-000?logo=bun&logoColor=white)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Hono](https://img.shields.io/badge/Hono-E36002?logo=hono&logoColor=white)](https://hono.dev)
[![HTMX](https://img.shields.io/badge/HTMX-3366CC?logo=htmx&logoColor=white)](https://htmx.org)
[![Biome](https://img.shields.io/badge/code_style-Biome-60A5FA?logo=biome&logoColor=white)](https://biomejs.dev)
[![Built with Claude](https://img.shields.io/badge/built_with-Claude-D97757?logo=claude&logoColor=white)](https://www.anthropic.com/claude)

Dictate an event storming model and see it update immediately. Fast feedback for your fuzzy ideas.

You speak a Statement into a text field ("the customer books a ticket") with your OS or keyboard dictation. The AI turns it into changes to an [EventStorming](https://www.eventstorming.com/book/) Model: Domain Events, Commands, Actors, Policies, Read Models, Systems, Components and Hot Spots. Dictastorm draws the Model as a PlantUML diagram right below the field. Corrections are Statements too ("rename Seat Reserved to Seat Held"), and Undo takes back the last one.

You start at process level and can go on to design level by bringing in Components. Step inside a Component to see its service, aggregate and repository, and dictate its data, its Business Rules and how its operations work. Models in the same Room can refer to each other. Whatever is still undecided is red, and one click shows what you can say about it.

When you're done, export the PlantUML source of a diagram, or one or more Bounded Contexts as a [Blueprint](#hand-a-model-to-a-coding-agent), a JSON file for a coding agent. Or export a Script: every name and Statement of the Models you choose, to read or to help transcribe a video. To pass a Model on to people who weren't there, export it as a PDF with its diagrams and Statements.

![Dictastorm with the Model “Order a Pizza” in the Time-based View: the Statement field and the button bar on top, the diagram below, and the list of Statements on the right.](docs/images/dictastorm-screenshot.png)

## Try it

Dictastorm runs live at [dictastorm.de](https://dictastorm.de). Open a Room, paste your own [Anthropic API key](https://console.anthropic.com/) into the Room dialog, and start dictating.

## How to use it

A Room holds Walls, and Models hang on the Walls. You dictate Statements into a Model, one at a time, and everyone in the Room sees the result. [`HOWTOUSE.md`](HOWTOUSE.md) explains this mental model, what to do in which order, alone or as a small group in a video call, and what you can dictate.

## Hand a Model to a coding agent

A `.puml` file is made for drawing. A **Blueprint** is made for building: one JSON file that says what happens in the application, which objects and operations inside the Components and Policies do it, and how calls enter and leave it, for a web application, a CLI or both. A coding agent that gets it, together with your own rules for language, framework and database, doesn't have to invent the structure. What is still undecided is marked, so the agent asks instead of guessing.

[`docs/examples/`](docs/examples) has the Blueprint of a pizza shop, for a [web application](docs/examples/pizza-web-application.blueprint.json) and for a [CLI](docs/examples/pizza-cli.blueprint.json). The format has a public [JSON Schema](https://dictastorm.de/app/schemas/blueprint/6.json) that explains every property. A name in it changes only with a new version number. [`HOWTOUSE.md`](HOWTOUSE.md#exporting-a-blueprint) explains how to export one.

## Initial creator

[Matthias Bohlen](https://mbohlen.de) wrote it to use it in his [Domain-Driven Design](https://mbohlen.de/en/courses/ddd/) classes.

## Run

You need [Bun](https://bun.sh) and Docker.

```sh
cp .env.example .env
bun install
bun run build             # bundles everything into dist/server.js
docker compose up
```

Open <http://localhost:3000/app> and start a Room. Each Room brings its own API Key, which a Modeler pastes into the Room dialog. Dictastorm never uses a key of the host's.

The database and its backups hold every Room's API Key, in plain text. Guard them as you would the keys themselves.

[`docs/HOSTING.md`](docs/HOSTING.md) explains the rest: the settings, a reverse proxy, the admin pages, login for Modelers, and what is stored and logged.

## Documentation

- [`HOWTOUSE.md`](HOWTOUSE.md): how to work with Dictastorm, alone or in a group, and what you can dictate.
- [`HOSTING.md`](docs/HOSTING.md): how to run an installation of Dictastorm.
- [`GLOSSARY.md`](GLOSSARY.md): the domain language. Code and prose use exactly these terms.
- [`ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md): how a Statement becomes a diagram, and where each part lives.
- [`SPEC.md`](docs/outdated/SPEC.md): the original spec, kept for its reasons. New work is planned in GitHub issues.
- [`docs/adr/`](docs/adr/): decisions and the options that lost.
- [`CONTRIBUTING.md`](CONTRIBUTING.md): how to propose a feature with a short spec, and how to work on the code.

## License

Dictastorm is source-available under the [Functional Source License 1.1, Apache 2.0 Future License](LICENSE.md) (FSL-1.1-ALv2). You may use, change and self-host it, also inside your company. You may not offer it to others as a competing commercial product or service, such as a hosted Dictastorm. Each version becomes available under Apache 2.0 two years after its release.

Code up to tag `v0-mit` stays under the MIT License it was released with. [ADR 0011](docs/adr/0011-dictastorm-is-licensed-under-fsl.md) explains why.
