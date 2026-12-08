// The Claude adapter against a stand-in for Claude's HTTP API: no test calls the real API.

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { ChangeProposer } from "../../application/ports";
import { emptyModel } from "../../domain/model";
import { claudeChangeProposer } from "./claude";

const KEY = "sk-ant-api03-R2D-the-rest-of-the-key-igAA";

/** A stand-in for Claude's HTTP API: it answers every request with `status` and `body`, and keeps the requests. */
function fakeClaude(status: number, body: unknown) {
    const requests: { url: string; apiKey: string | null }[] = [];
    const fetch = async (url: string | URL | Request, init?: RequestInit) => {
        // The SDK sends the key in one of these two headers.
        const headers = new Headers(init?.headers);
        const bearer = headers.get("authorization")?.replace(/^Bearer /, "") ?? null;
        requests.push({ url: String(url), apiKey: headers.get("x-api-key") ?? bearer });
        return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    };
    return { requests, proposer: claudeChangeProposer({ fetch: fetch as typeof globalThis.fetch }) };
}

const hostKey = process.env.ANTHROPIC_API_KEY;
afterEach(() => {
    if (hostKey === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = hostKey;
});

describe("checking an API Key", () => {
    test("counts tokens with the Room's key, never the host's, and takes a key Claude takes", async () => {
        process.env.ANTHROPIC_API_KEY = "sk-ant-api03-the-host-s-own-key";
        const { requests, proposer } = fakeClaude(200, { input_tokens: 12 });
        expect((await proposer.checkApiKey(KEY)).isOk()).toBe(true);
        expect(requests).toEqual([{ url: "https://api.anthropic.com/v1/messages/count_tokens", apiKey: KEY }]);
    });

    test("refuses a key Claude does not take", async () => {
        const { proposer } = fakeClaude(401, {
            type: "error",
            error: { type: "authentication_error", message: "invalid x-api-key" },
        });
        expect((await proposer.checkApiKey(KEY)).unwrapErr()).toMatchObject({ kind: "apiKeyRefused" });
    });

    test("refuses a key that may not use the model", async () => {
        const { proposer } = fakeClaude(403, {
            type: "error",
            error: { type: "permission_error", message: "not allowed" },
        });
        expect((await proposer.checkApiKey(KEY)).unwrapErr()).toMatchObject({ kind: "apiKeyRefused" });
    });
});

/** A Statement to propose changes for; what it says does not matter to a failed call. */
const INPUT = { model: emptyModel(), earlierStatements: [], statement: "uhm" };

/**
 * Claude answering every request with an error: `status`, the error's `type`, its `error_code` if
 * any, and its message. `x-should-retry: false` tells the SDK not to retry, so that a test does not
 * wait out the SDK's two retries.
 */
function failingClaude(
    status: number,
    type: string,
    message: string,
    { code, headers = {} }: { code?: string; headers?: Record<string, string> } = {},
) {
    const fetch = async () =>
        new Response(
            JSON.stringify({
                type: "error",
                error: { type, message, ...(code ? { details: { error_code: code } } : {}) },
            }),
            { status, headers: { "content-type": "application/json", "x-should-retry": "false", ...headers } },
        );
    return claudeChangeProposer({ fetch: fetch as unknown as typeof globalThis.fetch });
}

async function failureOf(proposer: ChangeProposer) {
    return (await proposer.propose(KEY, INPUT)).unwrapErr();
}

describe("sorting a failed call to Claude", () => {
    test("401: the API Key is refused", async () => {
        const error = await failureOf(failingClaude(401, "authentication_error", "invalid x-api-key"));
        expect(error).toMatchObject({ kind: "apiKeyRefused" });
    });

    test("403 permission_error: the API Key is refused", async () => {
        const error = await failureOf(failingClaude(403, "permission_error", "not allowed"));
        expect(error).toMatchObject({ kind: "apiKeyRefused" });
    });

    test("429 enforced_spend_limit_reached: out of credit until the 1st of the month", async () => {
        const error = await failureOf(
            failingClaude(429, "rate_limit_error", "monthly limit reached", { code: "enforced_spend_limit_reached" }),
        );
        expect(error).toEqual({ kind: "outOfCredit", tierSpendCap: true });
    });

    test("400 for the organization's own spend limit: out of credit", async () => {
        const error = await failureOf(
            failingClaude(
                400,
                "invalid_request_error",
                "You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC.",
            ),
        );
        expect(error).toMatchObject({ kind: "outOfCredit", tierSpendCap: false });
    });

    test("402 billing_error: out of credit", async () => {
        const error = await failureOf(failingClaude(402, "billing_error", "payment required"));
        expect(error).toMatchObject({ kind: "outOfCredit", tierSpendCap: false });
    });

    test("an empty credit balance: out of credit", async () => {
        const error = await failureOf(
            failingClaude(
                400,
                "invalid_request_error",
                "Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits.",
            ),
        );
        expect(error).toMatchObject({ kind: "outOfCredit", tierSpendCap: false });
    });

    test("429 with retry-after: Claude is busy", async () => {
        const error = await failureOf(
            failingClaude(429, "rate_limit_error", "rate limited", { headers: { "retry-after": "30" } }),
        );
        expect(error).toMatchObject({ kind: "claudeBusy" });
    });

    test("429 ramp_limit_exceeded: Claude is busy", async () => {
        const error = await failureOf(
            failingClaude(429, "rate_limit_error", "slow down", { code: "ramp_limit_exceeded" }),
        );
        expect(error).toMatchObject({ kind: "claudeBusy" });
    });

    test("529 overloaded_error: Claude is busy", async () => {
        const error = await failureOf(failingClaude(529, "overloaded_error", "Overloaded"));
        expect(error).toMatchObject({ kind: "claudeBusy" });
    });

    test("500 api_error: Claude is busy", async () => {
        const error = await failureOf(failingClaude(500, "api_error", "Internal server error"));
        expect(error).toMatchObject({ kind: "claudeBusy" });
    });

    test("504 timeout_error: Claude is busy", async () => {
        const error = await failureOf(failingClaude(504, "timeout_error", "timed out"));
        expect(error).toMatchObject({ kind: "claudeBusy" });
    });

    test("a request that times out: Claude is busy", async () => {
        // Answers only once the SDK gives up waiting.
        const fetch = (_url: unknown, init?: RequestInit) =>
            new Promise<Response>((_, reject) =>
                init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))),
            );
        const proposer = claudeChangeProposer({
            fetch: fetch as unknown as typeof globalThis.fetch,
            timeout: 5,
            maxRetries: 0,
        });
        expect(await failureOf(proposer)).toMatchObject({ kind: "claudeBusy" });
    });

    test("any other failed call fails the Statement, without Claude's own words", async () => {
        const error = await failureOf(failingClaude(400, "invalid_request_error", "prompt is too long"));
        expect(error).toEqual({ kind: "statement", reason: "Claude could not take this Statement (400)." });
    });

    test("logs Claude's own words once, for the server log", async () => {
        const log = spyOn(console, "error").mockImplementation(() => {});
        try {
            await failureOf(failingClaude(401, "authentication_error", "invalid x-api-key"));
            expect(log.mock.calls).toEqual([
                ["Asking Claude failed (apiKeyRefused): Claude 401 authentication_error: invalid x-api-key"],
            ]);
        } finally {
            log.mockRestore();
        }
    });

    test("logs a failed check of an API Key too", async () => {
        const log = spyOn(console, "error").mockImplementation(() => {});
        try {
            await failingClaude(529, "overloaded_error", "Overloaded").checkApiKey(KEY);
            expect(log.mock.calls).toEqual([
                ["Asking Claude failed (claudeBusy): Claude 529 overloaded_error: Overloaded"],
            ]);
        } finally {
            log.mockRestore();
        }
    });
});
