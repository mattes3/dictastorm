# Hosting Dictastorm

For whoever runs an installation of Dictastorm. To work on the code, see [`CONTRIBUTING.md`](../CONTRIBUTING.md). To work with Models, see [`HOWTOUSE.md`](../HOWTOUSE.md).

## Start it with Docker

You need [Bun](https://bun.sh) and Docker.

```sh
cp .env.example .env
bun install
bun run build             # bundles everything into dist/server.js
docker compose up -d
```

Open <http://localhost:3000/app> and start a Room. `/` redirects there.

docker compose runs three containers:

- **`app`** is the stock `oven/bun` image. It runs `dist/server.js`, a single self-contained bundle with the dependencies, the glossary, htmx, the fonts for the PDF and the database migrations. It creates and updates its tables when it starts.
- **`db`** is a stock `postgres:19`. It keeps all Rooms and Models in the `postgres` Docker volume.
- **`plantuml`** is a stock `plantuml/plantuml-server`. It renders the diagrams.

The ports of `app` and `db` are bound to `127.0.0.1`, so only this computer reaches them. To let others in, put a [reverse proxy](#behind-a-reverse-proxy) in front.

**After changing the code**, run `bun install`, `bun run build` and `docker compose restart app`.

**After changing `.env`**, run `docker compose up -d`. `docker compose restart` would keep the old settings.

### Without Docker for the app

Run `docker compose up -d db`, or use any Postgres. Set `DATABASE_URL` and `PLANTUML_SERVER_URL` in `.env`, then run `bun start`. `.env.example` has a `DATABASE_URL` for the database of docker compose, and a command that starts a PlantUML server.

### A `state.json` from before Rooms

If the `data` volume holds a `state.json`, its contents move into a Room called "First Room Ever" on the first start. The server log prints the link of that Room. The file stays, renamed `state.json.moved-to-<room>`.

## Settings

All settings are in `.env`. The comments in [`.env.example`](../.env.example) show the format of each one.

| Setting                 | What it does                                                  | If unset                               |
| ----------------------- | ------------------------------------------------------------- | -------------------------------------- |
| `DATABASE_URL`          | The Postgres database. docker compose sets it for the app.    | Without Docker, Dictastorm won't start |
| `PLANTUML_SERVER_URL`   | The PlantUML server. Every Model is sent to it.               | docker compose uses the bundled server |
| `PUBLIC_URL`            | [Where a browser reaches Dictastorm](#behind-a-reverse-proxy) | `http://localhost:3000`                |
| `CLAUDE_MODEL`          | [The Claude model](#the-claude-model)                         | `claude-opus-5-6`                      |
| `ADMIN_SECRET`          | [Switches on the admin pages](#the-admin)                     | There are no admin pages               |
| `LOGIN_SECRET`          | [Switches on login for Modelers](#login-for-modelers)         | No page shows a login                  |
| `SMTP_URL`, `MAIL_FROM` | The mail service for login codes, and the sender              | With `LOGIN_SECRET`, it won't start    |
| `PLAUSIBLE_SCRIPT_URL`  | [Counts visits](#counting-visits)                             | Dictastorm tracks nothing              |

## Behind a reverse proxy

Every page of Dictastorm starts with `/app`, so the proxy needs to forward `/app`. The rest of the site, such as a homepage, can live elsewhere.

If [login is switched on](#login-for-modelers), coding agents also need two paths at the root of the site, which standards fix. Forward everything below them, without changing the path:

- `/.well-known/oauth-protected-resource/app/`
- `/.well-known/oauth-authorization-server/app/`

Set `PUBLIC_URL` to the address a browser reaches Dictastorm at. It is the origin, without `/app`, e.g. `https://dictastorm.example.org`. With an HTTPS address, browsers send the logins of the Admin and the Modelers over HTTPS only. Each Agent address starts with it, so after a change, Modelers have to connect their [agents](#coding-agents) again.

## The Claude model

Dictastorm asks `claude-opus-5-6`. To use another model, set `CLAUDE_MODEL`, e.g. to `claude-sonnet-5-6`. It has to be a 5.6 model or a later one ([ADR 0018](adr/0018-the-change-schema-needs-a-claude-5-6-model.md)).

Opus 5.6 needs 30 days of data retention, so an organization without it can't use its API Key with this model. Sonnet 5.6 has no such rule.

Each Room brings its own API Key, which a Modeler pastes into the Room dialog. Dictastorm never uses a key of yours.

## The Admin

The Admin sees which Rooms exist, and can close and erase them. To switch the admin pages on, set `ADMIN_SECRET` to a secret of at least 32 characters, e.g. from `openssl rand -base64 32`. With a shorter one, Dictastorm refuses to start. Then log in with the secret at `/app/admin`, also from a phone.

Keep the secret in a password manager: whoever has it is the Admin. A login lasts 12 hours. To end every login, e.g. after losing a phone, change the secret ([ADR 0020](adr/0020-the-admin-logs-in-with-one-secret-from-the-environment.md)).

**What the Admin sees:**

- every Room by name, with its dates and its numbers of Models and Statements, but not what is in them
- which Statements failed or are stuck, in which Room and Model and since when, but not their text

**What the Admin can do on a Room's page:**

- remove its API Key
- lift its restriction to invited Modelers
- erase a Model that is taken off
- close the Room, reopen it, and erase it

### Closing and erasing a Room

1. When the Admin closes a Room, nobody can enter it any more, and its API Key is deleted.
2. For 30 days, the Admin can reopen it, or erase it earlier. The pages show until when it can be reopened, and on which day it will be erased.
3. After that, the next daily job, at 03:00 UTC, erases it with everything in it.

What is erased is gone for good, except from [backups](#data-and-backups).

## Login for Modelers

Modelers need no login. Whoever has a link into a Room may enter it. A login gives a Modeler the same name on every device. It is needed only to restrict a Room to invited Modelers and to enter such a Room ([ADR 0031](adr/0031-a-room-can-be-restricted-to-invited-modelers.md)).

To switch it on, set three settings:

- `LOGIN_SECRET`: another secret of at least 32 characters
- `SMTP_URL`: your mail service
- `MAIL_FROM`: the sender of the mails

If the secret is too short or the mail service is missing, Dictastorm refuses to start. Otherwise the start page offers **Log in**: Dictastorm mails a code, and the Modeler types it in ([ADR 0030](adr/0030-modelers-may-log-in-with-a-mailed-code.md)). It mails at most 5 codes an hour to one address, and 300 an hour in all.

A new secret ends every login on every device, but keeps names and email addresses. [Agents](#coding-agents) stay connected. If you switch login off again, a restricted Room stays shut until the Admin lifts the restriction.

### Coding agents

Modelers can connect coding agents, such as Claude Code, to a Room ([ADR 0038](adr/0038-agents-are-connected-through-oauth-with-an-address-of-their-own.md)). That needs login to be switched on. Without `LOGIN_SECRET`, no page speaks of agents, and none can get in.

- Behind a reverse proxy, forward [two more paths](#behind-a-reverse-proxy).
- When a Modeler connects an agent, Dictastorm loads a document that says what program it is, e.g. from `https://claude.ai`. So it has to reach the internet over HTTPS. It loads nothing from addresses inside your network. Agents that are connected don't need it any more.
- A new `LOGIN_SECRET` doesn't end the connections of agents. To end one, remove the agent in the Room dialog.
- If you change `LOGIN_SECRET` because somebody else got hold of it, and they may have a copy of the database too, the new secret doesn't shut them out: with the old one, they can read [the last answers to agents](#data-and-backups) in that copy, and get in as those agents. So ask the Modelers to connect their agents again, which ends the earlier connections, or to remove them.
- If you switch login off, no agent gets in. Once it is on again, those that were connected still are.

## Data and backups

**API Keys are in the database and its backups, in plain text.** Guard both as you would the keys themselves. An API Key unused for 30 days is deleted, and a leaked one can be revoked in the Claude Console.

**Personal data:** for each Modeler who logged in, the database holds the email address, the name, which Rooms they visited, which ones they are invited to and which agents they added, until they delete their login.

**Agents:** the database holds only hashes of the secrets with which they get in. Its last answers to agents that fetched new ones are kept too, encrypted with `LOGIN_SECRET`, until the next agent does. So keep `LOGIN_SECRET` out of the backups of the database. An Agent Question keeps the name of its agent, also after the agent is removed or its Modeler deletes their login, until its Model or Room is erased.

**Backups** keep all that was erased or deleted until they expire. The file `state.json.moved-to-<room>` isn't part of the database: if you erase First Room Ever, delete that file too.

## The server log

Besides errors and the progress of its work, the log records:

- each login of the Admin, and each failed one
- each Room that was closed, reopened or erased, and each erased Model
- each restriction the Admin lifted, and each API Key they removed

It never holds an email address, a login code or a secret of an agent. It never holds a Room's link or its invite link either, because they would let its reader in. There is one exception: when `state.json` is moved, the log prints the link of First Room Ever, because nobody else knows it.

## Counting visits

To count visits with [Plausible](https://plausible.io), set `PLAUSIBLE_SCRIPT_URL` to the script URL from your site's snippet. Every full page but the admin pages and those for logging in then loads it. Without it, Dictastorm tracks nothing.
