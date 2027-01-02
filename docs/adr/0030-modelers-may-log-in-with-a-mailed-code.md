# Modelers may log in, with a code that Dictastorm mails

Dictastorm didn't know who a Modeler is: a browser only remembered a name. So it can't show a Modeler their Rooms on another device, and a Room can't let in only certain people. We decided that a Modeler can log in with their email address and a code that Dictastorm mails to it. [Better Auth](https://better-auth.com/) keeps the logins. Decided in #149.

_Amended by [ADR 0038](0038-agents-are-connected-through-oauth-with-an-address-of-their-own.md): Better Auth also keeps the connections of coding agents. Still none of its own endpoints has a URL, and ADR 0038 lists the ones that we have for agents._

## Login is optional, twice

- **For an installation.** Login is on when `LOGIN_SECRET` is set. It needs a mail service, which not everyone who runs Dictastorm has. Without the secret, no page speaks of a login and its URLs don't exist.
- **For a Modeler.** A group in a workshop wants to open a link and start. Whoever doesn't log in can do everything they could before.

## Why Better Auth

A login has many places to get wrong: codes that work twice, cookies that can be forged, logins that outlive a log-out. Better Auth has solved these, keeps its data in our Postgres, and needs no other service. It runs in our process, so an installation still consists of the same containers.

We use only a part of it:

- None of its endpoints has a URL. Our own routes call it on the server, so the pages need no script and nothing is reachable that we don't use. Its rate limiter works only on its endpoints and by IP address, which a reverse proxy hides, so we have our own limits.
- It would also swallow an error when a mail can't be sent. So it only makes and checks the codes, and we mail them.
- Its cookie cache is off. Each request that needs to know the Modeler asks Postgres, so a log-out counts at once in every process ([ADR 0006](0006-stateless-server-all-state-in-postgres.md)).
- Its words "user", "account" and "session" stay in `src/adapters/better-auth/`.

## Why a second pool

Better Auth's Postgres setup expects a pool of `pg`, and the rest of Dictastorm uses `Bun.sql`. The community adapters for `Bun.sql` are too young for a login. `pg` was already installed through pg-boss. So the logins have a pool of their own, with at most 5 connections per process. A login can't take part in a transaction of ours. It doesn't have to: tables that belong to a login refer to `logins (id)` with `ON DELETE CASCADE`.

## The limits

- A code has 8 digits and works once, for 20 minutes and for 3 wrong tries. The time is that long because some mail scanners hold a mail back for many minutes. It makes guessing no easier: the tries and the number of codes limit that.
- At most 5 codes an hour are mailed to one address, and 300 an hour by the whole installation. So somebody who keeps guessing has 15 tries an hour for one address, among 100 million codes.
- Postgres counts all of this, so the limits hold across processes.
- The price: a stranger can use up the codes of an address for an hour, or those of the installation. Then nobody new gets in there, but who is logged in stays logged in, and everybody can go on without a login.

## Consequences

- The database holds email addresses. "Delete my login" erases the address, the name and all logins. Codes, and the addresses they were mailed to, are only there as keyed hashes. Backups keep what they have until they expire.
- The name belongs to the login. Without one, the browser's cookie has it, as before.
- A login lasts 30 days on a device, and starts anew when the Modeler comes back.
- A new `LOGIN_SECRET` ends every login on every device, but keeps names and addresses.
- A new version of Better Auth may need other columns. Its CLI writes the SQL, and that becomes a new migration of ours. Migration 012 says how.
- The Admin's login stays as it is ([ADR 0020](0020-the-admin-logs-in-with-one-secret-from-the-environment.md)).

## Considered Options

- **A magic link.** Rejected: it logs in the browser that opens the mail, which may be on another device, and mail scanners can use it up.
- **GitHub and Google.** Rejected for now: each installation would have to register an app with them, and not every Modeler has an account there.
- **A password.** Rejected: it needs a registration and a way to reset it, which needs mail anyway.
- **Our own login.** The Admin's is small enough for that. This one is not.
- **Better Auth's own endpoints and its client.** Rejected: the pages would need its script, and most of the endpoints would be open for nothing.
