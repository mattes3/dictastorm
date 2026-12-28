# The Admin logs in with one secret from the environment

Dictastorm has no accounts: whoever has a Room's link may enter it. The Admin needs more than a link, because they see all Rooms and may close and erase them, also from a phone. We decided that an installation has one Admin role, proved by one long secret in `ADMIN_SECRET`. A login page exchanges it for a cookie that lasts 12 hours. We chose this because it needs no table of users, no registration and no recovery, and because whoever can set the secret controls the installation anyway. Decided in #113.

## Consequences

- Without `ADMIN_SECRET`, the admin pages don't exist. A secret shorter than 32 characters stops the start, so guessing it is hopeless.
- Every process can check a login by itself ([ADR 0006](0006-stateless-server-all-state-in-postgres.md)). Changing the secret ends every login, which is the way out if a phone is lost.
- Several people can only share the secret. The log can't say which of them erased a Room.
- A Room's ID is its link, and the link lets anyone read its Models and spend its API Key. So the admin pages never show it, and they use a separate number for each Room.

## Considered Options

- **A terminal app on the server.** SSH would be the login, and nothing privileged would be on the internet. Rejected: the Admin wants to use it from a phone.
- **A passkey.** It can't be phished and is easy on a phone. Rejected for now: it needs a registration, a table of keys and a way back in after losing the device. It can be added later.
- **The reverse proxy protects `/app/admin`.** Rejected: every host would have to configure it, and a mistake would open the admin pages to everyone.
- **Named accounts.** Rejected for now: one person runs an installation.
