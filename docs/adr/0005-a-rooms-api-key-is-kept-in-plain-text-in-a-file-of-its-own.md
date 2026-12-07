# A Room's API Key is kept in plain text, in a file of its own

Each Room keeps its API Key on the server ([ADR 0004](0004-each-room-brings-its-own-api-key-kept-on-the-server.md)). We store it in plain text, alone in `DATA_DIR/rooms/<room>/api-key`, readable only by the server's user (mode `0600`). It is never written into `room.json`. Decided in #18.

A file of its own means `room.json` can be read, logged or attached to a bug report without leaking the key. Encryption would guard against a single threat: someone getting `DATA_DIR` without the server's environment, for example from a backup. For that, the host would need a secret they must create, keep safe and never lose. Losing it loses every Room's key.

## Considered Options

- **Encrypted with a secret only the host has.** Not chosen yet. A research ticket weighs it before the spec is written. If it pays off, it replaces this ADR.
- **In plain text inside `room.json`.** Rejected: every look at a Room's file would show its key.
