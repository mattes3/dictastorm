import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { AsyncResult } from "ts-results-es";
import { blueprintService } from "../../application/blueprint-service";
import {
    fakeChangeProposer,
    fakeDatabase,
    fakeDiagramRenderer,
    fakeLogins,
    fakeMailer,
    fakePdfWriter,
} from "../../application/fakes";
import { type LoginService, loginService } from "../../application/login-service";
import { modelService } from "../../application/model-service";
import { pdfService } from "../../application/pdf-service";
import { roomService } from "../../application/room-service";
import { scriptService } from "../../application/script-service";
import { CODES_PER_ADDRESS } from "../../domain/login";
import { webApp } from "./app";
import { testBrowser } from "./test-browser";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const MODEL_URL = `/app/rooms/${ROOM}/models/1`;
const WALL_URL = `/app/rooms/${ROOM}/walls/1`;
const ANN = "ann@example.org";

/** A server with a Room and a Model in it; without `login`, `LOGIN_SECRET` is unset. */
async function setUp({ login = true, override = {} as Partial<LoginService> } = {}) {
    const db = fakeDatabase();
    const { logins, modelers } = fakeLogins();
    const mailer = fakeMailer();
    const changeProposer = fakeChangeProposer([]).proposer;
    const rooms = roomService({ transactions: db.transactions, newRoomId: () => ROOM, changeProposer });
    let ids = 0;
    const models = modelService({
        transactions: db.transactions,
        changeProposer,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => `s${++ids}`,
    });
    const ref = (await rooms.newModel((await rooms.create("Pizza Shop")).unwrap())).unwrap();
    const app = webApp({
        models,
        rooms,
        blueprints: blueprintService({ transactions: db.transactions }),
        scripts: scriptService({ transactions: db.transactions }),
        pdfs: pdfService({ transactions: db.transactions, pdfWriter: fakePdfWriter() }),
        publicUrl: "https://dictastorm.example.org/",
        plausibleScriptUrl: "https://plausible.example/js/x.js",
        login: login
            ? {
                  service: { ...loginService({ logins, mailer: mailer.mailer }), ...override },
              }
            : undefined,
    });
    const statements = () => db.model(ref)?.state.statements.map((s) => [s.text, s.modeler]);
    return { app, mailer, modelers, statements, browser: () => testBrowser(app, mailer.lastCode) };
}

const textOf = async (res: Response | Promise<Response>) => (await res).text();

/** Every URL and method about the login. */
const loginRoutesOf = (app: Awaited<ReturnType<typeof setUp>>["app"]) =>
    app.routes.filter((r) => r.path.startsWith("/app/login") && r.method !== "ALL");

describe("where login is switched off", () => {
    test("every URL about it answers not found", async () => {
        const { app } = await setUp({ login: false });
        const routes = loginRoutesOf((await setUp()).app);
        expect(routes.length).toBeGreaterThanOrEqual(8);
        for (const { method, path } of routes) {
            const res = await app.request(path, { method });
            expect([method, path, res.status, await res.text()]).toEqual([method, path, 404, "Not found"]);
        }
    });

    test("no page mentions it, also not to a browser that still has a login's cookie", async () => {
        const { app } = await setUp({ login: false });
        for (const page of ["/app", WALL_URL, MODEL_URL, `/app/rooms/${ROOM}/dialog`, `${MODEL_URL}/modeler`]) {
            const res = await app.request(page, { headers: { Cookie: "login.session_token=abc; login=key1" } });
            expect(res.status).toBe(200);
            const shown = (await res.text()).replaceAll(/<(style|script)[^>]*>[\s\S]*?<\/\1>/g, "");
            expect(shown).not.toMatch(/log(ged)?[ -]?(in|out)\b|e-?mail/i);
            expect(res.headers.get("Set-Cookie")).toBeNull();
        }
    });
});

describe("a Modeler who isn't logged in", () => {
    test("is offered to log in on the start page, and dictates with the browser's name as before", async () => {
        const { browser, statements } = await setUp();
        const ben = browser();
        expect(await textOf(ben.get("/app"))).toContain('<a href="/app/login">Log in</a>');
        const asked = await ben.post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" }, { htmx: true });
        expect(asked.headers.get("HX-Retarget")).toBe("#dictation");
        await ben.post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered", modeler: "Ben" }, { htmx: true });
        await ben.post(`${MODEL_URL}/statements`, { text: "it gets baked" }, { htmx: true });
        expect(statements()).toEqual([
            ["a pizza gets ordered", "Ben"],
            ["it gets baked", "Ben"],
        ]);
        expect(ben.cookies.get("modeler")).toBe("Ben");
    });

    test("is sent to the start page from the pages for a login", async () => {
        const { browser } = await setUp();
        for (const page of ["/app/login/name", "/app/login/delete"]) {
            expect((await browser().get(page)).headers.get("Location")).toBe("/app");
            expect((await browser().post(page, { modeler: "Ann" })).headers.get("Location")).toBe("/app");
        }
    });
});

describe("logging in", () => {
    test("leads back to the page the Modeler came from", async () => {
        const { browser } = await setUp();
        const ann = browser();
        ann.cookies.set("modeler", "Ann");
        const res = await ann.logIn(ANN, `${MODEL_URL}?view=time`);
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe(`${MODEL_URL}?view=time`);
        expect(await textOf(ann.get("/app"))).toContain(`as <strong>Ann</strong> (${ANN})`);
    });

    test.each(["https://evil.example/", "//evil.example/app", "/\\evil.example"])(
        "never leads to another site: %s",
        async (from) => {
            const { browser, mailer } = await setUp();
            const ann = browser();
            const page = await textOf(ann.get(`/app/login?from=${encodeURIComponent(from)}`));
            expect(page).not.toContain("evil");
            expect(await textOf(ann.post("/app/login", { email: ANN, from }))).not.toContain("evil");
            const code = mailer.lastCode();
            const res = await ann.post("/app/login/code", { email: ANN, code, from });
            expect(res.headers.get("Location")).toBe("/app/login/name");
            expect((await ann.post("/app/login/name", { modeler: "Ann", from })).headers.get("Location")).toBe("/app");
            const again = await ann.get(`/app/login?from=${encodeURIComponent(from)}`);
            expect(again.headers.get("Location")).toBe("/app");
        },
    );

    test("asks for a name if the browser has none, and then leads back", async () => {
        const { browser } = await setUp();
        const ann = browser();
        const res = await ann.logIn(ANN, WALL_URL);
        const asking = res.headers.get("Location") ?? "";
        expect(asking).toStartWith("/app/login/name?from=");
        expect(await textOf(ann.get(asking))).toContain(`name="from" value="${WALL_URL}"`);
        const refused = await ann.post("/app/login/name", { modeler: " ", from: WALL_URL });
        expect(refused.status).toBe(400);
        expect(await refused.text()).toContain("Give yourself a name.");
        const named = await ann.post("/app/login/name", { modeler: "Ann", from: WALL_URL });
        expect(named.headers.get("Location")).toBe(WALL_URL);
        expect(await textOf(ann.get(MODEL_URL))).toContain('you are: <span class="modeler">Ann</span>');
    });

    test("says before a new code is asked for that slow mail takes a while and that the earlier code stops working", async () => {
        const { browser } = await setUp();
        const page = await textOf(browser().post("/app/login", { email: "ann@example.org", from: "/app" }));
        expect(page).toContain("The mail can take some minutes.");
        expect(page).toMatch(/If you <a href="[^"]*">get a new code<\/a>, the earlier one stops working\./);
    });

    test("refuses a wrong code, and lets the Modeler try again", async () => {
        const { browser, mailer } = await setUp();
        const ann = browser();
        await ann.post("/app/login", { email: ANN, from: WALL_URL });
        const res = await ann.post("/app/login/code", { email: ANN, code: "00000000", from: WALL_URL });
        expect(res.status).toBe(401);
        const page = await res.text();
        expect(page).toContain("This code is wrong");
        expect(page).toContain(`name="from" value="${WALL_URL}"`);
        expect(await textOf(ann.get("/app"))).not.toContain("You are logged in");
        expect((await ann.post("/app/login/code", { email: ANN, code: mailer.lastCode() })).status).toBe(303);
    });

    test("says why no code was mailed", async () => {
        const { browser, mailer } = await setUp();
        const ann = browser();
        const invalid = await ann.post("/app/login", { email: "ann" });
        expect([invalid.status, await invalid.text()]).toEqual([400, expect.stringContaining("no email address")]);
        for (let i = 0; i < CODES_PER_ADDRESS; i++) await ann.post("/app/login", { email: ANN });
        const tooMany = await ann.post("/app/login", { email: ANN });
        expect([tooMany.status, await tooMany.text()]).toEqual([429, expect.stringContaining("Too many codes")]);
        mailer.breakDown();
        const notSent = await ann.post("/app/login", { email: "ben@example.org" });
        expect([notSent.status, await notSent.text()]).toEqual([502, expect.stringContaining("could not be sent")]);
    });

    test("is refused when another site posts the form", async () => {
        const { app, mailer, browser } = await setUp();
        const ann = browser();
        await ann.logIn(ANN);
        const foreign: Record<string, string>[] = [
            { Origin: "https://evil.example" },
            { Origin: "null", "Sec-Fetch-Site": "cross-site" },
        ];
        const posts = loginRoutesOf(app).filter((r) => r.method === "POST");
        for (const { path } of posts) {
            for (const headers of foreign) {
                const form = { email: "eve@example.org", code: "1", modeler: "Eve" };
                expect((await ann.post(path, form, { headers })).status).toBe(403);
            }
        }
        expect(mailer.mails.map((m) => m.to)).toEqual([ANN]);
        expect(await textOf(ann.get("/app"))).toContain(ANN);
    });

    test("works behind a reverse proxy, where the browser's address is PUBLIC_URL", async () => {
        const { browser } = await setUp();
        const headers = { Origin: "https://dictastorm.example.org" };
        expect((await browser().post("/app/login", { email: ANN }, { headers })).status).toBe(200);
    });
});

describe("the pages of the login", () => {
    test("are kept by no browser, load no tracking, and have the email address in no URL", async () => {
        const { browser } = await setUp();
        const ann = browser();
        await ann.logIn(ANN);
        for (const res of [
            await browser().get("/app/login"),
            await browser().post("/app/login", { email: ANN }),
            await ann.get("/app/login/name"),
            await ann.get("/app/login/delete"),
        ]) {
            expect(res.status).toBe(200);
            expect(res.headers.get("Cache-Control")).toBe("no-store");
            const html = await res.text();
            expect(html).not.toContain("plausible");
            expect(html).not.toMatch(/(href|action)="[^"]*(@|%40)/);
        }
        expect((await ann.get("/app")).headers.get("Cache-Control")).toBe("no-store");
    });

    test("no page of a Room has the email address", async () => {
        const { browser } = await setUp();
        const ann = browser();
        await ann.logIn(ANN);
        await ann.post(`${MODEL_URL}/statements`, { text: "x", modeler: "Ann" }, { htmx: true });
        for (const page of [WALL_URL, MODEL_URL, `${MODEL_URL}/statements`, `/app/rooms/${ROOM}/dialog`]) {
            expect(await textOf(ann.get(page))).not.toContain(ANN);
        }
    });
});

describe("the name of a login", () => {
    test("changed on one device is used for new Statements on every other", async () => {
        const { browser, statements } = await setUp();
        const [phone, laptop] = [browser(), browser()];
        phone.cookies.set("modeler", "Ann");
        laptop.cookies.set("modeler", "Somebody else");
        await phone.logIn(ANN);
        await laptop.logIn(ANN);
        await laptop.post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" }, { htmx: true });
        const changed = await phone.post(`${MODEL_URL}/statements`, { text: "", modeler: "Annie" }, { htmx: true });
        expect(await changed.text()).toContain('you are: <span class="modeler">Annie</span>');
        await laptop.post(`${MODEL_URL}/statements`, { text: "it gets baked" }, { htmx: true });
        await laptop.post("/app/login/name", { modeler: "Anna" });
        await phone.post(`${MODEL_URL}/statements`, { text: "it gets eaten" }, { htmx: true });
        expect(statements()).toEqual([
            ["a pizza gets ordered", "Ann"],
            ["it gets baked", "Annie"],
            ["it gets eaten", "Anna"],
        ]);
        expect(phone.cookies.get("modeler")).toBe("Ann");
    });

    test("is asked for with the first Statement when the Modeler left without giving one", async () => {
        const { browser, statements, modelers } = await setUp();
        const ann = browser();
        await ann.logIn(ANN);
        const asked = await ann.post(`${MODEL_URL}/statements`, { text: "x" }, { htmx: true });
        expect(asked.headers.get("HX-Retarget")).toBe("#dictation");
        await ann.post(`${MODEL_URL}/statements`, { text: "x", modeler: "Ann" }, { htmx: true });
        expect(statements()).toEqual([["x", "Ann"]]);
        expect([...modelers.values()].map((m) => m.name.unwrap())).toEqual(["Ann"]);
        expect(ann.cookies.has("modeler")).toBe(false);
    });
});

describe("Log out", () => {
    test("ends the login here, and the browser's own name counts again", async () => {
        const { browser } = await setUp();
        const [here, there] = [browser(), browser()];
        here.cookies.set("modeler", "Ben");
        await here.logIn(ANN);
        await there.logIn(ANN);
        await here.post("/app/login/name", { modeler: "Ann" });
        const before = new Map(here.cookies);
        expect((await here.post("/app/login/logout", {})).headers.get("Location")).toBe("/app");
        expect(await textOf(here.get(MODEL_URL))).toContain('<span class="modeler">Ben</span>');
        for (const [name, value] of before) here.cookies.set(name, value);
        expect(await textOf(here.get("/app"))).not.toContain(ANN);
        expect(await textOf(there.get("/app"))).toContain(ANN);
    });
});

describe("Delete my login", () => {
    test("asks first, and says what happens to the Statements", async () => {
        const { browser, modelers } = await setUp();
        const ann = browser();
        await ann.logIn(ANN);
        expect(await textOf(ann.get("/app"))).toContain('<a href="/app/login/delete">Delete my login</a>');
        const page = await textOf(ann.get("/app/login/delete"));
        expect(page).toContain("Your Statements stay as they are, with your name");
        expect(modelers.size).toBe(1);
    });

    test("logs out every device and leaves the Statements as they are", async () => {
        const { browser, statements, modelers } = await setUp();
        const [here, there] = [browser(), browser()];
        here.cookies.set("modeler", "Ann");
        await here.logIn(ANN);
        await there.logIn(ANN);
        await here.post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" }, { htmx: true });
        expect((await here.post("/app/login/delete", {})).headers.get("Location")).toBe("/app");
        expect(modelers.size).toBe(0);
        for (const device of [here, there]) expect(await textOf(device.get("/app"))).not.toContain(ANN);
        expect(statements()).toEqual([["a pizza gets ordered", "Ann"]]);
    });
});

describe("the server log", () => {
    let logged: ReturnType<typeof spyOn>[] = [];
    beforeAll(() => {
        logged = (["log", "warn", "error"] as const).map((level) => spyOn(console, level).mockImplementation(() => {}));
    });
    afterEach(() => {
        for (const spy of logged) spy.mockClear();
    });
    afterAll(() => {
        for (const spy of logged) spy.mockRestore();
    });

    test("names only the route when logging in breaks", async () => {
        const broken = () => new AsyncResult<never, never>(Promise.reject(new Error("connection refused")));
        const { browser } = await setUp({ override: { mailCode: broken, logIn: broken } });
        const ann = browser();
        expect((await ann.post("/app/login", { email: ANN, from: MODEL_URL })).status).toBe(500);
        expect((await ann.post("/app/login/code", { email: ANN, code: "12345678" })).status).toBe(500);
        const lines = logged.flatMap((spy) => spy.mock.calls.map((call: unknown[]) => String(call[0])));
        expect(lines).toEqual(["POST /app/login failed:", "POST /app/login/code failed:"]);
    });
});
