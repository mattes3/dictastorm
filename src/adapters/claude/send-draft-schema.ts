// Sends the draft of the complete change schema to Claude once, with one short Statement, and prints
// whether Claude took it, how long it took, and the tokens (#83). The size limit of a compiled
// schema has no published number, so only a real request can tell. That request costs money: a
// person runs this with `ANTHROPIC_API_KEY` set. No test and no CI job does.

import Anthropic from "@anthropic-ai/sdk";
import { AsyncResult, Err, Ok, type Result } from "ts-results-es";
import { MODEL } from "./claude";
import { DRAFT_ANSWER_SCHEMA } from "./draft-change-schema";

interface Taken {
    seconds: number;
    model: string;
    stopReason: string | null;
    tokens: { in: number; out: number };
}

/** `schemaRefused`: Claude's verdict on the schema. `callFailed`: anything else, so there is no verdict. */
interface NotTaken {
    kind: "schemaRefused" | "callFailed";
    words: string;
    seconds: number;
}

interface Options {
    /** Stands in for Claude's HTTP API in tests. */
    fetch?: typeof globalThis.fetch;
    /** The time in milliseconds; a test sets it. */
    now?: () => number;
}

export function sendDraftSchema(apiKey: string, { fetch, now = Date.now }: Options = {}): AsyncResult<Taken, NotTaken> {
    // One request only, and time enough for it: compiling a schema may take 3 minutes.
    const client = new Anthropic({ apiKey, fetch, maxRetries: 0, timeout: 600_000 });
    const start = now();
    const seconds = () => (now() - start) / 1000;
    return new AsyncResult(
        client.messages
            .stream({
                model: MODEL,
                max_tokens: 16_000,
                output_config: { effort: "low", format: { type: "json_schema", schema: DRAFT_ANSWER_SCHEMA } },
                system: "Return the changes to an empty event storming Model that the Statement implies.",
                messages: [{ role: "user", content: "The customer adds a pizza to the shopping cart." }],
            })
            .finalMessage()
            .then(
                ({ model, stop_reason, usage }) =>
                    Ok({
                        seconds: seconds(),
                        model,
                        stopReason: stop_reason,
                        tokens: {
                            in:
                                usage.input_tokens +
                                (usage.cache_read_input_tokens ?? 0) +
                                (usage.cache_creation_input_tokens ?? 0),
                            out: usage.output_tokens,
                        },
                    }),
                (e: unknown) => {
                    if (!(e instanceof Anthropic.AnthropicError)) throw e;
                    const words = (e instanceof Anthropic.APIError && e.apiMessage) || e.message;
                    const aboutSchema =
                        e instanceof Anthropic.APIError && e.status === 400 && /schema|grammar|compil/i.test(words);
                    const kind = aboutSchema ? ("schemaRefused" as const) : ("callFailed" as const);
                    return Err({ kind, words, seconds: seconds() });
                },
            ),
    );
}

/** What the script prints. */
export function report(result: Result<Taken, NotTaken>): string {
    const time = (seconds: number) => `Time: ${seconds.toFixed(1)} s`;
    if (result.isErr()) {
        const { kind, words, seconds } = result.error;
        const verdict =
            kind === "schemaRefused"
                ? "Claude refused the schema"
                : "The call failed, which says nothing about the schema";
        return `${verdict}: ${words}\n${time(seconds)}\nTokens: none`;
    }
    const { seconds, model, stopReason, tokens } = result.value;
    return (
        `Claude took the schema.\nModel: ${model}, stopped with ${stopReason}\n${time(seconds)}\n` +
        `Tokens: ${tokens.in} in, ${tokens.out} out`
    );
}

if (import.meta.main) {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
        console.error("Set ANTHROPIC_API_KEY to an API key of your own. This makes one small paid call.");
        process.exit(1);
    }
    const result = await sendDraftSchema(apiKey);
    console.log(report(result));
    process.exit(result.isOk() ? 0 : 1);
}
