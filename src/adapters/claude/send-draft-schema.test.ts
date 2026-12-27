// The script's parts against a stand-in for Claude's HTTP API: no test sends the draft to the real one.

import { describe, expect, test } from "bun:test";
import { DRAFT_ANSWER_SCHEMA } from "./draft-change-schema";
import { answerEvents, streamed } from "./fake-stream";
import { report, sendDraftSchema } from "./send-draft-schema";

const KEY = "sk-ant-api03-a-key";

/** What the script prints when Claude answers like this, and the requests it made. */
async function run(answer: () => Response) {
    // biome-ignore lint/suspicious/noExplicitAny: the test reads the request as Claude would get it.
    const bodies: any[] = [];
    const fetch = async (_url: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return answer();
    };
    const times = [1_000, 13_345];
    const result = await sendDraftSchema(KEY, {
        fetch: fetch as unknown as typeof globalThis.fetch,
        now: () => times.shift()!,
    });
    return { bodies, printed: report(result), result };
}

const refusing = (status: number, type: string, message: string, code?: string) => () =>
    Response.json(
        { type: "error", error: { type, message, ...(code ? { details: { error_code: code } } : {}) } },
        { status },
    );

describe("sending the draft of the change schema", () => {
    test("says that Claude took it, how long it took, and the tokens", async () => {
        const { bodies, printed } = await run(() => streamed(answerEvents("{}")));
        expect(bodies).toHaveLength(1);
        expect(bodies[0].output_config.format).toEqual({ type: "json_schema", schema: DRAFT_ANSWER_SCHEMA });
        expect(printed).toBe(
            "Claude took the schema.\nModel: claude-opus-5-5, stopped with end_turn\nTime: 12.3 s\nTokens: 12 in, 34 out",
        );
    });

    test("says that Claude refused it as too complex", async () => {
        const { printed, result } = await run(
            refusing(400, "invalid_request_error", "Schema is too complex for compilation."),
        );
        expect(result.isErr()).toBe(true);
        expect(printed).toBe(
            "Claude refused the schema: Schema is too complex for compilation.\nTime: 12.3 s\nTokens: none",
        );
    });

    test.each([
        ["an empty credit balance", 400, "invalid_request_error", "Your credit balance is too low", undefined],
        ["a refused key", 401, "authentication_error", "invalid x-api-key", undefined],
        ["an overload", 529, "overloaded_error", "Overloaded", undefined],
        [
            "the limit on compile time",
            429,
            "rate_limit_error",
            "Too much schema compilation",
            "schema_compilation_rate_limit_exceeded",
        ],
    ])(
        "doesn't take %s for an answer about the schema, and asks only once",
        async (_what, status, type, words, code) => {
            const { bodies, printed } = await run(refusing(status, type, words, code));
            expect(bodies).toHaveLength(1);
            expect(printed).toBe(
                `The call failed, which says nothing about the schema: ${words}\nTime: 12.3 s\nTokens: none`,
            );
        },
    );
});
