// Connecting agents with everything real but the program's document and the mail service's network (#172): two web apps,
// each with connections of its own to one Postgres.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { createHash, randomBytes } from "node:crypto";
import { SQL } from "bun";
import { agentService } from "../../application/agent-service";
import { blueprintService } from "../../application/blueprint-service";
import { fakeChangeProposer, fakeDiagramRenderer, fakePdfWriter } from "../../application/fakes";
import { loginService } from "../../application/login-service";
import { modelService } from "../../application/model-service";
import { pdfService } from "../../application/pdf-service";
import type { EventBus } from "../../application/ports";
import { randomId } from "../../application/random-id";
import { roomService } from "../../application/room-service";
import { scriptService } from "../../application/script-service";
import { testDatabase } from "../postgres/test-database";
import { postgresTransactions } from "../postgres/transactions";
import { smtpMailer } from "../smtp/smtp";
import { testMailService } from "../smtp/test-mail-service";
import { webApp } from "../web/app";
import { type TestBrowser, testBrowser } from "../web/test-browser";
import { REUSE_SECONDS } from "./agents";
import { betterAuthLogins } from "./better-auth";

const NO_EVENTS: EventBus = {
    fireStatementDictated: async () => {},
    fireStatementRetried: async () => {},
    fireStatementRemoved: async () => {},
    fireModelChanged: async () => {},
    fireOriginalChanged: async () => {},
    fireRoomReopened: async () => {},
    forgetRoom: async () => {},
};
const PROGRAM = "https://agent.example/client.json";
const CALLBACK = "http://localhost:49152/callback";
const HOST = "http://localhost";

let database: Awaited<ReturnType<typeof testDatabase>>;
let mail: Awaited<ReturnType<typeof testMailService>>;
const toClose: (() => Promise<void>)[] = [];
/** What the host of the program's document answers, and the addresses to which its document lets a program go back. */
let host = { status: 200, redirectUris: ["http://localhost/callback"] };
/** The addresses of the documents that were loaded. */
const loaded: string[] = [];
const logged: string[] = [];
const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
    spyOn(console, level).mockImplementation((...line: unknown[]) => void logged.push(Bun.inspect(line))),
);

type Process = ReturnType<typeof newProcess>;
let one: Process;
let two: Process;
/** How many of `toClose` belong to those two, which all tests share. */
let ofAll = 0;

beforeAll(async () => {
    database = await testDatabase();
    mail = await testMailService();
    one = newProcess();
    two = newProcess();
    ofAll = toClose.length;
});
beforeEach(() => {
    logged.splice(0);
    host = { status: 200, redirectUris: ["http://localhost/callback"] };
});
// A test may start a process of its own. Together, they would take all connections that Postgres has.
afterEach(async () => {
    for (const close of toClose.splice(ofAll)) await close();
});
afterAll(async () => {
    for (const close of toClose) await close();
    await mail.stop();
    await database.drop();
    for (const spy of spies) spy.mockRestore();
});

function newProcess(secret = "correct-horse-battery-staple-0006") {
    const sql = new SQL(database.url);
    const store = betterAuthLogins({
        databaseUrl: database.url,
        secret,
        publicUrl: HOST,
        path: "/app",
        connectPath: "/app/connect",
        fetchDocument: async (input) => {
            const url = input instanceof Request ? input.url : String(input);
            loaded.push(url);
            if (host.status !== 200) return new Response(null, { status: host.status });
            return Response.json({
                client_id: url,
                client_name: "Claude Code",
                redirect_uris: host.redirectUris,
                grant_types: ["authorization_code", "refresh_token"],
                response_types: ["code"],
                token_endpoint_auth_method: "none",
                application_type: "native",
            });
        },
    });
    toClose.push(store.close, () => sql.close());
    const transactions = postgresTransactions(sql, () => NO_EVENTS);
    const changeProposer = fakeChangeProposer([]).proposer;
    return webApp({
        models: modelService({
            transactions,
            changeProposer,
            diagramRenderer: fakeDiagramRenderer(),
            newStatementId: randomId,
        }),
        rooms: roomService({ transactions, changeProposer, newRoomId: randomId }),
        blueprints: blueprintService({ transactions }),
        scripts: scriptService({ transactions }),
        pdfs: pdfService({ transactions, pdfWriter: fakePdfWriter() }),
        login: {
            service: loginService({
                logins: store.logins,
                mailer: smtpMailer({ url: mail.url, from: "login@example.org" }),
            }),
            agents: { service: agentService({ transactions, connections: store.agents }), authorization: store.agents },
        },
        publicUrl: HOST,
    });
}

const codeInMail = () => mail.mails.at(-1)?.data.match(/^\d{8}$/m)?.[0] ?? "";
let count = 0;

/** A Modeler with a login of their own, in this process. */
async function aModeler(name: string, app = one) {
    const browser = testBrowser(app, codeInMail);
    browser.cookies.set("modeler", name);
    await browser.logIn(`${name.toLowerCase()}${++count}@example.org`);
    return browser;
}

/** A new open Room, started by this Modeler. */
async function aRoom(browser: TestBrowser) {
    const started = await browser.post("/app/rooms", { name: "Pizza Shop" });
    return started.headers.get("Location")?.match(/rooms\/([^/]+)/)?.[1] ?? "";
}

/** Adds an agent and gives its Agent address, as the Room dialog shows it. */
async function add(browser: TestBrowser, room: string, name: string) {
    const added = await browser.post(`/app/rooms/${room}/agents`, { name }, { htmx: true });
    return (await added.text()).match(/<code>([^<]+)<\/code>/)?.[1] ?? "";
}

const idOf = (address: string) => address.split("/").at(-1) ?? "";

/** What a program asks for when it wants to be connected, with the secret it keeps. */
function wish(address: string, more: Record<string, string> = {}) {
    const verifier = randomBytes(32).toString("base64url");
    const query = new URLSearchParams({
        response_type: "code",
        client_id: PROGRAM,
        redirect_uri: CALLBACK,
        state: "state1",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        resource: address,
        ...more,
    });
    return { verifier, url: `/app/connect?${query}` };
}

const requestIn = (html: string) =>
    (html.match(/name="request" value="([^"]*)"/)?.[1] ?? "").replaceAll("&amp;", "&").replaceAll("&quot;", '"');

/** The Modeler allows what the program asks for. Gives the code that the browser takes back to the program. */
async function allow(browser: TestBrowser, url: string) {
    const page = await (await browser.get(url)).text();
    const answered = await browser.post("/app/connect", { request: requestIn(page), answer: "allow" });
    return { page, to: new URL(answered.headers.get("Location") ?? "http://nowhere.invalid") };
}

const fetchToken = (app: Process, form: Record<string, string>) =>
    app.request("/app/connect/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: PROGRAM, ...form }).toString(),
    });

interface Tokens {
    access_token: string;
    refresh_token: string;
}

const redeem = (code: string, verifier: string, app = one) =>
    fetchToken(app, { grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: CALLBACK });

const refresh = (token: string, app = one) => fetchToken(app, { grant_type: "refresh_token", refresh_token: token });

async function connect(browser: TestBrowser, address: string, more: Record<string, string> = {}): Promise<Tokens> {
    const { verifier, url } = wish(address, more);
    const { to } = await allow(browser, url);
    const given = await redeem(to.searchParams.get("code") ?? "", verifier);
    expect(given.status).toBe(200);
    return (await given.json()) as Tokens;
}

/** Sends a request of MCP to the Agent address. */
const send = async (address: string, token: string | undefined, method: string, params: object, app = one) =>
    app.request(new URL(address).pathname, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            ...(token && { Authorization: `Bearer ${token}` }),
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });

/** The status of a call to the Agent address: 200 means that the agent got in. */
const call = async (address: string, token?: string, app = one) =>
    (await send(address, token, "tools/list", {}, app)).status;
const [IN, NOT_CONNECTED, CLOSED, GONE] = [200, 401, 403, 404];

/** What a tool answers this agent. */
async function use(address: string, { access_token }: Tokens, name: string, args: object, app = one) {
    const answer = await (await send(address, access_token, "tools/call", { name, arguments: args }, app)).text();
    const { result } = JSON.parse(answer.match(/^data: (.+)$/m)?.[1] ?? "{}");
    return { isError: result.isError ?? false, text: result.content[0].text as string };
}

const dialog = async (browser: TestBrowser, room: string) =>
    (await browser.get(`/app/rooms/${room}/dialog`, { htmx: true })).text();

/** Lets time pass for what was replaced or has an end, by making it older. */
const age = (seconds: number) => database.sql`
    UPDATE agent_refresh_tokens SET revoked = revoked - make_interval(secs => ${seconds}),
        "rotatedAt" = "rotatedAt" - make_interval(secs => ${seconds}),
        "rotationReplayExpiresAt" = "rotationReplayExpiresAt" - make_interval(secs => ${seconds})`;

async function databaseHas(text: string) {
    const tables = await database.sql`SELECT table_name AS t FROM information_schema.tables
        WHERE table_type = 'BASE TABLE' AND table_schema = 'public'`;
    for (const { t } of tables) {
        const [{ found }] = await database.sql.unsafe(
            `SELECT EXISTS (SELECT 1 FROM "${t}" AS r WHERE strpos(r::text, $1) > 0) AS found`,
            [text],
        );
        if (found) return true;
    }
    return false;
}

describe("connecting an agent", () => {
    test("takes its address and the browser, and then it gets in, in every process", async () => {
        const ann = await aModeler("Ann");
        const room = await aRoom(ann);
        const address = await add(ann, room, "Anna's laptop");
        expect(address).toStartWith(`${HOST}/app/agents/`);
        expect(address).not.toContain(room);
        expect(await dialog(ann, room)).toContain("not connected yet");

        // What a program looks up, from the address alone.
        const refused = await one.request(new URL(address).pathname, { method: "POST" });
        expect(refused.status).toBe(NOT_CONNECTED);
        const about = refused.headers.get("WWW-Authenticate")?.match(/resource_metadata="([^"]+)"/)?.[1] ?? "";
        expect(new URL(about).pathname).toBe(`/.well-known/oauth-protected-resource${new URL(address).pathname}`);
        const resource = (await (await one.request(new URL(about).pathname)).json()) as {
            resource: string;
            authorization_servers: string[];
        };
        expect(resource.resource).toBe(address);
        const issuer = new URL(resource.authorization_servers[0] ?? "");
        const server = (await (
            await one.request(`/.well-known/oauth-authorization-server${issuer.pathname}`)
        ).json()) as Record<string, string>;
        expect([server.issuer, server.authorization_endpoint, server.token_endpoint]).toEqual([
            issuer.href,
            `${HOST}/app/connect`,
            `${HOST}/app/connect/token`,
        ]);

        const { verifier, url } = wish(address);
        const { page, to } = await allow(ann, url);
        for (const said of ["Anna&#39;s laptop", "Pizza Shop", "agent.example", "this computer", "read the Blueprint"])
            expect(page).toContain(said);
        expect(page).not.toContain("already connected");
        expect(page).not.toContain(room);
        expect([to.origin + to.pathname, to.searchParams.get("state"), to.searchParams.get("iss")]).toEqual([
            CALLBACK,
            "state1",
            issuer.href,
        ]);
        const tokens = (await (await redeem(to.searchParams.get("code") ?? "", verifier, two)).json()) as Tokens;
        expect(await call(address, tokens.access_token, one)).toBe(IN);
        expect(await call(address, tokens.access_token, two)).toBe(IN);
        expect(await dialog(ann, room)).not.toContain("not connected yet");

        for (const secret of [tokens.access_token, tokens.refresh_token, to.searchParams.get("code") ?? ""]) {
            expect(secret.length).toBeGreaterThan(20);
            expect(await databaseHas(secret)).toBe(false);
        }
        expect(await databaseHas(idOf(address))).toBe(true);
        expect(logged).toEqual([]);
    });

    test("leads through the login, and back", async () => {
        const ann = await aModeler("Ann");
        const address = await add(ann, await aRoom(ann), "Anna's laptop");
        const { url } = wish(address);
        const asked = await testBrowser(one, codeInMail).get(url);
        expect(asked.status).toBe(303);
        const login = new URL(asked.headers.get("Location") ?? "", HOST);
        expect([login.pathname, login.searchParams.get("from")]).toEqual(["/app/login", url]);
    });

    test("is for the Modeler who added it only, and tells others no name", async () => {
        const [ann, ben] = [await aModeler("Ann"), await aModeler("Ben")];
        const address = await add(ann, await aRoom(ann), "Anna's laptop");
        const { url } = wish(address);
        const before = loaded.length;
        const refused = await ben.get(url);
        expect(refused.status).toBe(403);
        const page = await refused.text();
        for (const secret of ["Anna", "Pizza Shop"]) expect(page).not.toContain(secret);
        // Nobody but the Modeler can have Dictastorm load a document.
        expect(loaded.length).toBe(before);
        // Nor does Ben get further with the request that Ann was asked about.
        const request = requestIn(await (await ann.get(url)).text());
        expect((await ben.post("/app/connect", { request, answer: "allow" })).status).toBe(403);
    });

    test("can be refused", async () => {
        const ann = await aModeler("Ann");
        const address = await add(ann, await aRoom(ann), "Anna's laptop");
        const request = requestIn(await (await ann.get(wish(address).url)).text());
        const to = new URL(
            (await ann.post("/app/connect", { request, answer: "refuse" })).headers.get("Location") ?? "",
        );
        expect([to.origin + to.pathname, to.searchParams.get("error"), to.searchParams.get("code")]).toEqual([
            CALLBACK,
            "access_denied",
            null,
        ]);
    });

    test("asks each time, whatever the program says, and no request can be changed", async () => {
        const ann = await aModeler("Ann");
        const room = await aRoom(ann);
        const [laptop, desktop] = [await add(ann, room, "Anna's laptop"), await add(ann, room, "Anna's desktop")];
        await connect(ann, laptop);
        const asked = await ann.get(wish(laptop, { prompt: "none" }).url);
        expect(asked.status).toBe(200);
        const request = requestIn(await asked.text());
        const changed = request.replace(encodeURIComponent(laptop), encodeURIComponent(desktop));
        expect(changed).not.toBe(request);
        expect((await ann.post("/app/connect", { request: changed, answer: "allow" })).status).toBe(400);
    });

    test("goes back only to where the program's document says", async () => {
        const ann = await aModeler("Ann");
        const address = await add(ann, await aRoom(ann), "Anna's laptop");
        const asked = await ann.get(wish(address, { redirect_uri: "https://evil.example/callback" }).url);
        expect([asked.status, asked.headers.get("Location")]).toEqual([400, null]);
    });

    test("needs the secret that the program kept", async () => {
        const ann = await aModeler("Ann");
        const address = await add(ann, await aRoom(ann), "Anna's laptop");
        const { to } = await allow(ann, wish(address).url);
        expect((await redeem(to.searchParams.get("code") ?? "", "x".repeat(43))).ok).toBe(false);
        const without = wish(address, { code_challenge: "" }).url;
        expect((await ann.get(without)).headers.get("Location") ?? "").not.toContain("code=");
    });

    test("loads no document for somebody who only fetches OAuth tokens", async () => {
        const before = loaded.length;
        const asked = await fetchToken(one, {
            client_id: "https://unknown.example/x.json",
            grant_type: "refresh_token",
        });
        expect(asked.status).toBe(401);
        expect(loaded.length).toBe(before);
    });
});

describe("a connection", () => {
    /** Ann's two agents in one Room, both connected. */
    async function twoAgents() {
        const ann = await aModeler("Ann");
        const room = await aRoom(ann);
        const [laptop, desktop] = [await add(ann, room, "Anna's laptop"), await add(ann, room, "Anna's desktop")];
        return {
            ann,
            room,
            laptop,
            desktop,
            onLaptop: await connect(ann, laptop),
            onDesktop: await connect(ann, desktop),
        };
    }

    test("works for one Agent address only", async () => {
        const { laptop, desktop, onLaptop, onDesktop } = await twoAgents();
        expect([await call(laptop, onLaptop.access_token), await call(desktop, onDesktop.access_token)]).toEqual([
            IN,
            IN,
        ]);
        expect(await call(laptop, onDesktop.access_token)).toBe(NOT_CONNECTED);
        expect(await call(desktop, onLaptop.access_token)).toBe(NOT_CONNECTED);
        // A refresh token opens nothing by itself.
        expect(await call(laptop, onLaptop.refresh_token)).toBe(NOT_CONNECTED);
    });

    test("is renewed after an hour, also once the Modeler has logged out", async () => {
        const { ann, laptop, onLaptop } = await twoAgents();
        await ann.post("/app/login/logout", {});
        expect(await call(laptop, onLaptop.access_token)).toBe(IN);
        await database.sql`UPDATE agent_access_tokens SET "expiresAt" = now() - interval '1 second'`;
        expect(await call(laptop, onLaptop.access_token)).toBe(NOT_CONNECTED);
        const renewed = (await (await refresh(onLaptop.refresh_token, two)).json()) as Tokens;
        expect(await call(laptop, renewed.access_token)).toBe(IN);
        // What has expired doesn't pile up.
        const old = await database.sql`SELECT 1 FROM agent_access_tokens
            WHERE "referenceId" = ${idOf(laptop)} AND "expiresAt" < now()`;
        expect(old.length).toBe(0);
    });

    test("lasts for years without use", async () => {
        const { laptop } = await twoAgents();
        const rows: { years: number }[] = await database.sql`
            SELECT extract(epoch FROM "expiresAt" - now())::float8 / 31536000 AS years
            FROM agent_refresh_tokens WHERE "referenceId" = ${idOf(laptop)}`;
        expect(rows[0]?.years).toBeGreaterThan(9);
    });

    test("is shared by several sessions, which may renew it at the same moment", async () => {
        const { laptop, onLaptop } = await twoAgents();
        const all = await Promise.all([one, two, one, two].map((app) => refresh(onLaptop.refresh_token, app)));
        expect(all.map((r) => r.status)).toEqual([200, 200, 200, 200]);
        const tokens = (await Promise.all(all.map((r) => r.json()))) as Tokens[];
        expect(new Set(tokens.map((t) => t.refresh_token)).size).toBe(1);
        expect(await call(laptop, tokens[0]?.access_token)).toBe(IN);
    });

    test("goes on if the answer with the new OAuth tokens never arrived, however late the agent asks again", async () => {
        const { laptop, onLaptop } = await twoAgents();
        const lost = (await (await refresh(onLaptop.refresh_token)).json()) as Tokens;
        await age(8 * 60 * 60);
        const again = await Promise.all([one, two].map((app) => refresh(onLaptop.refresh_token, app)));
        expect(again.map((r) => r.status)).toEqual([200, 200]);
        const { access_token, refresh_token } = (await again[0]!.json()) as Tokens;
        expect(await call(laptop, access_token)).toBe(IN);
        // Nobody else can go on with what was lost.
        expect(await call(laptop, lost.access_token)).toBe(NOT_CONNECTED);
        expect((await refresh(lost.refresh_token)).status).toBe(400);
        expect((await refresh(refresh_token)).status).toBe(200);
    });

    test("is renewed without the program's document, also after days and a restart", async () => {
        const { onLaptop } = await twoAgents();
        await database.sql`UPDATE agent_clients SET "updatedAt" = now() - interval '5 days'`;
        const before = loaded.length;
        expect((await refresh(onLaptop.refresh_token, newProcess())).status).toBe(200);
        expect(loaded.length).toBe(before);
    });

    test.each([
        [403, 400],
        [404, 400],
        // For a failure that may pass, what is known of the program is good enough.
        [503, 200],
    ])(
        "is renewed also where another Modeler could not connect, as the document gave a %d",
        async (status, connecting) => {
            const { onLaptop } = await twoAgents();
            const elsewhere = newProcess();
            const ben = await aModeler("Ben", elsewhere);
            const address = await add(ben, await aRoom(ben), "Ben's laptop");
            await database.sql`UPDATE agent_clients SET "updatedAt" = now()`;
            host.status = status;
            expect((await ben.get(wish(address).url)).status).toBe(connecting);
            expect((await refresh(onLaptop.refresh_token, elsewhere)).status).toBe(200);
        },
    );

    test("doesn't keep the next agent from being connected by the document as it is now, once it was renewed", async () => {
        const { ann, room, onLaptop } = await twoAgents();
        const elsewhere = newProcess();
        expect((await refresh(onLaptop.refresh_token, elsewhere)).status).toBe(200);
        host.redirectUris = ["http://localhost/callback", "http://localhost/new"];
        const phone = testBrowser(elsewhere, codeInMail);
        for (const [name, value] of ann.cookies) phone.cookies.set(name, value);
        const { url } = wish(await add(ann, room, "Anna's phone"), { redirect_uri: "http://localhost:49152/new" });
        expect((await phone.get(url)).status).toBe(200);
    });

    test.each([
        ["scope", "openid", "invalid_scope"],
        ["resource", `${HOST}/app/agents/another`, "invalid_target"],
        ["client_id", "https://other.example/client.json", "invalid_grant"],
    ])("loses nothing by a request with an old OAuth token and a wrong %s", async (field, value, error) => {
        const { ann, laptop, desktop, onLaptop } = await twoAgents();
        if (field === "client_id") await allow(ann, wish(desktop, { client_id: value }).url);
        const renewed = (await (await refresh(onLaptop.refresh_token)).json()) as Tokens;
        await age(REUSE_SECONDS + 1);
        const form = { grant_type: "refresh_token", refresh_token: onLaptop.refresh_token, [field]: value };
        const asked = await fetchToken(one, form);
        expect([asked.status, ((await asked.json()) as { error: string }).error]).toEqual([400, error]);
        expect(await call(laptop, renewed.access_token)).toBe(IN);
        expect((await refresh(renewed.refresh_token)).status).toBe(200);
    });

    test.each(["grant_type", "refresh_token"])(
        "loses nothing by a request with an old OAuth token that has its %s twice, nor do the Modeler's other agents",
        async (field) => {
            const { laptop, desktop, onLaptop, onDesktop } = await twoAgents();
            const eve = await aModeler("Eve");
            const onEves = await connect(eve, await add(eve, await aRoom(eve), "Eve's laptop"));
            const first = (await (await refresh(onLaptop.refresh_token)).json()) as Tokens;
            await age(60 * 60);
            const renewed = (await (await refresh(first.refresh_token)).json()) as Tokens;
            await age(60 * 60);
            // Ours would look at the first value, and Better Auth at the last.
            const before = { grant_type: "authorization_code", refresh_token: onEves.refresh_token }[field] ?? "";
            const asked = await one.request("/app/connect/token", {
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: new URLSearchParams([
                    [field, before],
                    ["grant_type", "refresh_token"],
                    ["client_id", PROGRAM],
                    ["refresh_token", onLaptop.refresh_token],
                ]).toString(),
            });
            expect([asked.status, ((await asked.json()) as { error: string }).error]).toEqual([400, "invalid_request"]);
            expect(await call(laptop, renewed.access_token)).toBe(IN);
            expect(await call(desktop, onDesktop.access_token)).toBe(IN);
            expect((await refresh(renewed.refresh_token)).status).toBe(200);
            expect((await refresh(onDesktop.refresh_token)).status).toBe(200);
        },
    );

    test("ends alone also if the clock of Postgres is ten minutes behind", async () => {
        const { laptop, desktop, onLaptop, onDesktop } = await twoAgents();
        try {
            setSystemTime(new Date(Date.now() + 10 * 60 * 1000));
            const renewed = (await (await refresh(onLaptop.refresh_token)).json()) as Tokens;
            setSystemTime(new Date(Date.now() + 5000));
            const newest = (await (await refresh(renewed.refresh_token)).json()) as Tokens;
            setSystemTime(new Date(Date.now() + 3 * REUSE_SECONDS * 1000));
            expect((await refresh(onLaptop.refresh_token)).status).toBe(400);
            expect(await call(laptop, newest.access_token)).toBe(NOT_CONNECTED);
            expect(await call(desktop, onDesktop.access_token)).toBe(IN);
        } finally {
            setSystemTime();
        }
    });

    test("leaves no answer with OAuth tokens in the database, not even an encrypted one, once the next agent was there", async () => {
        const { onLaptop, onDesktop } = await twoAgents();
        const renewed = (await (await refresh(onLaptop.refresh_token)).json()) as Tokens;
        for (const secret of [renewed.access_token, renewed.refresh_token])
            expect(await databaseHas(secret)).toBe(false);
        await age(2 * REUSE_SECONDS + 1);
        await refresh(onDesktop.refresh_token);
        const kept = await database.sql`SELECT 1 FROM agent_refresh_tokens
            WHERE "rotationReplayResponse" IS NOT NULL AND "rotationReplayExpiresAt" < now()`;
        expect(kept.length).toBe(0);
    });

    test("ends when its code comes a second time, and the tab says so", async () => {
        const { ann, room, laptop } = await twoAgents();
        const { verifier, url } = wish(laptop);
        const code = (await allow(ann, url)).to.searchParams.get("code") ?? "";
        const tokens = (await (await redeem(code, verifier)).json()) as Tokens;
        expect(await dialog(ann, room)).not.toContain("not connected yet");
        expect((await redeem(code, verifier, two)).status).toBe(400);
        expect(await call(laptop, tokens.access_token)).toBe(NOT_CONNECTED);
        expect(await dialog(ann, room)).toContain("not connected yet");
    });

    test("ends when an old OAuth token is used again although the agent went on with a newer one, and the Modeler's other agents go on", async () => {
        const { ann, room, laptop, desktop, onLaptop, onDesktop } = await twoAgents();
        const first = (await (await refresh(onLaptop.refresh_token)).json()) as Tokens;
        await age(REUSE_SECONDS + 1);
        const renewed = (await (await refresh(first.refresh_token)).json()) as Tokens;
        expect((await refresh(onLaptop.refresh_token)).status).toBe(400);
        expect(await call(laptop, renewed.access_token)).toBe(NOT_CONNECTED);
        expect((await refresh(renewed.refresh_token)).status).toBe(400);
        expect(await dialog(ann, room)).toContain("not connected yet");
        expect(await call(desktop, onDesktop.access_token)).toBe(IN);
        expect((await refresh(onDesktop.refresh_token)).status).toBe(200);
    });

    test("ends when an old OAuth token is used again after the agent got in with the newer one, whoever of them is a copy", async () => {
        const { ann, room, laptop, desktop, onLaptop, onDesktop } = await twoAgents();
        // Somebody with a copy is faster than the agent.
        const copy = (await (await refresh(onLaptop.refresh_token, two)).json()) as Tokens;
        expect(await call(laptop, copy.access_token, two)).toBe(IN);
        await age(REUSE_SECONDS + 1);
        expect((await refresh(onLaptop.refresh_token)).status).toBe(400);
        expect(await call(laptop, copy.access_token, two)).toBe(NOT_CONNECTED);
        for (const { refresh_token } of [onLaptop, copy]) expect((await refresh(refresh_token, two)).status).toBe(400);
        expect(await dialog(ann, room)).toContain("not connected yet");
        expect(await call(desktop, onDesktop.access_token)).toBe(IN);
    });

    test("ends when an old OAuth token and its successor were used at the same moment, and each got new ones", async () => {
        const { ann, room, laptop, desktop, onLaptop, onDesktop } = await twoAgents();
        const first = (await (await refresh(onLaptop.refresh_token)).json()) as Tokens;
        const renewed = (await (await refresh(first.refresh_token)).json()) as Tokens;
        // So the database looks when the old one was allowed again just before Better Auth replaced its successor.
        await database.sql`UPDATE agent_refresh_tokens SET revoked = NULL, "rotatedAt" = NULL,
            "rotationReplayResponse" = NULL, "rotationReplayExpiresAt" = NULL
            WHERE token = ${createHash("sha256").update(onLaptop.refresh_token).digest("base64url")}`;
        expect((await refresh(onLaptop.refresh_token, two)).status).toBe(400);
        expect(await call(laptop, renewed.access_token)).toBe(NOT_CONNECTED);
        expect((await refresh(renewed.refresh_token)).status).toBe(400);
        expect(await dialog(ann, room)).toContain("not connected yet");
        expect(await call(desktop, onDesktop.access_token)).toBe(IN);
    });

    test("is replaced by a new one, which the page says before, and the agent stays the same", async () => {
        const { ann, room, laptop, onLaptop } = await twoAgents();
        const { verifier, url } = wish(laptop);
        const { page, to } = await allow(ann, url);
        expect(page).toContain(
            "Anna&#39;s laptop is already connected. If you go on, the earlier connection ends. To connect another device, add another agent.",
        );
        // Until the program comes back with the code, the earlier one goes on.
        expect(await call(laptop, onLaptop.access_token)).toBe(IN);
        const tokens = (await (await redeem(to.searchParams.get("code") ?? "", verifier)).json()) as Tokens;
        expect(await call(laptop, tokens.access_token)).toBe(IN);
        expect(await call(laptop, onLaptop.access_token, two)).toBe(NOT_CONNECTED);
        expect((await refresh(onLaptop.refresh_token)).status).toBe(400);
        expect(await call(laptop, tokens.access_token)).toBe(IN);
        expect((await dialog(ann, room)).match(/Remove Anna&#39;s laptop/g)?.length).toBe(1);
    });

    test("is one, also if two programs fetch their OAuth tokens at the same moment", async () => {
        const { ann, laptop } = await twoAgents();
        const wishes = [wish(laptop), wish(laptop)];
        const codes: string[] = [];
        for (const { url } of wishes) codes.push((await allow(ann, url)).to.searchParams.get("code") ?? "");
        const given = await Promise.all(wishes.map(({ verifier }, i) => redeem(codes[i]!, verifier, [one, two][i])));
        const tokens = (await Promise.all(given.map((r) => r.json()))) as Tokens[];
        const calls = await Promise.all(tokens.map((t) => call(laptop, t.access_token)));
        expect(calls.sort()).toEqual([IN, NOT_CONNECTED]);
    });

    test("outlives a new LOGIN_SECRET, which ends the logins", async () => {
        const { ann, laptop, onLaptop } = await twoAgents();
        const restarted = newProcess("correct-horse-battery-staple-0007");
        expect(await call(laptop, onLaptop.access_token, restarted)).toBe(IN);
        expect((await refresh(onLaptop.refresh_token, restarted)).status).toBe(200);
        const device = testBrowser(restarted, codeInMail);
        for (const [name, value] of ann.cookies) device.cookies.set(name, value);
        expect(await (await device.get("/app")).text()).toContain('<a href="/app/login">Log in</a>');
    });
});

describe("an agent is refused at its next call, in the other process too,", () => {
    async function connected() {
        const ann = await aModeler("Ann");
        const room = await aRoom(ann);
        const ben = await aModeler("Ben", two);
        const address = await add(ben, room, "Ben's laptop");
        const tokens = await connect(ben, address);
        const annsAddress = await add(ann, room, "Anna's laptop");
        const anns = await connect(ann, annsAddress);
        const expectOnly = async (bens: number, annsToo: number = IN) => {
            for (const app of [one, two]) {
                expect(await call(address, tokens.access_token, app)).toBe(bens);
                expect(await call(annsAddress, anns.access_token, app)).toBe(annsToo);
            }
        };
        await expectOnly(IN);
        return { ann, ben, room, address, tokens, expectOnly };
    }
    const leftOf = async (address: string) => {
        const id = idOf(address);
        const tables = [
            database.sql`SELECT 1 FROM agents WHERE id = ${id}`,
            database.sql`SELECT 1 FROM agent_resources WHERE id = ${id}`,
            database.sql`SELECT 1 FROM agent_access_tokens WHERE resources::text LIKE ${`%${id}%`}`,
            database.sql`SELECT 1 FROM agent_refresh_tokens WHERE resources::text LIKE ${`%${id}%`}`,
        ];
        return (await Promise.all(tables)).map((rows) => rows.length);
    };

    test("once somebody in the Room has removed it, without a login", async () => {
        const { room, address, tokens, expectOnly } = await connected();
        const visitor = testBrowser(one, codeInMail);
        const url = (await dialog(visitor, room)).match(/hx-post="([^"]*)"[^>]*><span[^>]*>Ben/)?.[1] ?? "";
        expect((await visitor.post(url, {}, { htmx: true })).status).toBe(200);
        await expectOnly(GONE);
        expect((await refresh(tokens.refresh_token, two)).status).toBe(400);
        expect(await leftOf(address)).toEqual([0, 0, 0, 0]);
    });

    test("once it was removed between allowing it and fetching its OAuth tokens", async () => {
        const { ben, room, address } = await connected();
        const { verifier, url } = wish(address);
        const { to } = await allow(ben, url);
        await ben.post(`/app/rooms/${room}/agents/${idOf(address)}/remove`, {}, { htmx: true });
        expect((await redeem(to.searchParams.get("code") ?? "", verifier)).ok).toBe(false);
        expect(await leftOf(address)).toEqual([0, 0, 0, 0]);
    });

    test("once the Room is restricted and its Modeler isn't invited", async () => {
        const { ann, room, expectOnly } = await connected();
        expect((await ann.post(`/app/rooms/${room}/restrict`, {}, { htmx: true })).status).toBe(200);
        await expectOnly(GONE);
    });

    test("once its Modeler was removed from the restricted Room", async () => {
        const { ann, ben, room, expectOnly } = await connected();
        const invite = (await dialog(ann, room)).match(/data-copy-link="(\/app\/invite\/[^"]*)"/)?.[1] ?? "";
        await ben.get(invite);
        await ann.post(`/app/rooms/${room}/restrict`, {}, { htmx: true });
        await expectOnly(IN);
        const url = (await dialog(ann, room)).match(/hx-post="([^"]*invited[^"]*)"[^>]*><span[^>]*>Ben/)?.[1] ?? "";
        expect((await ann.post(url, {}, { htmx: true })).status).toBe(200);
        await expectOnly(GONE);
    });

    test("once its Modeler deleted their login", async () => {
        const { ben, address, expectOnly } = await connected();
        await ben.post("/app/login/delete", {});
        await expectOnly(GONE);
        expect(await leftOf(address)).toEqual([0, 0, 0, 0]);
    });

    test("once the Room is closed, and nothing is left of it once that is erased", async () => {
        const { room, address, expectOnly } = await connected();
        await database.sql`UPDATE rooms SET closed_at = now() WHERE id = ${room}`;
        await expectOnly(CLOSED, CLOSED);
        await database.sql`DELETE FROM rooms WHERE id = ${room}`;
        await expectOnly(GONE, GONE);
        expect(await leftOf(address)).toEqual([0, 0, 0, 0]);
    });
});

describe("the agents of a Room", () => {
    /** The agents of Ann and Ben in one Room with one Model, and that Model's page. */
    async function inOneRoom() {
        const [ann, ben] = [await aModeler("Ann"), await aModeler("Ben")];
        const room = await aRoom(ann);
        await ann.post(`/app/rooms/${room}/walls/1/models`, {});
        const annas = { at: await add(ann, room, "Anna's Claude"), tokens: {} as Tokens };
        const bens = { at: await add(ben, room, "Ben's Claude"), tokens: {} as Tokens };
        annas.tokens = await connect(ann, annas.at);
        bens.tokens = await connect(ben, bens.at);
        const url = `/app/rooms/${room}/models/1`;
        const question = (by: typeof annas, text: string, app = one) =>
            use(by.at, by.tokens, "ask_agent_question", { about: "m1", text }, app);
        return { ann, ben, room, url, annas, bens, question };
    }

    test("read the same Blueprint that a Modeler downloads, in every process", async () => {
        const { ann, url, annas, question } = await inOneRoom();
        await question(annas, "Who orders?");
        const exported = await (await ann.get(`${url}/blueprint?context=1&archetype=CLI`)).text();
        expect(exported).toContain("Who orders?");
        for (const app of [one, two]) {
            const args = { boundedContexts: [1], archetypes: ["CLI"] };
            const read = await use(annas.at, annas.tokens, "read_blueprint", args, app);
            expect(read).toEqual({ isError: false, text: exported });
        }
    });

    test("may ask at the same moment, and every question is kept, but never a sixth open one", async () => {
        const { ann, room, url, annas, bens, question } = await inOneRoom();
        const asked = await Promise.all(
            [1, 2, 3, 4, 5, 6].flatMap((n) => [
                question(annas, `Anna asks ${n}`, n % 2 ? one : two),
                question(bens, `Ben asks ${n}`, n % 2 ? two : one),
            ]),
        );
        const refused = asked.filter((a) => a.isError);
        expect(asked.length - refused.length).toBe(10);
        for (const { text } of refused) expect(text).toContain("5 Agent Questions are open");
        const page = await (await ann.get(url)).text();
        for (const by of ["Anna", "Ben"]) expect(new Set(page.match(new RegExp(`${by} asks \\d`, "g"))).size).toBe(5);

        // Once one of them is removed, the other one goes on, and the questions of both stay.
        await ann.post(`/app/rooms/${room}/agents/${idOf(bens.at)}/remove`, {}, { htmx: true });
        expect(await call(bens.at, bens.tokens.access_token)).toBe(GONE);
        expect(await call(annas.at, annas.tokens.access_token)).toBe(IN);
        expect(await (await ann.get(url)).text()).toContain("Ben asks");
    });
});

describe("the Agent address", () => {
    test("takes calls only, and none that a page of another site makes", async () => {
        const ann = await aModeler("Ann");
        const address = await add(ann, await aRoom(ann), "Anna's laptop");
        const { access_token } = await connect(ann, address);
        const path = new URL(address).pathname;
        const headers = { Authorization: `Bearer ${access_token}` };
        for (const method of ["GET", "DELETE"]) {
            const answer = await one.request(path, { method, headers });
            expect([answer.status, answer.headers.get("Allow")]).toEqual([405, "POST"]);
        }
        const from = (origin: string) =>
            one.request(path, {
                method: "POST",
                headers: {
                    ...headers,
                    Origin: origin,
                    "Content-Type": "application/json",
                    Accept: "application/json, text/event-stream",
                },
                body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
            });
        expect((await from("https://evil.example")).status).toBe(403);
        expect((await from(HOST)).status).toBe(200);
    });
});

test("when Postgres fails, the log has no OAuth token", async () => {
    const ann = await aModeler("Ann");
    const address = await add(ann, await aRoom(ann), "Anna's laptop");
    const tokens = await connect(ann, address);
    await database.sql`ALTER TABLE agent_access_tokens RENAME TO elsewhere`;
    try {
        expect(await call(address, tokens.access_token)).toBe(500);
        expect((await refresh(tokens.refresh_token)).ok).toBe(false);
    } finally {
        await database.sql`ALTER TABLE elsewhere RENAME TO agent_access_tokens`;
    }
    expect(logged.length).toBeGreaterThan(0);
    for (const secret of Object.values(tokens).filter((v) => typeof v === "string" && v.length > 20))
        expect(logged.join()).not.toContain(secret);
});
