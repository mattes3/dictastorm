# The change schema needs a Claude 5.6 model

Claude answers a Statement with one change list that keeps to one schema (ADR 0001). Claude limits the size of a compiled schema, and the 5.5 models refuse the one that the DDD Layer needs. So Dictastorm asks `claude-opus-5-6` by default, and keeps one call with the complete schema. A change list is still accepted or rejected as a whole, and the API still enforces its format. Decided in #83.

The limit has no published number, so we sent a draft of the complete schema, and smaller shapes of it, once each:

| Schema                                                           | Shapes | Characters | Result  |
| ---------------------------------------------------------------- | ------ | ---------- | ------- |
| Complete draft, on Opus 5.5                                      | 38     | 10,562     | refused |
| One shape per group of changes, on Opus 5.5 and Sonnet 5.5       | 13     | 5,802      | refused |
| DDD Layer and fields only, on Opus 5.5                           | 31     | 8,912      | refused |
| Event Storming and fields only, on Opus 5.5                      | 12     | 4,053      | taken   |
| Complete draft, on Opus 5.6 and Sonnet 5.6                       | 38     | 10,562     | taken   |
| Draft and half as many changes again, on Opus 5.6 and Sonnet 5.6 | 57     | 16,367     | taken   |

## Consequences

- A host may set `CLAUDE_MODEL` to `claude-sonnet-5-6` or a later model. An older model works only until the changes for the DDD Layer are in the schema. After that, every Statement fails with it.
- A test keeps the schema below 16,000 characters, a size that both 5.6 models took. Characters only stand in for the compiled size, so a schema of another shape is sent once by hand before it is relied on. Any dictated Statement sends it. The draft and its script are gone since every slice has its changes in the schema (#96), which now has 42 shapes and about 11,400 characters.
- Opus 5.6 needs 30 days of data retention. An organization without it can't use its API Key with this model, unless Anthropic has cleared it. Sonnet 5.6 has no such rule, but the model is the host's choice, not the Room's.
- When Claude declines a Statement for safety, the API may ask an older model instead. That model can't take the complete schema, so the Statement then fails.

## Considered Options

- **Two calls, one per Layer.** Rejected: on Opus 5.5 the DDD Layer alone is too large, so it would take three or more. Each call adds waiting time, and their change lists would have to be accepted together.
- **Enforce only the Event Storming changes**, and let the server check the rest, sent as names and values. Opus 5.5 took this. Rejected for now: the server would have to check the shape of every change, and each mistake would use up the one retry. It is the way out if the schema outgrows the 5.6 models too.
- **Fewer, broader shapes.** Rejected: even one shape per group of changes was refused.
