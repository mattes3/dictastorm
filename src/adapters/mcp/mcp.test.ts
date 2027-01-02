// What a connected agent can do in its Room through MCP (#173), over HTTP but without the check of who is calling.

import { describe, expect, spyOn, test } from "bun:test";
import { AsyncResult, None, Ok, type Option, Some } from "ts-results-es";
import { adminService } from "../../application/admin-service";
import { agentService } from "../../application/agent-service";
import { blueprintService } from "../../application/blueprint-service";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "../../application/fakes";
import { modelService } from "../../application/model-service";
import { roomService } from "../../application/room-service";
import type { Agent } from "../../domain/agents";
import { applyChanges, type Change } from "../../domain/model";
import type { Archetype } from "../../domain/platform";
import { agentTools } from "./mcp";

const [SHOP, BANK] = ["shopshopshopshopshop01", "bankbankbankbankbank02"];
const API_KEY = `sk-ant-api03-R2D${"x".repeat(84)}igAA`;
const ANN = "login-of-ann";

interface Answer {
    content: { type: string; text: string }[];
    isError?: boolean;
}

/**
 * The Room "Pizza Shop" with the Models 1, "Order", and 2 in the Bounded Context 2, "Warehouse", and the Room "Bank" with
 * the Models 1 to 3 and the Bounded Contexts 1 to 3. Each has an agent. Claude answers a Statement with `answers`.
 */
async function setUp(answers: Parameters<typeof fakeChangeProposer>[0] = []) {
    const modelers = new Map([[ANN, { id: ANN, name: None as Option<string> }]]);
    const db = fakeDatabase(undefined, modelers);
    const { transactions } = db;
    const claude = fakeChangeProposer(answers);
    const ids = [SHOP, BANK];
    const rooms = roomService({
        transactions,
        newRoomId: () => ids.shift() ?? "",
        changeProposer: claude.proposer,
    });
    const models = modelService({
        transactions,
        changeProposer: claude.proposer,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => crypto.randomUUID(),
    });
    const blueprints = blueprintService({ transactions });
    let count = 0;
    const agents = agentService({
        transactions,
        connections: { isOf: () => Ok(true).toAsyncResult() },
        newAgentId: () => `agent${++count}`,
    });
    const change = (room: string, model: number, changes: Change[]) =>
        db.writeBehindTheBack({ room, model }, (s) => ({ ...s, model: applyChanges(s.model, changes) }));

    (await rooms.create("Pizza Shop")).unwrap();
    for (const _ of [1, 2]) (await rooms.newModel({ room: SHOP, wall: 1 })).unwrap();
    (await rooms.addBoundedContext(SHOP, "Warehouse")).unwrap();
    (await rooms.chooseBoundedContext({ room: SHOP, model: 2 }, 2)).unwrap();
    change(SHOP, 1, [
        { op: "set_title", title: "Order" },
        { op: "add_element", id: "place", kind: "command", label: "Place Order" },
    ]);
    (await rooms.create("Bank")).unwrap();
    for (const name of ["Accounts", "Vault"]) (await rooms.addBoundedContext(BANK, name)).unwrap();
    for (const model of [1, 2, 3]) {
        (await rooms.newModel({ room: BANK, wall: 1 })).unwrap();
        (await rooms.chooseBoundedContext({ room: BANK, model }, model)).unwrap();
        change(BANK, model, [{ op: "add_element", id: "gold", kind: "command", label: "Move Gold" }]);
    }

    const serve = agentTools({ models, blueprints, agents });
    const anAgent = async (room: string, name: string): Promise<Agent> => {
        const id = (await agents.add(room, Some(ANN), name)).unwrap();
        db.connect(id);
        return (await agents.check(id, "")).unwrap();
    };
    const [annas, banks] = [await anAgent(SHOP, "Anna's Claude"), await anAgent(BANK, "The bank's Claude")];

    /** What the server answers a client of the protocol before 2026-07-28. */
    const ask = async (method: string, params: object, agent = annas) => {
        const res = await serve(
            agent,
            new Request("http://localhost/", {
                method: "POST",
                headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
                body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
            }),
        );
        const text = await res.text();
        return { status: res.status, ...JSON.parse(text.match(/^data: (.+)$/m)?.[1] ?? text) };
    };
    const call = async (name: string, args: object, agent = annas) => {
        const { result } = (await ask("tools/call", { name, arguments: args }, agent)) as { result: Answer };
        return { isError: result.isError ?? false, text: result.content.map((c) => c.text).join("\n") };
    };
    const read = (args: object, agent = annas) => call("read_blueprint", args, agent);
    const question = (about: string, text: string, agent = annas) => call("ask_agent_question", { about, text }, agent);
    const questionsIn = (room: string, model: number) => db.model({ room, model })?.state.agentQuestions ?? [];
    const admin = adminService({ transactions });
    return {
        db,
        claude,
        rooms,
        models,
        blueprints,
        agents,
        admin,
        serve,
        annas,
        banks,
        ask,
        read,
        question,
        questionsIn,
    };
}

describe("an agent is told", () => {
    test("of two tools and no others", async () => {
        const { ask } = await setUp();
        const { result } = await ask("tools/list", {});
        expect(result.tools.map((t: { name: string }) => t.name)).toEqual(["read_blueprint", "ask_agent_question"]);
        expect(JSON.stringify(result)).not.toMatch(/strict/i);
    });

    test("beforehand how to ask, as short as Claude Code needs it", async () => {
        const { ask } = await setUp();
        const { result } = await ask("initialize", {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "test", version: "1" },
        });
        for (const said of ["whole Blueprint first", "At most 5", "200 characters", "Hot Spots", "Component", "again"])
            expect(result.instructions).toContain(said);
        // It cuts off what is longer.
        expect(result.instructions.length).toBeLessThan(2000);
        expect(Object.keys(result.capabilities)).toEqual(["tools"]);
    });
});

describe("reading the Blueprint", () => {
    test("without a Bounded Context tells which there are, and which archetypes", async () => {
        const { read } = await setUp();
        const { isError, text } = await read({});
        expect(isError).toBe(false);
        expect(JSON.parse(text)).toEqual({
            boundedContexts: [
                { number: 1, name: "Default context", models: ["Order"] },
                { number: 2, name: "Warehouse", models: ["Model 2"] },
            ],
            archetypes: ["web application", "CLI"],
        });
    });

    test("gives byte for byte what a Modeler exports", async () => {
        const { read, blueprints, db } = await setUp();
        const before = structuredClone(db.model({ room: SHOP, model: 1 }));
        for (const boundedContexts of [[1], [2, 1]])
            for (const archetypes of [["web application"], ["CLI", "web application"]] satisfies Archetype[][]) {
                const choice = { boundedContexts, models: [], archetypes, strict: false };
                const exported = await blueprints.exportBoundedContexts({ room: SHOP, model: 1 }, choice);
                expect(await read({ boundedContexts, archetypes })).toEqual({
                    isError: false,
                    text: exported.unwrap().text,
                });
            }
        expect(db.model({ room: SHOP, model: 1 })).toEqual(before!);
    });

    test.each([[undefined], [[]], [["mobile app"]], [["CLI", "mobile app"]], ["CLI"]])(
        "for the archetypes %p is refused, and the error lists the possible ones",
        async (archetypes) => {
            const { read } = await setUp();
            const { isError, text } = await read({ boundedContexts: [1], archetypes });
            expect(isError).toBe(true);
            for (const possible of ["web application", "CLI"]) expect(text).toContain(`"${possible}"`);
        },
    );

    test("of a Bounded Context that isn't there is refused, and the error lists those that are", async () => {
        const { read } = await setUp();
        for (const boundedContexts of [[3], [1, 3], [0], [1e12]]) {
            const { isError, text } = await read({ boundedContexts, archetypes: ["CLI"] });
            expect(isError).toBe(true);
            expect(text).toContain('1 ("Default context"), 2 ("Warehouse")');
        }
    });
});

describe("asking an Agent Question", () => {
    test("about an Element or the whole Model adds it with the agent's name, and the Blueprint then has its Hot Spot", async () => {
        const { question, questionsIn, read, annas, claude } = await setUp();
        const asked = await question("m1/place", "Who issues this Command?");
        expect(asked.isError).toBe(false);
        expect(asked.text).toContain('"m1/agent-question-1"');
        expect((await question("m1", "What is ordered?")).isError).toBe(false);
        const agent = { id: annas.id, name: "Anna's Claude" };
        expect(questionsIn(SHOP, 1).map((q) => [q.agent, q.text])).toEqual([
            [agent, "Who issues this Command?"],
            [agent, "What is ordered?"],
        ]);
        const { text } = await read({ boundedContexts: [1], archetypes: ["CLI"] });
        // The first one asks what the System under Design is called.
        expect(JSON.parse(text).models[0].eventStorming.hotSpots.slice(1)).toMatchObject([
            { id: "m1/agent-question-1", text: "Who issues this Command?", attachedTo: "m1/place" },
            { id: "m1/agent-question-2", text: "What is ordered?" },
        ]);
        expect(claude.calls).toEqual([]);
    });

    test("that is refused says what to do, and adds nothing", async () => {
        const { question, questionsIn, rooms } = await setUp();
        (await rooms.takeOff({ room: SHOP, model: 2 })).unwrap();
        for (const [about, text, reason] of [
            ["m1", "x".repeat(201), "Ask a shorter one"],
            ["m1", " ", "1 to 200 characters"],
            ["Place Order", "Who?", "no ID"],
            ["m1/gone", "Who?", "Read the Blueprint again"],
            ["m1/place/operation", "Who?", 'ID "m1/place"'],
            ["m9", "Who?", 'no Model with the ID "m9"'],
            ["m2", "Who?", "taken off its Wall"],
        ] as const) {
            const refused = await question(about, text);
            expect(refused.isError).toBe(true);
            expect(refused.text).toContain(reason);
        }
        expect([...questionsIn(SHOP, 1), ...questionsIn(SHOP, 2)]).toEqual([]);
    });

    test("a sixth time is refused while 5 are open, and another agent may still ask", async () => {
        const { question, questionsIn, agents, db } = await setUp();
        for (const n of [1, 2, 3, 4, 5]) expect((await question("m1", `q${n}`)).isError).toBe(false);
        const sixth = await question("m2", "q6");
        expect(sixth).toEqual({ isError: true, text: expect.stringContaining("5 Agent Questions are open") });
        expect(questionsIn(SHOP, 2)).toEqual([]);
        const id = (await agents.add(SHOP, Some(ANN), "Ben's Claude")).unwrap();
        db.connect(id);
        const bens = (await agents.check(id, "")).unwrap();
        expect((await question("m2", "q6", bens)).isError).toBe(false);
    });

    test("is refused if the agent was removed or the Room closed after the call was let in", async () => {
        const { question, questionsIn, agents, admin, annas, banks } = await setUp();
        (await agents.remove(SHOP, None, annas.id)).unwrap();
        expect(await question("m1", "Who?")).toEqual({ isError: true, text: expect.stringContaining("removed") });
        (await admin.closeRoom(2, new Date())).unwrap();
        expect(await question("m1", "Who?", banks)).toEqual({ isError: true, text: expect.stringContaining("closed") });
        expect([...questionsIn(SHOP, 1), ...questionsIn(BANK, 1)]).toEqual([]);
    });

    test("is refused if its Modeler may not enter the restricted Room, also if the agent is still there", async () => {
        const { question, questionsIn, db } = await setUp();
        const restrict = db.transactions.run(({ rooms }) =>
            Ok.EMPTY.toAsyncResult().map(() => rooms.setRestricted(SHOP, true)),
        );
        (await restrict).unwrap();
        expect(await question("m1", "Who?")).toEqual({ isError: true, text: expect.stringContaining("invite link") });
        expect(questionsIn(SHOP, 1)).toEqual([]);
    });

    test("and reading are refused alike once the Room is closed", async () => {
        const { read, admin } = await setUp();
        (await admin.closeRoom(1, new Date())).unwrap();
        for (const args of [{}, { boundedContexts: [1], archetypes: ["CLI"] }])
            expect(await read(args)).toEqual({ isError: true, text: expect.stringContaining("closed") });
    });
});

test("the Blueprint shows an agent that its question was answered by a Statement", async () => {
    const changes: Change[] = [
        { op: "add_element", id: "customer", kind: "actor", label: "Customer" },
        { op: "add_link", from: "customer", to: "place" },
        { op: "remove_element", id: "agent-question-1" },
    ];
    const { question, read, rooms, models } = await setUp([
        Ok({ summary: "The Customer issues it", language: "en", changes }),
    ]);
    const seen = async () => {
        const { text } = await read({ boundedContexts: [1], archetypes: ["CLI"] });
        const { commands, hotSpots, actors } = JSON.parse(text).models[0].eventStorming;
        return {
            asked: hotSpots.some((h: { id: string }) => h.id === "m1/agent-question-1"),
            issuedBy: commands[0].issuedBy,
            actors: actors.map((a: { name: string }) => a.name),
        };
    };
    await question("m1/place", "Who issues this Command?");
    expect(await seen()).toEqual({ asked: true, issuedBy: [], actors: [] });
    const ref = { room: SHOP, model: 1 };
    (await rooms.setApiKey(SHOP, None, API_KEY)).unwrap();
    (await models.dictate(ref, "the customer places an order", "Ann")).unwrap();
    (await models.processModel(ref)).unwrap();
    expect(await seen()).toEqual({ asked: false, issuedBy: ["m1/customer"], actors: ["Customer"] });
});

describe("an agent gets nothing", () => {
    test("of another Room, whatever IDs it sends, nor its own Room's ID or API Key", async () => {
        const { read, question, questionsIn, rooms, db } = await setUp();
        (await rooms.setApiKey(SHOP, None, API_KEY)).unwrap();
        const archetypes = ["CLI"];
        const answers = [
            await read({}),
            await read({ boundedContexts: [1, 2], archetypes }),
            await read({ boundedContexts: [3], archetypes }),
            await read({ boundedContexts: [1], archetypes, room: BANK }),
            await question("m1/gold", "Where?"),
            await question("m3/gold", "Where?"),
            await question("m3", "Where?"),
            await question(`${BANK}/m3`, "Where?"),
            await question("m1", "Where?"),
        ];
        expect(answers.map((a) => a.isError)).toEqual([false, false, true, false, true, true, true, true, false]);
        const all = answers.map((a) => a.text.replace(`"${BANK}/m3"`, "what it sent")).join("\n");
        for (const secret of [SHOP, BANK, API_KEY, "Gold", "Accounts", "Vault", "Pizza Shop", ANN])
            expect(all).not.toContain(secret);
        for (const model of [1, 2, 3]) expect(questionsIn(BANK, model)).toEqual([]);
        expect(db.model({ room: SHOP, model: 1 })?.state.agentQuestions).toHaveLength(1);
    });

    test("of why something broke, which the log has", async () => {
        const errors = spyOn(console, "error").mockImplementation(() => {});
        try {
            const { models, blueprints, agents, annas } = await setUp();
            const broken = () => new AsyncResult<never, never>(Promise.reject(new Error(`no row ${SHOP}`)));
            const serve = agentTools({ models, blueprints: { ...blueprints, readable: broken }, agents });
            const res = await serve(
                annas,
                new Request("http://localhost/", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
                    body: JSON.stringify({
                        jsonrpc: "2.0",
                        id: 1,
                        method: "tools/call",
                        params: { name: "read_blueprint", arguments: {} },
                    }),
                }),
            );
            const text = await res.text();
            expect(text).toContain('"isError":true');
            expect(text).not.toContain("no row");
            expect(Bun.inspect(errors.mock.calls)).toContain("read_blueprint failed:");
        } finally {
            errors.mockRestore();
        }
    });
});

test("a client of the protocol of 2026-07-28 is served too, and can't keep a stream open", async () => {
    const { serve, annas } = await setUp();
    const send = (method: string, params: object, name?: string) =>
        serve(
            annas,
            new Request("http://localhost/", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    Accept: "application/json, text/event-stream",
                    "MCP-Protocol-Version": "2026-07-28",
                    "Mcp-Method": method,
                    ...(name && { "Mcp-Name": name }),
                },
                body: JSON.stringify({
                    jsonrpc: "2.0",
                    id: 1,
                    method,
                    params: {
                        ...params,
                        _meta: {
                            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
                            "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
                            "io.modelcontextprotocol/clientCapabilities": {},
                        },
                    },
                }),
            }),
        );
    const about = (await (await send("server/discover", {})).json()) as { result: { instructions: string } };
    expect(about.result.instructions).toContain("whole Blueprint first");
    const called = await send("tools/call", { name: "read_blueprint", arguments: {} }, "read_blueprint");
    expect(JSON.stringify(await called.json())).toContain("Warehouse");
    const listening = await send("subscriptions/listen", { notifications: { toolsListChanged: true } });
    expect(await listening.json()).toMatchObject({ error: { message: "Subscription limit reached" } });
});
