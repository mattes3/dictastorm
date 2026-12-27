# Limits of Claude's structured answer

Research for [#69](https://github.com/mattes3/dictastorm/issues/69). It asks whether Claude's change list can also carry fields, domain types, references between Models and business rules.

Researched on 2026-12-27 from Anthropic's documentation and the source of `@anthropic-ai/sdk` 1.17.0. No call to the Claude API was made. Sections marked **Documented** repeat a source. Sections marked **Inference** are our own conclusions.

## Short answer

- `claude.ts` uses `claude-opus-5-5`. That model allows 24 optional parameters, 16 parameters with a union type and 20 strict tools in one request. There is also a hidden limit on the size of the compiled schema.
- Today's change schema uses 0 of 24, 6 of 16 (7 if the list of change variants counts) and 0 of 20.
- Nullable fields are the scarce resource, not the number of operations. Each nullable field costs one of the 16.
- The larger change list probably fits in one schema if it stays flat and every new field is required and rarely nullable. Only a real request can prove it, because the size limit has no published number.
- A larger schema costs a slower first request, a few hundred more input tokens and one new prompt cache entry per schema change. None of that is a reason to split the call.

## 1. The limits

### Documented: numbers

Claude 5.5 and earlier models have stricter limits than later ones.

| Limit per request            | Opus 5.5 and earlier | Later models, e.g. Opus 5.6 |
| ---------------------------- | -------------------- | --------------------------- |
| Tools with `strict: true`    | 20                   | 256                         |
| Optional parameters          | 24                   | no explicit limit           |
| Parameters with a union type | 16                   | no explicit limit           |
| Size of the compiled schema  | yes, no number given | yes, no number given        |
| Time to compile the schema   | 180 seconds          | 180 seconds                 |

Sources: [earlier models, complexity limits](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models#complexity-limits) for Opus 5.5, and [schema rules, complexity limits](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules#schema-complexity-limits) for the rest.

- An optional parameter is one that is not listed in `required`. Each "roughly doubles a portion of the grammar's state space" ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models#complexity-limits)).
- A union type is `anyOf` or a type list such as `["string", "null"]`. Unions are "especially expensive because they create exponential compilation cost" ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models#complexity-limits)).
- The limits count the total over the JSON output schema and all strict tools of one request. Splitting a schema into several strict tools does not raise them ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models#complexity-limits)).
- Optional parameters, unions, nested objects and the number of tools add up to the compiled size. A schema can meet all explicit limits and still get a 400 with `Schema is too complex for compilation.` ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules#additional-internal-limits)).

### Documented: JSON Schema features

All from [schema rules, JSON Schema limitations](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules#json-schema-limitations). They also apply to strict tools and, with small differences, to Opus 5.5 ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models#schema-rules)).

- **Works:** the basic types, `enum` and `const` with simple values, `anyOf`, `allOf` (limited), `$ref` with `$defs`, `required`, `pattern` (limited), some string formats, and `minItems` of 0 or 1.
- **Gives a 400:** recursive schemas in `$defs`, `oneOf`, `not`, `anyOf` next to `type` or `properties`, external `$ref`, `minimum`, `maximum`, `multipleOf`, other array constraints, and `additionalProperties` other than `false`.
- **Accepted but not enforced:** `minLength` and `maxLength`.
- **Recursion:** the docs say to return a tree as a flat array in which each item names its parent. On Opus 5.5, `"$ref": "#"` is accepted, but the value comes back empty or invalid without an error ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models#schema-rules)).
- **Maps:** an object with unknown keys always comes back as `{}`. Use an array of `{key, value}` items ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules#objects-with-arbitrary-keys)).
- **Nesting depth:** no number is given. Deep nesting only counts through the compiled size.

### Documented: behaviour that matters for a larger change list

- On Opus 5.5 the capitalization of an `enum` or `const` value can differ from the schema ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models#enum-value-casing)).
- An array can stop after its first item when the last property of each item is long free text. The fix is to list a short required property after it ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/troubleshooting#an-array-stops-after-its-first-item)). A list of business rules has exactly this shape.
- Claude can skip an optional property even when it has a value for it. The docs advise a required property that allows `null` ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/troubleshooting#a-value-is-made-up-or-missing)). On Opus 5.5 that costs one union.

### Documented: what the SDK does

`output_config.format.schema` is typed as an open object ([`messages.ts`](https://github.com/anthropics/anthropic-sdk-typescript/blob/main/src/resources/beta/messages/messages.ts)). The rewriting of unsupported features lives in a separate function, [`transform-json-schema.ts`](https://github.com/anthropics/anthropic-sdk-typescript/blob/main/src/lib/transform-json-schema.ts), which only the schema helpers call. That function checks no complexity limit. `claude.ts` passes a raw schema to `create()`, so the API sees it as written.

## 2. Where today's schema stands

This was counted by a script that captured the request `claude.ts` builds and walked its schema.

| Variant          | Properties besides `op`                                              | Nullable                 | Optional |
| ---------------- | -------------------------------------------------------------------- | ------------------------ | -------- |
| `add_element`    | `id`, `kind`, `label`, `role`, `attachedTo`, `systemUnderDesign` (6) | `role`, `attachedTo` (2) | 0        |
| `rename_element` | `id`, `label` (2)                                                    | 0                        | 0        |
| `remove_element` | `id` (1)                                                             | 0                        | 0        |
| `add_link`       | `from`, `to`, `command` (3)                                          | `command` (1)            | 0        |
| `remove_link`    | `from`, `to`, `command` (3)                                          | `command` (1)            | 0        |
| `set_role`       | `id`, `role` (2)                                                     | `role` (1)               | 0        |
| `set_title`      | `title` (1)                                                          | `title` (1)              | 0        |
| **Total**        | **18**                                                               | **6**                    | **0**    |

With 7 `op` properties and the 3 at the top (`language`, `changes`, `summary`) there are 28 properties in 8 objects.

| Limit on Opus 5.5           | Used                          | Left    |
| --------------------------- | ----------------------------- | ------- |
| Optional parameters (24)    | 0                             | 24      |
| Union-typed parameters (16) | 6 or 7                        | 10 or 9 |
| Strict tools (20)           | 0                             | 20      |
| Recursion                   | none                          | -       |
| Unsupported features        | none                          | -       |
| Compiled size, compile time | not published, accepted today | unknown |

**The 7th union.** The items of `changes` are an `anyOf` over the 7 variants. The docs speak of "parameters that use `anyOf`". They don't say whether array items count. Plan with 7. More variants make this one `anyOf` longer but add no new one.

### Inference: a sketch of the larger change list

This is only a sketch to test the budget, not a design.

| Possible change                                                                 | New nullable fields |
| ------------------------------------------------------------------------------- | ------------------- |
| Set the fields of an Element: a list of `name`, `type`, `many`, `refersTo`      | 1 (`refersTo`)      |
| Add a domain type: `id`, `kind`, `name`, `owner`, `partOf` and a list of fields | 2                   |
| Set the operations of a domain type: `name`, a list of parameters, `returns`    | 2                   |
| Rename or remove a domain type                                                  | 0                   |
| Add or remove a reference to another Model                                      | 0                   |
| Add or remove a business rule: `id`, `about`, `text`                            | 0                   |
| **Total**                                                                       | **5**               |

That makes 11 or 12 of 16. It fits, but it leaves only 4 or 5. The count assumes that a shared field schema counts again at each use. The docs don't say how `$ref` is counted.

## 3. Ways to stay within the limits

### Documented advice

The docs name three steps, in this order: make only critical tools strict, flatten nested structures, split into several requests. For Opus 5.5 they add: use fewer optional parameters, and let Claude give a default explicitly ([troubleshooting](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/troubleshooting#tips-for-reducing-schema-complexity), [earlier models](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models#complexity-limits)).

### Inference: the trade-offs in Dictastorm

**A. One flat schema with fewer nullable fields (recommended).**

- Replace `null` by an explicit value: `role` gets `"none"` next to `"trigger"` and `"outcome"`, and an empty string means "no Command". Replacing all six frees all six unions.
- Or split a variant. A separate "add Hot Spot" change would take `attachedTo` out of `add_element`.
- Refer to things by ID and keep lists flat, as the Model does for Elements and Links. A domain type names its owner. Nothing nests deeper than change, field list, field. This also avoids recursion.
- For: one call, one change list, accepted or rejected as a whole, and Undo keeps working. Claude can add a Component and its domain types together.
- Against: the adapter must turn `"none"` and `""` back into `null`, and the instructions must say so.

**B. Several strict tools.**

- The limits are shared by all strict tools, so this frees no unions.
- Opus 5.5 rejects forced tool use with a 400 ([source](https://platform.claude.com/docs/en/agents-and-tools/tool-use/define-tools#forcing-tool-use)). Claude could then answer in text without calling a tool.
- The changes would arrive as separate calls that must be joined into one ordered list, and strict inputs don't guarantee property order ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules#property-ordering)).
- Tools add a system prompt of 286 tokens on Opus 5.5 ([source](https://platform.claude.com/docs/en/about-claude/pricing#tool-use-pricing)).
- Not worth it here.

**C. No strict schema, with validation on the server.**

- Non-strict tools don't count toward the strict tool limit ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models#complexity-limits)). A schema written only into the instructions meets no schema limit at all.
- Without strict mode Claude may return wrong types or leave out required fields ([source](https://platform.claude.com/docs/en/agents-and-tools/tool-use/strict-tool-use#why-strict-tool-use-matters-for-agents)).
- `applyChanges` already checks the domain rules, and a rejected change list gets one more try. But it trusts most value types today, so a full shape check would be new code. Each shape error would use up the one retry.
- A good fallback if A hits the hidden size limit. A mix is also possible: keep the schema strict, but let the rarely used parts be plain text that the server parses.

**D. Two calls, one per layer.**

- Each request has its own budget, so each schema stays small.
- If one Statement needs both layers, the wait roughly doubles, because the second call needs the result of the first. The two change lists must still be accepted together, and the retry gets harder.
- If the Modeler's Statement clearly belongs to one layer, one call with that layer's schema is enough. That depends on a decision the map still has open.
- Each schema and instruction text has its own prompt cache entry (section 4).

**E. A later model.**

- Opus 5.6 has no explicit limit on unions or optional parameters, at the same price ([pricing](https://platform.claude.com/docs/en/about-claude/pricing#model-pricing)). The hidden size limit stays.
- It can stop with `schema_enforcement_failed`, which `claude.ts` does not handle by name today ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/troubleshooting#schema-enforcement-failed)).
- `claude.ts` sends `fallbacks: "default"`. If the schema is over the limits of the fallback model, the API gives no early error and the refusal stands ([source](https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/server-side-fallback/responses#structured-outputs-and-strict-tool-use)). A host can also choose an earlier model with `CLAUDE_MODEL`. So the limits of Opus 5.5 are still the ones to design for.

**Recommendation:** take A. Set a budget of at most 12 unions and 0 optional parameters, and guard it with a unit test that counts them. Keep C in reserve. Before the schema is final, send it once to the real API to check the hidden size limit.

## 4. What a larger schema costs

### Documented: compiling

For Opus 5.5 ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/earlier-models#grammar-compilation-and-caching)):

- The first request with a new schema waits while the grammar compiles.
- The compiled grammar is cached for 24 hours from its last use.
- A change to the schema's structure makes it compile again. A change to a `description` does not.

For all models:

- An organization that uses up its share of compile time gets a 429 with `schema_compilation_rate_limit_exceeded` ([source](https://platform.claude.com/docs/en/api/errors)).

On Opus 5.6 a changed `description` also compiles again, and the same schema can compile more than once ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs/schema-rules#schema-compilation)).

### Documented: tokens and the prompt cache

- The API adds a system prompt that explains the output format. It raises the input tokens "slightly" and is billed as input ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs#considerations)).
- Changing `output_config.format` invalidates the prompt cache "for that conversation thread" ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs#considerations)).
- Opus 5.5 costs $4 per million input tokens, $5 for a 5-minute cache write, $0.20 for a cache read and $20 for output ([source](https://platform.claude.com/docs/en/about-claude/pricing#model-pricing)).
- Prompt caches are never shared between organizations ([source](https://platform.claude.com/docs/en/build-with-claude/prompt-caching#cache-storage-and-sharing)).
- The cache cannot be warmed with `max_tokens: 0` while `output_config.format` is set ([source](https://platform.claude.com/docs/en/build-with-claude/prompt-caching#pre-warming-the-cache)).

### Inference: what that means here

- **Compile time.** The schema is a constant, so it compiles after a release that changes it, and again after 24 hours without use. Building the schema per Model, e.g. with the Model's IDs as an `enum`, would compile again and again. Don't do that.
- **Timeout.** `claude.ts` gives up after 120 seconds and the SDK then retries. The API allows 180 seconds to compile. A schema near that limit would show up as "Claude is busy". A schema that is too complex gives a 400, which `claude.ts` reports as the Statement's own failure.
- **Tokens.** Today's schema is 2,175 characters of compact JSON, roughly 500 to 700 tokens at 3 to 4 characters per token. A schema twice that size adds about as much again. That is about $0.003 per Statement uncached and about $0.0001 from the cache. Longer instructions and a larger Model in the request will cost more than the schema.
- **Prompt cache.** A fixed schema costs one cache miss per organization after each release. Two schemas used in turn need two cache entries, each of which must be used within 5 minutes to stay alive.
- **Output.** A transformation of a whole Model writes many changes at once. Thinking and answer share the 16,000 `max_tokens`, so a long change list may be cut off. This may bind before the schema limits do.

## 5. What we could not find

- The number behind the hidden limit on the compiled size, or a way to measure a schema against it. Token counting works "without compiling the schema" ([source](https://platform.claude.com/docs/en/build-with-claude/structured-outputs#feature-compatibility)), so it cannot test this.
- Typical compile times. Only the 180-second limit is published.
- Whether an `anyOf` on array items counts as a union-typed parameter, and how a shared `$ref` is counted.
- Whether the compiled grammar is cached per organization or for everyone. This matters because each Room brings its own API Key.
- The exact size of the added system prompt, and whether it sits before or after our cached instructions. The log line in `claude.ts` with the cache tokens would show it.
