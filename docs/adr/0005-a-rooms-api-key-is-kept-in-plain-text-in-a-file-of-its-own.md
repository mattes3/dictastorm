# A Room's API Key is kept in plain text, in a file of its own

_Superseded by [ADR 0006](0006-stateless-server-all-state-in-postgres.md): the API Key now lives in a Postgres table of its own. The reasons below still hold._

Each Room keeps its API Key on the server ([ADR 0004](0004-each-room-brings-its-own-api-key-kept-on-the-server.md)). We store it in plain text, alone in `DATA_DIR/rooms/<room>/api-key`, readable only by the server's user (mode `0600`). It is never written into `room.json`. Decided in #18.

A file of its own means `room.json` can be read, logged or attached to a bug report without leaking the key. Encryption would guard against a single threat: someone getting `DATA_DIR` without the server's environment, for example from a backup. For that, the host would need a secret they must create, keep safe and never lose. Losing it loses every Room's key.

Two cheap steps cover part of what encryption would: `DATA_DIR/rooms` is created with mode `0700`, and the README says that `DATA_DIR` holds API Keys, so its backups need the same care. Also, Dictastorm deletes an API Key that hasn't been used for 30 days. A request to Claude with the key counts as use, and so does pasting it. `room.json` keeps the time of last use, and the server checks on start-up and once a day. A stale key in a backup or an abandoned Room then expires on its own. Decided in #24.

## Considered Options

- **Encrypted with a secret only the host has** (HKDF-SHA-256 to AES-256-GCM via Web Crypto). Rejected: it stops only someone who gets `DATA_DIR` without the secret, and it does nothing against anyone with the Room's link. Every host would have to make, supply, back up and never lose a new secret, while a leaked API Key can be revoked in the Claude Console. The [research](https://github.com/mattes3/dictastorm/blob/research/encrypting-api-keys/research/encrypting-api-keys.md) spells out the scheme, should backups become a real threat.
- **In plain text inside `room.json`.** Rejected: every look at a Room's file would show its key.
