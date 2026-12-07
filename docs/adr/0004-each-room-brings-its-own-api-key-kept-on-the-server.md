# Each Room brings its own API Key, kept on the server

Modelers pay for Claude, not whoever hosts Dictastorm. So each Room has one API Key, pasted by a Modeler and used for every Model on its Wall. The server keeps it with the Room. Dictastorm never reads the host's `ANTHROPIC_API_KEY`. A Room without an API Key cannot take Statements. Decided in #17.

We chose this because Anthropic's rate limits and spend caps apply per organization, never per key, so smaller scopes gain nothing. Whoever has a Room's link may enter, so anyone in the Room may spend, replace or remove its API Key. The full key never goes back to a browser. The page shows only a Console-style hint, so whoever pasted it can recognize it on the Claude platform.

## Considered Options

- **An API Key per Model.** Rejected: two keys from one organization share the same limits, and every new Model would need its own key. A team that needs separate billing opens a second Room.
- **The key only in each Modeler's browser, sent with each Statement.** Rejected: every Modeler would need a key of their own, and Modelers sharing one queue would bill different people. The key would belong to the Modeler, not the Room.
- **The host's `ANTHROPIC_API_KEY` as a fallback.** Rejected: the host would pay for every Room without a key. The Anthropic SDK reads that variable by default, so each client must be given the Room's API Key explicitly.
- **Claude Platform OAuth with Linked billing.** Rejected for now: it is in beta, needs Dictastorm registered as an app, and still applies Dictastorm's own rate limits. It fits if Dictastorm is ever hosted for strangers.
