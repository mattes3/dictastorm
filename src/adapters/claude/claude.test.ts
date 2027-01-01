// The Claude adapter against a stand-in for Claude's HTTP API: no test calls the real API.

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { ChangeProposer, ProposeInput } from "../../application/ports";
import { applyChanges, type Change, emptyModel, typeTitle } from "../../domain/model";
import { claudeChangeProposer, INSTRUCTIONS } from "./claude";
import { answerEvents, brokenOff, recordingFetch, sse, streamed } from "./fake-stream";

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

test("Claude is told everything that the backend refuses beside a Component that keeps no data", () => {
    const line = INSTRUCTIONS.split("\n").find((l) => l.includes("don't use set_keeps_data"));
    for (const detail of [
        "fields",
        "Entities",
        "Invariants",
        "operations",
        "Finders",
        "factory",
        "only one",
        "Storage Style",
    ]) {
        expect(line).toContain(detail);
    }
});

test("Claude is told the rules of the Storage Style, and to leave what was said first", () => {
    const rules = INSTRUCTIONS.slice(INSTRUCTIONS.indexOf("The Storage Style of a Component:"));
    for (const said of ["Never infer it", "keep what was said first", "a Read Model takes the place of a Finder"]) {
        expect(rules).toContain(said);
    }
});

test("Claude is told that equal names are connected only for Components of the same Bounded Context", () => {
    const rules = INSTRUCTIONS.slice(INSTRUCTIONS.indexOf("# Elements of other Models"));
    for (const said of [
        "The only exception is a Component of the same Bounded Context",
        "exactly one Component",
        "ignoring case",
        "This is only for Components",
        "Stock Item is the one from the Supplier Model",
        "Stock Item now belongs to this Model",
        "can't use an operation of the Aggregate",
    ]) {
        expect(rules).toContain(said);
    }
});

test("Claude is told when to put something into a Module, and never to guess one", () => {
    for (const rule of [
        '"Stock Item belongs to the module Storage" is set_module',
        "Never infer a Module",
        "that says to add the Module on the Bounded Contexts page",
        "asks whether the Module or the Component is meant",
        "set_module {id, module}",
    ]) {
        expect(INSTRUCTIONS).toContain(rule);
    }
});

test("Claude is told when to say what an Actor supplies, and when to leave it to the backend", () => {
    for (const rule of [
        "leave set_actor_origin out for it",
        '"In Promote Employee, the Manager enters the employee ID" is origin "entered"',
        '"A manager promotes another employee" makes it clear',
        '"The sender ID is the customer ID of the Customer" is origin "from_actor"',
        '"The Visitor orders without a customer ID" is origin "left_out"',
        "record the answer at once, so that nobody is asked",
        '"A customer changes their own address"',
        '"A customer sends points to another customer"',
        '"An agent orders for a customer on the phone"',
        "Never guess the answer, and add no Hot Spot for it",
        "is one add_field for each Command",
        "If an Actor sees a Read Model, the inputs of its lookup follow the same rules",
        '"In the Employee File, the manager enters the employee ID"',
        '"Each customer sees their own orders"',
        '"A manager looks up the file of any employee"',
        "or the ID of a Read Model that this Actor sees",
        "set_actor_origin {actor, of, field, origin, fromField}",
    ]) {
        expect(INSTRUCTIONS).toContain(rule);
    }
});

test("Claude is told that what another Model says about an Actor holds here, and is changed there", () => {
    for (const rule of [
        '"actors" has the Actors with the fields that hold here too',
        "return change_field or remove_field with its ID exactly as",
        "The backend then changes nothing",
        'It may be one from "actors" of another Model',
        "Add no Hot Spot for it",
    ]) {
        expect(INSTRUCTIONS).toContain(rule);
    }
});

test("Claude is told to change nothing about Bounded Contexts, and to say where a Modeler does that", () => {
    const rule = INSTRUCTIONS.split("\n").find((l) => l.startsWith("- Bounded Contexts are not dictated"));
    for (const said of [
        "this belongs to the Warehouse context",
        "Warehouse is a Bounded Context",
        "return an empty change list",
        "on the Bounded Contexts page",
        "top of the Model page",
    ]) {
        expect(rule).toContain(said);
    }
    expect(INSTRUCTIONS).toContain('For an empty change list, "no change", unless');
    expect(INSTRUCTIONS).not.toContain("Room dialog");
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
const INPUT: ProposeInput = {
    model: emptyModel(),
    boundedContext: "Default context",
    modules: [],
    otherModels: [],
    earlierStatements: [],
    statement: "uhm",
    inside: null,
};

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

    test("an overload in the middle of the answer: Claude is busy", async () => {
        const overloaded = { type: "error", error: { type: "overloaded_error", message: "Overloaded" } };
        const { proposer } = answeringClaude(() => streamed([...answerEvents("{").slice(0, 3), overloaded]));
        expect(await failureOf(proposer)).toEqual({ kind: "claudeBusy" });
    });

    /** Claude beginning an answer and then reporting an error, which has no HTTP status in a stream. */
    const failingMidAnswer = (type: string, message: string, code?: string) => {
        const error = { type, message, ...(code ? { details: { error_code: code } } : {}) };
        return answeringClaude(() => streamed([...answerEvents("{").slice(0, 3), { type: "error", error }])).proposer;
    };

    test("a spend limit reached in the middle of the answer: out of credit", async () => {
        const spent = (code: string) => failureOf(failingMidAnswer("rate_limit_error", "limit reached", code));
        expect(await spent("enforced_spend_limit_reached")).toEqual({ kind: "outOfCredit", tierSpendCap: true });
        expect(await spent("contract_spend_limit_reached")).toEqual({ kind: "outOfCredit", tierSpendCap: false });
    });

    test("an empty credit balance in the middle of the answer: out of credit", async () => {
        const error = await failureOf(failingMidAnswer("invalid_request_error", "Your credit balance is too low"));
        expect(error).toEqual({ kind: "outOfCredit", tierSpendCap: false });
    });

    test.each(["authentication_error", "permission_error"])(
        "%s in the middle of the answer: the API Key is refused",
        async (type) => {
            expect(await failureOf(failingMidAnswer(type, "not allowed"))).toEqual({ kind: "apiKeyRefused" });
        },
    );

    test("an answer that ends before it is complete: Claude is busy", async () => {
        const { proposer } = answeringClaude(() => streamed(answerEvents("{").slice(0, 3)));
        expect(await failureOf(proposer)).toEqual({ kind: "claudeBusy" });
    });

    test("a connection that breaks in the middle of the answer: Claude is busy", async () => {
        const { proposer } = answeringClaude(() => brokenOff(answerEvents("{").slice(0, 3)));
        expect(await failureOf(proposer)).toEqual({ kind: "claudeBusy" });
    });

    test("an answer that begins but takes longer than the overall limit: Claude is busy", async () => {
        const log = spyOn(console, "error").mockImplementation(() => {});
        // A real server and the real `fetch`, so that giving up works as it does with Claude.
        const server = Bun.serve({
            port: 0,
            fetch: () =>
                new Response(
                    new ReadableStream({
                        start: (stream) => stream.enqueue(new TextEncoder().encode(sse(answerEvents("{").slice(0, 3)))),
                    }),
                    { headers: { "content-type": "text/event-stream" } },
                ),
        });
        try {
            const toServer = (_url: unknown, init?: RequestInit) => fetch(server.url, init);
            const proposer = claudeChangeProposer({ fetch: toServer as typeof globalThis.fetch, overallLimit: 100 });
            expect(await failureOf(proposer)).toEqual({ kind: "claudeBusy" });
            expect(log.mock.calls).toEqual([["Asking Claude failed (claudeBusy): Claude took longer than 0.1 s"]]);
        } finally {
            await server.stop(true);
            log.mockRestore();
        }
    });
});

/** Claude answering every request with the response `answer` makes; it keeps the requests' bodies. */
function answeringClaude(answer: () => Response) {
    const { bodies, fetch } = recordingFetch(answer);
    return { bodies, proposer: claudeChangeProposer({ fetch }) };
}

/** Claude answering with these changes. */
const proposing = (changes: object[]) =>
    answeringClaude(() => streamed(answerEvents(JSON.stringify({ language: "en", changes, summary: "Done" }))));

describe("proposing changes", () => {
    test("streams the answer, with room for a long one", async () => {
        const { bodies, proposer } = proposing([]);
        const proposal = (await proposer.propose(KEY, INPUT)).unwrap();
        expect(proposal).toEqual({ language: "en", changes: [], summary: "Done" });
        expect(bodies).toHaveLength(1);
        expect(bodies[0]).toMatchObject({ stream: true, max_tokens: 64_000 });
    });

    test("turns the explicit values for nothing into what a Change expects", async () => {
        const { proposer } = proposing([
            {
                op: "add_element",
                id: "a",
                kind: "command",
                label: "A",
                role: "none",
                attachedTo: "",
                systemUnderDesign: false,
            },
            { op: "add_link", from: "a", to: "b", command: "" },
            { op: "remove_link", from: "a", to: "b", command: "" },
            { op: "set_role", id: "a", role: "none" },
            { op: "set_title", title: "" },
        ]);
        expect((await proposer.propose(KEY, INPUT)).unwrap().changes).toEqual([
            {
                op: "add_element",
                id: "a",
                kind: "command",
                label: "A",
                role: null,
                attachedTo: null,
                systemUnderDesign: false,
            },
            { op: "add_link", from: "a", to: "b", command: null },
            { op: "remove_link", from: "a", to: "b", command: null },
            { op: "set_role", id: "a", role: null },
            { op: "set_title", title: null },
        ]);
    });

    test("turns an undecided type, an ID that identifies nothing, and no group around a field into null", async () => {
        const field = { name: "extras", allowedValues: [], list: false, optional: false };
        const { proposer } = proposing([
            { op: "add_field", id: "x", of: "a", parent: "", ...field, type: "Undecided", identifies: "" },
            { op: "add_field", id: "y", of: "a", parent: "g", ...field, type: "group", identifies: "" },
            { op: "change_field", id: "x", ...field, type: "id", identifies: "Pizza" },
        ]);
        expect((await proposer.propose(KEY, INPUT)).unwrap().changes).toEqual([
            { op: "add_field", id: "x", of: "a", parent: null, ...field, type: null, identifies: null },
            { op: "add_field", id: "y", of: "a", parent: "g", ...field, type: "group", identifies: null },
            { op: "change_field", id: "x", ...field, type: "id", identifies: "Pizza" },
        ]);
    });

    /** What the user message says, below the instructions. */
    const said = async (input: ProposeInput): Promise<string> => {
        const { bodies, proposer } = proposing([]);
        await proposer.propose(KEY, input);
        return bodies[0].messages[0].content.map((block: { text: string }) => block.text).join("\n");
    };

    test("tells Claude which diagram was open when the Statement was dictated", async () => {
        const model = applyChanges(emptyModel(), [
            { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
        ]);
        const inside = await said({ ...INPUT, model, inside: "cart" });
        expect(inside).toContain('Open diagram: the inside of the component "Shopping Cart" (ID "cart")');
        expect(await said({ ...INPUT, model })).toContain("Open diagram: a View");
    });

    test("tells Claude whether a Modeler typed the Title, and when to change a typed one", async () => {
        const dictated = applyChanges(emptyModel(), [{ op: "set_title", title: "Booking" }]);
        expect(await said({ ...INPUT, model: dictated })).not.toContain("titleTyped");
        expect(await said({ ...INPUT, model: typeTitle(emptyModel(), "Booking") })).toContain('"titleTyped": true');
        const aboutTitle = INSTRUCTIONS.split("\n# The Title\n")[1]!.split("\n# ")[0];
        expect(aboutTitle).toContain("titleTyped");
    });

    test("shows Claude the Room's other Models, and only if there are any", async () => {
        const elements = [{ id: "placed", kind: "domain_event" as const, name: "Order Placed" }];
        const withOthers = await said({
            ...INPUT,
            otherModels: [
                { number: 4, title: "Order", boundedContext: "Default context", elements, identifiables: [] },
            ],
        });
        expect(withOthers).toContain("The Room's other Models:");
        expect(withOthers).toContain("Order Placed");
        expect(await said(INPUT)).not.toContain("other Models");
    });

    test("tells Claude the Modules of this Model's Bounded Context, also if there are none", async () => {
        const modules = [{ number: 3, name: "Storage" }];
        expect(await said({ ...INPUT, boundedContext: "Warehouse", modules })).toContain(
            'The Modules of the Bounded Context "Warehouse":\n[{"number":3,"name":"Storage"}]',
        );
        expect(await said(INPUT)).toContain('The Modules of the Bounded Context "Default context":\n[]');
    });

    test("tells Claude the Bounded Context of this Model and of each other one", async () => {
        const others = [{ number: 4, title: "Order", boundedContext: "Ordering", elements: [], identifiables: [] }];
        const text = await said({ ...INPUT, boundedContext: "Warehouse", otherModels: others });
        expect(text).toContain('Current Model, in the Bounded Context "Warehouse":');
        expect(text).toContain('"boundedContext": "Ordering"');
    });

    test("keeps every other value, an empty label included", async () => {
        const changes = [
            { op: "rename_element", id: "a", label: "" },
            { op: "set_role", id: "a", role: "trigger" },
            { op: "add_link", from: "a", to: "b", command: "none" },
            { op: "set_title", title: "Booking" },
        ];
        const { proposer } = proposing(changes);
        expect((await proposer.propose(KEY, INPUT)).unwrap().changes as object[]).toEqual(changes);
    });

    test("takes a role whose capitalization differs from the schema", async () => {
        const { proposer } = proposing([
            { op: "set_role", id: "a", role: "None" },
            { op: "set_role", id: "a", role: "Trigger" },
        ]);
        expect((await proposer.propose(KEY, INPUT)).unwrap().changes).toEqual([
            { op: "set_role", id: "a", role: null },
            { op: "set_role", id: "a", role: "trigger" },
        ]);
    });

    test("shows Claude its rejected changes as Claude wrote them", async () => {
        const { bodies, proposer } = proposing([]);
        const changes: Change[] = [
            { op: "set_role", id: "a", role: null },
            { op: "add_link", from: "a", to: "b", command: null },
        ];
        const input: ProposeInput = { ...INPUT, rejected: { changes, error: "no Element a" } };
        (await proposer.propose(KEY, input)).unwrap();
        expect(bodies[0].messages[0].content.at(-1).text).toContain(
            '[{"op":"set_role","id":"a","role":"none"},{"op":"add_link","from":"a","to":"b","command":""}]',
        );
    });

    describe("tells Claude why its changes were rejected in the words of its own format", () => {
        const system: Change = { op: "add_element", id: "s", kind: "system", label: "Bank", role: null };
        const outcome: Change = { op: "add_element", id: "c", kind: "command", label: "Pay", role: "outcome" };
        const paid: Change = { op: "add_element", id: "e", kind: "domain_event", label: "Paid", role: null };
        const component: Change = { op: "add_element", id: "k", kind: "component", label: "Cart", role: null };
        const actor: Change = { op: "add_element", id: "a", kind: "actor", label: "Customer", role: null };

        /** What Claude is told after the Model rejected these changes. */
        const toldAbout = async (changes: Change[]) => {
            let error = "";
            try {
                applyChanges(emptyModel(), changes);
            } catch (e) {
                error = (e as Error).message;
            }
            expect(error).toContain("null");
            const { bodies, proposer } = proposing([]);
            (await proposer.propose(KEY, { ...INPUT, rejected: { changes, error } })).unwrap();
            return bodies[0].messages[0].content.at(-1).text as string;
        };

        test.each<[string, Change[], string]>([
            [
                "an Outcome Command to a Component",
                [component, outcome, { op: "add_link", from: "c", to: "k" }],
                'Set its role to "none"',
            ],
            ["an Outcome Command to the System under Design", [outcome], 'Set its role to "none", or'],
            [
                "an Outcome Command with a Domain Event",
                [
                    system,
                    outcome,
                    paid,
                    { op: "add_link", from: "c", to: "s" },
                    { op: "add_link", from: "s", to: "e", command: "c" },
                ],
                'Set the Command\'s role to "none"',
            ],
            [
                "a Link that names a Command it can't",
                [
                    actor,
                    { ...outcome, role: null },
                    { op: "add_link", from: "a", to: "c", command: "c" },
                    { op: "set_title", title: null },
                ],
                'use command "" for this one',
            ],
            [
                "a change that says nothing in a field",
                [{ op: "add_link", from: "x", to: "y", command: null }],
                'change 1 ({"op":"add_link","from":"x","to":"y","command":""}): there is no Element',
            ],
            [
                "a choice without its allowed values",
                [
                    { op: "add_element", id: "c", kind: "command", label: "Order", role: null },
                    { op: "add_field", id: "s", of: "c", name: "size", type: "choice", identifies: null },
                ],
                'set its type to "undecided"',
            ],
        ])("%s", async (_what, changes, words) => {
            const told = await toldAbout(changes);
            expect(told).toContain(words);
            expect(told).not.toContain("null");
        });
    });

    test("puts an answer together that a fallback model went on with", async () => {
        const [start, open, , close, ...end] = answerEvents("");
        const text = (index: number, words: string) => [
            { ...open!, index },
            { type: "content_block_delta", index, delta: { type: "text_delta", text: words } },
            { ...close!, index },
        ];
        const { proposer } = answeringClaude(() =>
            streamed([
                start!,
                ...text(0, '{"language":"en","chan'),
                {
                    type: "content_block_start",
                    index: 1,
                    content_block: { type: "fallback", from: { model: "a" }, to: { model: "b" } },
                },
                { type: "content_block_stop", index: 1 },
                ...text(2, 'ges":[],"summary":"Done"}'),
                ...end,
            ]),
        );
        expect((await proposer.propose(KEY, INPUT)).unwrap().summary).toBe("Done");
    });
});

describe("an answer without usable changes fails the Statement", () => {
    const reasonFor = async (stopReason: string, text = '{"language":"en"') => {
        const { proposer } = answeringClaude(() => streamed(answerEvents(text, stopReason)));
        return failureOf(proposer);
    };

    test("a refusal", async () => {
        expect(await reasonFor("refusal")).toEqual({ kind: "statement", reason: "Claude declined this Statement" });
    });

    test("an answer that is cut off", async () => {
        const cutOff = { kind: "statement" as const, reason: "Claude's answer was cut off" };
        expect(await reasonFor("max_tokens")).toEqual(cutOff);
        expect(await reasonFor("model_context_window_exceeded")).toEqual(cutOff);
    });

    test("an answer that doesn't keep to the change schema", async () => {
        expect(await reasonFor("schema_enforcement_failed")).toEqual({
            kind: "statement",
            reason: "Claude's answer did not keep to the format for changes",
        });
    });

    test("an answer that is not JSON", async () => {
        expect(await reasonFor("end_turn")).toEqual({ kind: "statement", reason: "Claude returned invalid JSON" });
    });

    test("an answer of the wrong shape", async () => {
        expect(await reasonFor("end_turn", "{}")).toEqual({
            kind: "statement",
            reason: "Claude's answer has the wrong shape",
        });
    });
});
