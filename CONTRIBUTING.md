# Contributing to Dictastorm

Welcome! These notes help you, and your coding agent, fit in quickly.

## Set up

```sh
bun install
cp .env.example .env    # then set PLANTUML_SERVER_URL=http://localhost:8080 in it; API Keys go into each Room
docker compose up -d db # Postgres on localhost:5432, as DATABASE_URL in .env.example expects
docker run -d -p 127.0.0.1:8080:8080 plantuml/plantuml-server:jetty # draws the diagrams; compose publishes no port for its own
bun run dev             # http://localhost:3001, next to a container on 3000; restarts on change
```

So that `git blame` skips the formatting-only commits, as GitHub already does: `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

Use an editor with the Biome extension (VS Code suggests it when you open the folder). It formats on save.

## Before you open a pull request

```sh
bun run check           # format + lint (with fixes), typecheck, tests
```

The Postgres, pg-boss and Better Auth adapters' tests need `DATABASE_URL` and fail without it, so `bun run check` means the same everywhere. Each test file creates a database of its own through it and drops it afterwards. CI runs `bun run ci` against a Postgres service container: the same checks without writing files, plus the build.

## Ground rules

- **Speak the domain language.** [`GLOSSARY.md`](GLOSSARY.md) is authoritative for names in code, tests, UI and commits. Each term has a list of words to avoid. If a concept is missing, add it to the glossary in the same pull request.
- **Work starts from an issue.** Changes are planned and discussed in GitHub issues; a pull request names the issue it closes. The original [`SPEC.md`](docs/outdated/SPEC.md) is frozen: read it to learn why things are the way they are, but don't update it.
- **What Modelers notice gets described.** [`HOWTOUSE.md`](HOWTOUSE.md) says what they can see, press and dictate. A pull request that changes any of this updates it.
- **What an installation needs gets described.** [`HOSTING.md`](docs/HOSTING.md) covers the settings, the admin pages, the stored data and the server log. A pull request that changes any of this updates it.
- **Decisions get recorded.** A decision with real alternatives gets an ADR in [`docs/adr/`](docs/adr/) (copy the format of `0001`).
- **Domain rules live in `src/domain/`**, each in the module that owns it, with tests. See [`ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md) for which one that is, and for where everything else goes.
- **Tests sit next to the code** (`foo.ts` → `foo.test.ts`) and use `bun:test`. They are fast and need neither the network nor Claude; only the tests of the Postgres, pg-boss and Better Auth adapters need a database.
- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org/) with a scope from the code map: `feat(model): …`, `fix(generator): …`, `docs: …`. The subject says what the change does, in the imperative and in domain terms; the body explains why.
- One concern per pull request. Formatting-only changes go in their own commit.

## Working with a coding agent

Before you work on this repo with an AI agent, install [Matt Pocock's agent skills](https://www.aihero.dev/skills). The agent workflow builds on them, and it runs on GitHub issues: the agent reads and triages them through the `gh` CLI (see [`docs/agents/`](docs/agents/)).

[`AGENTS.md`](AGENTS.md) holds the instructions for coding agents (Claude Code reads it through `CLAUDE.md`). It is shared project knowledge. When your agent keeps getting something wrong that the code and docs can't tell it, add one line there in your pull request. You are responsible for every line your agent writes: review its diff the way you would review a colleague's.

## Licensing of contributions

Dictastorm is released under the [FSL-1.1-ALv2](LICENSE.md). By opening a pull request, you agree that your contribution is licensed to Matthias Bohlen under the Apache License 2.0, and that it may be released as part of Dictastorm under the FSL. This lets dictastorm.de run the same code it publishes. You keep the copyright on your contribution.

## Questions and ideas

Open an issue. For a bigger change, describe it in an issue first so we can agree on the approach before you invest the work.
