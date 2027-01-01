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

To get one, open a Model, press **Export…**, choose **Blueprint**, tick the Bounded Contexts that belong to the application and the sort of application, then press **Download** or **Copy**. Tick **Strict** to get a Blueprint only if nothing is undecided. [`HOWTOUSE.md`](HOWTOUSE.md#exporting-a-blueprint) says more about the choice.

[`docs/examples/`](docs/examples) has the Blueprint of a pizza shop, for a [web application](docs/examples/pizza-web-application.blueprint.json) and for a [CLI](docs/examples/pizza-cli.blueprint.json). The format has a public [JSON Schema](https://dictastorm.de/app/schemas/blueprint/4.json) that explains every property. Its version 4 is stable: a name in it changes only with a new version number.

## Initial creator

[Matthias Bohlen](https://mbohlen.de) wrote it to use it in his [Domain-Driven Design](https://mbohlen.de/en/courses/ddd/) classes.

## Run

You need [Bun](https://bun.sh) and Docker. Each Room brings its own API Key: a Modeler pastes an [Anthropic API key](https://console.anthropic.com/) into the Room dialog, and every Model in that Room uses it. Dictastorm never uses a key of the host's.

```sh
cp .env.example .env
bun install
bun run build             # bundles everything into dist/server.js
docker compose up
```

Open <http://localhost:3000/app> and start a Room; `/` redirects there. Whoever has a link to a Room may enter it, unless it is restricted to invited Modelers: the ports are bound to `127.0.0.1` only, and Modelers need not log in. Rooms and Models live in Postgres, in the `postgres` Docker volume. A `state.json` from before Rooms, in the `data` volume, moves into a Room called "First Room Ever" on the first start, and the server log prints its link. That link starts with `http://localhost:3000/app`, unless `PUBLIC_URL` in `.env` names the address a browser reaches Dictastorm at, e.g. behind a reverse proxy. `PUBLIC_URL` is the origin, without `/app`. The file stays, renamed `state.json.moved-to-<room>`.

Every URL of Dictastorm starts with `/app`, so a reverse proxy only needs to forward `/app` to it. The rest of the site, such as a homepage, can live elsewhere.

Dictastorm asks `claude-opus-5-6`. To use another model, set `CLAUDE_MODEL` in `.env`, e.g. to `claude-sonnet-5-6`. It has to be a 5.6 model or a later one. Opus 5.6 needs 30 days of data retention, so an organization without it can't use its API Key with this model. Sonnet 5.6 has no such rule ([ADR 0018](docs/adr/0018-the-change-schema-needs-a-claude-5-6-model.md)).

To see which Rooms exist, set `ADMIN_SECRET` in `.env` to a secret of at least 32 characters, e.g. from `openssl rand -base64 32`, and restart. Then the Admin logs in with it at `/app/admin`, also from a phone, and sees every Room by name, with its dates and its numbers of Models and Statements, but not what is in them. They also see which Statements failed or are stuck, in which Room and Model and since when, but not their text. On a Room's page, the Admin can remove its API Key, lift its restriction to invited Modelers, and erase a Model that is taken off. They can also close a Room: nobody can enter it any more, and its API Key is deleted. For 30 days they can reopen it. After that they can't, and the next daily job, at 03:00 UTC, erases it with everything in it. The Admin can also erase it earlier. The pages show until when a Room can be reopened, and on which day it will be erased. What is erased is gone for good, but stays in backups of the database until those expire. The file `state.json.moved-to-<room>` isn't part of the database: if you erase First Room Ever, delete that file too. Keep the secret in a password manager: whoever has it is the Admin. A login lasts 12 hours. To end every login, e.g. after losing a phone, change the secret and restart. The server log records each login, each failed one, each Room that was closed, reopened or erased, each erased Model, each restriction the Admin lifted and each API Key they removed. It never holds a Room's link or its invite link, which would let its reader in, with one exception: when `state.json` is moved on start-up, it prints the link of First Room Ever, because nobody else knows it. Without `ADMIN_SECRET`, the admin pages don't exist, and with a shorter one Dictastorm refuses to start. Behind a reverse proxy with HTTPS, set `PUBLIC_URL` too, so that browsers send the login over HTTPS only ([ADR 0020](docs/adr/0020-the-admin-logs-in-with-one-secret-from-the-environment.md)).

Modelers can log in, if you want that. Set `LOGIN_SECRET` in `.env` to another secret of at least 32 characters, `SMTP_URL` to your mail service and `MAIL_FROM` to the sender, and restart. Then the start page offers **Log in**: Dictastorm mails a code, and the Modeler types it in. Their name is then the same on every device. A login is needed only to restrict a Room to invited Modelers and to enter such a Room ([ADR 0031](docs/adr/0031-a-room-can-be-restricted-to-invited-modelers.md)). If you switch login off again, a restricted Room stays shut until the Admin lifts the restriction. Without `LOGIN_SECRET`, no page shows a login, and with it but without a mail service, Dictastorm refuses to start. Behind a reverse proxy with HTTPS, set `PUBLIC_URL` too, so that browsers send the login over HTTPS only. Dictastorm mails at most 5 codes an hour to one address and 300 in all. The database holds the email address and the name of each Modeler who logged in, which Rooms they visited and which ones they are invited to, until they delete their login. Backups keep all of it until they expire. The server log never holds an email address or a code. A new secret ends every login on every device, but keeps names and addresses ([ADR 0030](docs/adr/0030-modelers-may-log-in-with-a-mailed-code.md)).

To count visits with [Plausible](https://plausible.io), set `PLAUSIBLE_SCRIPT_URL` in `.env` to the script URL from your site's snippet. Every full page but the admin pages and those for logging in then loads it. Without it, Dictastorm tracks nothing.

docker compose runs three containers: the stock `oven/bun` image runs `dist/server.js`, a single self-contained bundle (dependencies, the glossary, htmx, the fonts for the PDF and the database migrations included), a stock `postgres:19` keeps the data, and a stock `plantuml/plantuml-server` renders the diagrams. The app creates its tables when it starts. To use another PlantUML server, set `PLANTUML_SERVER_URL` in `.env`. Every Model is sent to that server. After changing the code, run `bun run build` and `docker compose restart app`.

The database and its backups hold every Room's API Key, in plain text. Guard them as you would the keys themselves. An API Key unused for 30 days is deleted, and a leaked one can be revoked in the Claude Console.

Without Docker for the app: `docker compose up -d db` (or any Postgres), then `bun start` with `DATABASE_URL` and `PLANTUML_SERVER_URL` set; `.env.example` has a `DATABASE_URL` for that database. For development, `bun run dev` serves on port 3001, next to the container on 3000, and restarts on every code change.

## Documentation

- [`HOWTOUSE.md`](HOWTOUSE.md): how to work with Dictastorm, alone or in a group, and what you can dictate.
- [`GLOSSARY.md`](GLOSSARY.md): the domain language. Code and prose use exactly these terms.
- [`ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md): how a Statement becomes a diagram, and where each part lives.
- [`SPEC.md`](docs/outdated/SPEC.md): the original spec, kept for its reasons. New work is planned in GitHub issues.
- [`docs/adr/`](docs/adr/): decisions and the options that lost.
- [`CONTRIBUTING.md`](CONTRIBUTING.md): how to work on Dictastorm, with or without a coding agent.

## License

Dictastorm is source-available under the [Functional Source License 1.1, Apache 2.0 Future License](LICENSE.md) (FSL-1.1-ALv2). You may use, change and self-host it, also inside your company. You may not offer it to others as a competing commercial product or service, such as a hosted Dictastorm. Each version becomes available under Apache 2.0 two years after its release.

Code up to tag `v0-mit` stays under the MIT License it was released with. [ADR 0011](docs/adr/0011-dictastorm-is-licensed-under-fsl.md) explains why.
