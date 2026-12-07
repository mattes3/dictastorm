# Anthropic API keys and rate limits for many Models at once

Research for [#16](https://github.com/mattes3/dictastorm/issues/16). Facts only, read from Anthropic's docs and terms on 2026-12-07. The decision on per-Room keys belongs to [#17](https://github.com/mattes3/dictastorm/issues/17).

## What `src/claude.ts` sends

- Model `claude-opus-5-5` (overridable by `CLAUDE_MODEL`), non-streaming, `max_tokens: 16000`.
- Beta endpoint with `betas: ["server-side-fallback-2026-07-01"]` and `fallbacks: "default"`.
- `output_config: { effort: "low", format: json_schema }`.
- Prompt caching: one `cache_control` breakpoint on the system prompt (INSTRUCTIONS plus the glossary), one on the earlier Statements. The current Model and the new Statement come after the last breakpoint, so they are uncached input.
- One shared client built with `new Anthropic({ timeout: 120_000 })`, so one key from `ANTHROPIC_API_KEY` for every Room. The SDK retries 429 and 5xx twice by default.
- It maps `AuthenticationError` to "invalid API key" and every `RateLimitError` to "rate limited, try again later".

## 1. Rate limits for Claude Opus 5.5

Source: [Rate limits](https://platform.claude.com/docs/en/api/rate-limits).

The standard tiers are now named Start, Build, Scale and Custom (the old Tier 1 to 4 names are gone).

| Tier | RPM | ITPM | OTPM | Monthly spend cap |
| --- | --- | --- | --- | --- |
| Start | 4,000 | 2,000,000 | 400,000 | $500 |
| Build | 10,000 | 5,000,000 | 1,000,000 | $1,000 |
| Scale | 13,000 | 10,000,000 | 2,000,000 | $200,000 |
| Custom | by arrangement | | | none |

- Claude Opus 5.5 has its own limit row. It does not share a bucket with Opus 5 or Opus 4.x.
- "New organizations and organizations with limited usage history may start in the Evaluation tier, with limits below the standard limits shown on this page." The page gives no numbers for the Evaluation tier.
- Limits use a token bucket. "A rate of 60 requests per minute (RPM) might be enforced as 1 request per second. Short bursts of requests can exceed the limit."
- **Cache-aware ITPM:** `input_tokens` and `cache_creation_input_tokens` count toward ITPM; `cache_read_input_tokens` do not.
- **OTPM** counts only the tokens actually generated. "The `max_tokens` parameter does not factor into OTPM rate limit calculations."
- **Ramp limits:** "After a sharp increase in usage, requests can return a 429 error even while you're under your ITPM and OTPM rate limits. A burst of requests within a few seconds can also count as a sharp increase." The limit is the organization's recent per-minute peak plus a step; the step and the starting amount "vary by model and can change" and are not published. Error code `ramp_limit_exceeded`. Advice: start bulk jobs at a low rate and spread requests evenly.
- Rate limits are shared across all `inference_geo` values.
- **Server-side fallback:** "Every attempt that runs, including one that declined, counts against its own model's rate limits." A rate limit on the requested model is returned as is, not retried on the fallback model. If the fallback model is rate limited, the API returns the refusal, with `stop_details.recommended_model` as a hint. A refusal "still counts against your rate limits". Source: [Refusals and fallback](https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback).

## 2. Per key, per workspace or per organization

**Rate limits and spend caps: per organization, optionally narrowed per workspace. Never per key.**

- "Limits are set at the organization level." Organizations can set lower spend and rate limits for each workspace; "If not set, workspace limits match the organization's limit" and "Organization-wide limits always apply, even if workspace limits add up to more." ([Rate limits](https://platform.claude.com/docs/en/api/rate-limits#setting-lower-limits-for-workspaces))
- So two Rooms whose keys come from the same organization share one set of limits. Rooms whose keys come from different organizations each get their own.

**Prompt caching: per workspace on the Claude API.** ([Prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching))

- "Different organizations never share caches, even if they use identical prompts."
- "On the Claude API, Claude Platform on AWS, and Microsoft Foundry, caches are also isolated between workspaces."
- So a Room with a key from another workspace pays its own cache write for the shared system prompt, even though the prompt is byte-identical.
- Minimum cacheable prefix on Claude Opus 5.5 is 512 tokens. Default lifetime is 5 minutes, refreshed free on each hit, measured from the start of the request. Opus 5.5 prices: input $4/MTok, 5-minute cache write $5/MTok, 1-hour write $8/MTok, cache read $0.20/MTok (0.05x).
- "A cache entry only becomes available after the first response starts. If you need cache hits for parallel requests, wait for the first response before sending subsequent requests."

**Keys themselves.** ([Developer API keys](https://platform.claude.com/docs/en/manage-claude/api-keys))

- Three key types: personal key (acts as a person; stops working when they leave the organization), service account key, and legacy workspace key.
- A personal or service account key is scoped to one workspace **or to the organization**. An organization-scoped key must send `anthropic-workspace-id` on every Claude API request; without it the API returns 400 `invalid_request_error` ("This API key is not scoped to a workspace, so this request must include the anthropic-workspace-id header ...").
- Keys can carry an expiration (presets from 3 hours to 30 days, a custom date, or never). An expired key returns 401 `authentication_error` and cannot be turned back on.
- The `anthropic-workspace-id` response header says which workspace a request counted against.

## 3. Checking a pasted key, and the errors

### Cheapest checks

| Call | Cost | What it proves | Source |
| --- | --- | --- | --- |
| `GET /v1/models` (or `GET /v1/models/claude-opus-5-5`) | Not a model call; the docs state no price | The key authenticates and, for an organization-scoped key, the workspace header is right. Lists only models the organization can use. | [List Models](https://platform.claude.com/docs/en/api/models/list), [Errors 404](https://platform.claude.com/docs/en/api/errors) |
| `POST /v1/messages/count_tokens` with `model: "claude-opus-5-5"` | "Free to use" | Same as above, plus that the organization can use this model. Separate RPM limit (Start 5,000; Build 10,000; Scale 20,000) that does not touch Messages limits. | [Token counting](https://platform.claude.com/docs/en/build-with-claude/token-counting#pricing-and-rate-limits) |
| `POST /v1/messages` with a tiny prompt | A few tokens at Opus 5.5 rates | Also that the organization can pay right now (credit, spend caps). Response headers `anthropic-ratelimit-*` show the organization's limits. | [Rate limits, response headers](https://platform.claude.com/docs/en/api/rate-limits#response-headers) |

The docs do not say whether `/v1/models` or `count_tokens` refuse a key whose organization has no credit or has hit its spend cap. Only a real Messages call is documented to fail in those cases.

### Errors

Sources: [Errors](https://platform.claude.com/docs/en/api/errors), [Rate limits](https://platform.claude.com/docs/en/api/rate-limits), [`ErrorDetails`](https://platform.claude.com/docs/en/api/$shared).

| Situation | Status | `error.type` | `error.details.error_code` | `retry-after` |
| --- | --- | --- | --- | --- |
| Bad, revoked or expired key | 401 | `authentication_error` | none | no |
| Organization-scoped key without `anthropic-workspace-id` | 400 | `invalid_request_error` | none | no |
| Key's owner lacks a role that may send Messages | 403 | `permission_error` | none | no |
| Model not available to the organization | 404 | `not_found_error` | none | no |
| Rate limit (RPM, ITPM, OTPM) | 429 | `rate_limit_error` | none | yes |
| Ramp limit | 429 | `rate_limit_error` | `ramp_limit_exceeded` | yes |
| Tier's monthly spend cap reached | 429 | `rate_limit_error` | `enforced_spend_limit_reached` | **no**; fails until 00:00 UTC on the 1st of next month |
| Spend limit the organization or workspace set itself | 400 | `invalid_request_error` | none; message starts "You have reached your specified (workspace) API usage limits" | no |
| Billing or payment problem | 402 | `billing_error` | none | no |
| No credit left | not documented | not documented | none | — |
| Organization disabled for trust and safety | 400 | — | `organization_on_hold` (with optional `appeal_url`) | no |
| API overloaded | 529 | `overloaded_error` | none | — |

- For an exhausted balance the docs give only the message: "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits." ([API credits for Max, Ultra, and Team plans](https://platform.claude.com/docs/en/about-claude/api-credits-for-subscribers#when-credits-run-out)). They give no status code or error code for it. Messages must not be matched in code ("Its wording can change, so don't match on it").
- The SDK retries 408, 409, 429 and 5xx twice unless `x-should-retry` says otherwise, and waits `retry-after` when present. A spend-cap 429 "keeps failing until access resumes, so limit your retries after a 429."
- In the TypeScript SDK, 402 has no dedicated class; catch `APIError` and compare `status`.
- Every error body carries `request_id` (`requestID` on the TypeScript error).

## 4. Terms and guidance for apps that accept keys from their users

**No Anthropic page found that addresses apps which ask users to paste their own API key.** What the sources do say:

- [Commercial Terms](https://www.anthropic.com/legal/commercial-terms):
  - A.1 allows using the Services "to power products and services Customer makes available to its own customers and end users".
  - D.4 forbids reselling the Services "except as expressly approved by Anthropic".
  - D.5: "Customer is responsible for all activity under its account", and must notify Anthropic if it believes the account is compromised.
  - D.3: the Customer must tell its Users that factual assertions in Outputs should not be relied on.
- [Developer API keys](https://platform.claude.com/docs/en/manage-claude/api-keys#keep-a-key-safe): "Keep keys out of source control, client-side code, and prompts." Store keys in a secrets manager, rotate them, disable leaked ones. Expiration and IP allowlisting (beta) limit a leaked key.
- [Authentication, browser-based applications](https://platform.claude.com/docs/en/manage-claude/authentication#browser-based-applications): call the API from your back end, not from the browser. A request that carries an `Origin` header needs `anthropic-dangerous-direct-browser-access: true`, and some organizations (ZDR, CMEK) reject such requests with a 401 even for a valid key. A back end that forwards a browser request as it is keeps the `Origin` header.

**The sanctioned alternative: Claude Platform OAuth with Linked billing (beta).** ([Linked billing](https://platform.claude.com/docs/en/manage-claude/oauth-apps/linked-billing), [Claude Platform OAuth](https://platform.claude.com/docs/en/manage-claude/oauth-apps/overview))

- "Linked billing lets your customers pay for the Claude usage in your product through their own Claude organization." The customer clicks a link button, an Admin or Billing member approves the app on `auth.claude.com` (OAuth code flow with PKCE), and may set a monthly spend cap for the app.
- The app sends requests as its own operator service account with header `anthropic-user-profile-id` and body `billing_policy: { bill_to: "user_profile" }`, beta header `user-profiles-billing-2026-10-01`. A per-customer OAuth access token can bill only that customer.
- **Limits stay with the app's organization.** "Requests that you bill to a customer still run in your organization": your rate limits, usage tier, model access, monthly spend cap, data retention and encryption keys apply; the customer's ZDR, BAA, CMEK and IP allowlist do not. Billed usage does not count toward your spend cap, but hitting your cap stops the customer's requests too.
- Requirements: the app needs an OAuth app registered by an Admin and an OpenID Connect identity provider (Workload Identity Federation; there are no client secrets). The app's organization and every customer's organization must pay Anthropic directly (prepaid credits or invoice). Not eligible: organizations billed through AWS, Google Cloud or Azure marketplaces, and organizations with only a Claude subscription. Promotional credits, including the monthly API credits of Max, Ultra and Team plans, cannot pay.
- Messages API only, no Message Batches, no billable code execution. Not for customers needing HIPAA, FERPA or CMEK coverage.
- Refusals: if the customer cannot be billed the request is refused (402 with `linked_organization_spend_limit_reached`, or `linked_organization_billing_unavailable`, `user_profile_billing_not_authorized`), never silently billed to the app.
- It is a Beta Service under the Commercial Terms, the Service Specific Terms and the [Linked Billing Beta Terms](https://www.anthropic.com/legal/linked-billing-terms): "Bill a customer only for the usage that they direct you to make."

## Open points the docs leave open

- Numbers for the Evaluation tier and for ramp-limit steps and starting amounts.
- Status code and error code for a request when the organization's credit balance is empty (outside Linked billing).
- Whether `GET /v1/models` and `count_tokens` fail for an organization with no credit or at its spend cap.
