# Contributing to Dictastorm

Welcome! The best way to contribute is a **spec**: a short GitHub issue that says what you want and why. Please don't send a pull request for a feature. Only a [small fix](#small-fixes) is welcome as one.

Coding agents write the code here. Claude implements a spec in the architectural style of this repo, and Matthias reviews the result. What an agent can't know is what you need, and why. That is your contribution.

## Send a spec

1. Try Dictastorm at [dictastorm.de](https://dictastorm.de), and look in [`HOWTOUSE.md`](HOWTOUSE.md) whether it can already do what you want.
2. Search the [issues](https://github.com/mattes3/dictastorm/issues?q=is%3Aissue), including the closed ones. If yours is there, comment on it.
3. [Open an issue](https://github.com/mattes3/dictastorm/issues/new/choose) with the **Spec** template, or with **Bug** if something works differently than it should.

Matthias may ask you questions in the issue, and decides whether the feature fits Dictastorm. If it does, Claude implements it. If you aren't sure about your idea, open the issue anyway and say so.

### What a good spec says

One page is enough. Describe one feature, in these parts:

- **Why:** who needs it, in which situation, and what goes wrong today. This is the most important part, because it helps to decide everything you didn't think of.
- **What:** what a Modeler can see, press or dictate afterwards.
- **Example:** one concrete case. For dictation, give the Statements word for word and say what the Model looks like afterwards.
- **Rules and edge cases:** what must always hold, what must not happen, and what stays as it is.
- **Done when:** a few sentences that can each be checked with yes or no.
- **Open questions:** what you don't know. An honest question is better than a guess, because an agent builds the guess.

Some advice:

- **Use the words of [`GLOSSARY.md`](GLOSSARY.md).** They have exact meanings here, and the agent uses the same ones. If you need a new word, say what it means.
- **Leave out the solution in code.** Classes, tables and libraries follow from the architecture of this repo. If something technical is a real constraint, say why.
- **Be concrete.** "Exporting should be easier" can't be built or checked. "The dialog remembers the last choice" can.
- **Read it before you send it,** also if an agent helped you write it. Cut whatever you wouldn't say yourself.

### An example

This feature is made up, to show the size and the style:

> **Copy a Model**
>
> **Why:** In a workshop, two groups want to try different ideas from the same starting point. Today one of them has to dictate all Statements again.
>
> **What:** Each Model on a Wall has a button **Copy**. It hangs a second Model next to the first one, with the same Elements.
>
> **Example:** "Order a Pizza" has 12 Statements. I press **Copy**. Next to it hangs "Order a Pizza (copy)". I dictate "remove the Payment System" there. The first Model still has it.
>
> **Rules and edge cases:** The two Models are independent from then on. The copy belongs to the same Bounded Context. A reader with a read-only link has no **Copy** button.
>
> **Done when:**
>
> - The copy shows the same diagrams as the first Model.
> - A Statement in one of them never changes the other one.
> - A Model without Statements can be copied too.
>
> **Open questions:** Does the copy get the Statements too, or only the Elements? Who has the Original of a Component that both Models show?

## Small fixes

For a typo in the docs or a similar small fix, a pull request is quicker than a spec. It may change up to 10 lines, and it needs no issue. For anything larger, or anything that changes how Dictastorm behaves, send a spec or a bug report.

## Work on the code

The rest of this file is for whoever works on the code: Matthias, the coding agents, and you, if you run a changed Dictastorm of your own. The [license](LICENSE.md) says what you may do with it.

### Set up

```sh
bun install
cp .env.example .env    # then set PLANTUML_SERVER_URL=http://localhost:8080 in it; API Keys go into each Room
docker compose up -d db # Postgres on localhost:5432, as DATABASE_URL in .env.example expects
docker run -d -p 127.0.0.1:8080:8080 plantuml/plantuml-server:jetty # draws the diagrams; compose publishes no port for its own
bun run dev             # http://localhost:3001, next to a container on 3000; restarts on change
```

So that `git blame` skips the formatting-only commits, as GitHub already does: `git config blame.ignoreRevsFile .git-blame-ignore-revs`.

Use an editor with the Biome extension (VS Code suggests it when you open the folder). It formats on save.

### Before a pull request

```sh
bun run check           # format + lint (with fixes), typecheck, tests
```

The Postgres, pg-boss and Better Auth adapters' tests need `DATABASE_URL` and fail without it, so `bun run check` means the same everywhere. Each test file creates a database of its own through it and drops it afterwards. CI runs `bun run ci` against a Postgres service container: the same checks without writing files, plus the build.

### Ground rules

- **Speak the domain language.** [`GLOSSARY.md`](GLOSSARY.md) is authoritative for names in code, tests, UI and commits. Each term has a list of words to avoid. If a concept is missing, add it to the glossary in the same pull request.
- **Work starts from a spec.** Changes are planned and discussed in GitHub issues; a pull request names the issue it closes, unless it is a [small fix](#small-fixes). The original spec of Dictastorm, [`SPEC.md`](docs/outdated/SPEC.md), is frozen: read it to learn why things are the way they are, but don't update it.
- **What Modelers notice gets described.** [`HOWTOUSE.md`](HOWTOUSE.md) says what they can see, press and dictate. A pull request that changes any of this updates it.
- **What an installation needs gets described.** [`HOSTING.md`](docs/HOSTING.md) covers the settings, the admin pages, the stored data and the server log. A pull request that changes any of this updates it.
- **Decisions get recorded.** A decision with real alternatives gets an ADR in [`docs/adr/`](docs/adr/) (copy the format of `0001`).
- **Domain rules live in `src/domain/`**, each in the module that owns it, with tests. See [`ARCHITECTURE.md`](docs/architecture/ARCHITECTURE.md) for which one that is, and for where everything else goes.
- **Tests sit next to the code** (`foo.ts` → `foo.test.ts`) and use `bun:test`. They are fast and need neither the network nor Claude; only the tests of the Postgres, pg-boss and Better Auth adapters need a database.
- **Commits** follow [Conventional Commits](https://www.conventionalcommits.org/) with a scope from the code map: `feat(model): …`, `fix(generator): …`, `docs: …`. The subject says what the change does, in the imperative and in domain terms; the body explains why.
- One concern per pull request. Formatting-only changes go in their own commit.

### Working with a coding agent

Before you work on this repo with an AI agent, install [Matt Pocock's agent skills](https://www.aihero.dev/skills). The agent workflow builds on them, and it runs on GitHub issues: the agent reads and triages them through the `gh` CLI (see [`docs/agents/`](docs/agents/)).

[`AGENTS.md`](AGENTS.md) holds the instructions for coding agents (Claude Code reads it through `CLAUDE.md`). It is shared project knowledge. When your agent keeps getting something wrong that the code and docs can't tell it, add one line there in the same pull request. Whoever starts the agent is responsible for every line it writes: review its diff the way you would review a colleague's.

## Licensing of contributions

Dictastorm is released under the [FSL-1.1-ALv2](LICENSE.md). By sending a spec or any other contribution, you agree that your contribution is licensed to Matthias Bohlen under the Apache License 2.0, and that it may be released as part of Dictastorm under the FSL. This lets dictastorm.de run the same code it publishes. You keep the copyright on your contribution.
