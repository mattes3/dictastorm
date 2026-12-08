// The Claude adapter against a stand-in for Claude's HTTP API: no test calls the real API.

import { afterEach, describe, expect, test } from "bun:test";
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

    test("of an empty key asks nobody", async () => {
        const { requests, proposer } = fakeClaude(200, { input_tokens: 12 });
        expect((await proposer.checkApiKey("")).unwrapErr()).toMatchObject({ kind: "noApiKey" });
        expect(requests).toEqual([]);
    });
});
