// A Room restricted to invited Modelers, through the routes (#151).

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { AsyncResult, None, Ok } from "ts-results-es";
import { adminService } from "../../application/admin-service";
import { agentService } from "../../application/agent-service";
import { blueprintService } from "../../application/blueprint-service";
import {
    fakeChangeProposer,
    fakeDatabase,
    fakeDiagramRenderer,
    fakeLogins,
    fakeMailer,
    fakePdfWriter,
} from "../../application/fakes";
import { loginService } from "../../application/login-service";
import { modelService } from "../../application/model-service";
import { pdfService } from "../../application/pdf-service";
import { roomService } from "../../application/room-service";
import { scriptService } from "../../application/script-service";
import { newLogin } from "../../domain/admin-login";
import { webApp } from "./app";
import { type TestBrowser, testBrowser } from "./test-browser";

const SHOP = "shopshopshopshopshop01";
const SHOP_URL = `/app/rooms/${SHOP}`;
const DIALOG = `${SHOP_URL}/dialog`;
const WALL_URL = `${SHOP_URL}/walls/1`;
const KEY = `sk-ant-api03-R2D${"x".repeat(84)}igAA`;
const ADMIN_SECRET = "correct-horse-battery-staple-0001";
const PLAUSIBLE = "https://plausible.example/js/x.js";
const secretNumber = (n: number) => `secretsecretsecret${String(n).padStart(4, "0")}`;
const [ANN, BEN, EVE] = ["ann@example.org", "ben@example.org", "eve@example.org"];
const TITLE = { op: "set_title" as const, title: "Order a Calzone" };

/** A server with the open Room "Pizza Shop", whose Model 1 has a done Statement and a drawing. */
async function setUp() {
    const { logins, modelers } = fakeLogins();
    const db = fakeDatabase(undefined, modelers);
    const { transactions } = db;
    const mailer = fakeMailer();
    const changeProposer = fakeChangeProposer([
        Ok({ summary: "Set the Title", language: "en", changes: [TITLE] }),
    ]).proposer;
    let [secrets, statements] = [0, 0];
    const ids = [SHOP, "bankbankbankbankbank02"];
    const rooms = roomService({
        transactions,
        changeProposer,
        newRoomId: () => ids.shift() ?? "",
        newInviteSecret: () => secretNumber(++secrets),
        now: () => new Date(Date.UTC(2026, 11, 8, 10)),
    });
    const models = modelService({
        transactions,
        changeProposer,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => `s${++statements}`,
    });
    const ref = (await rooms.newModel((await rooms.create("Pizza Shop")).unwrap())).unwrap();
    (await rooms.setApiKey(SHOP, None, KEY)).unwrap();
    (await models.dictate(ref, "the customer orders a calzone", "Ann")).unwrap();
    (await models.processModel(ref)).unwrap();
    (await models.drawModel(ref, { lastAttempt: true })).unwrap();
    const admin = adminService({ transactions });
    const deps = {
        models,
        rooms,
        blueprints: blueprintService({ transactions }),
        scripts: scriptService({ transactions }),
        pdfs: pdfService({ transactions, pdfWriter: fakePdfWriter() }),
        admin: { service: admin, secret: ADMIN_SECRET, isHttps: false },
        plausibleScriptUrl: PLAUSIBLE,
    };
    /** No agent ever gets connected here. */
    const notHere = (): never => {
        throw new Error("nobody may get this far");
    };
    const login = {
        service: loginService({ logins, mailer: mailer.mailer }),
        agents: {
            service: agentService({ transactions, connections: { isOf: () => Ok(false).toAsyncResult() } }),
            authorization: { check: notHere, answer: notHere, exchange: notHere },
        },
    };
    const app = webApp({ ...deps, login, publicUrl: "https://dictastorm.example.org" });
    /** The same server after a restart without `LOGIN_SECRET`. */
    const appWithoutLogin = webApp({ ...deps, publicUrl: "http://localhost" });
    const browser = (on = app) => testBrowser(on, mailer.lastCode);
    const loggedIn = async (email: string) => {
        const device = browser();
        device.cookies.set("modeler", email.slice(0, 1).toUpperCase() + email.slice(1, 3));
        await device.logIn(email);
        return device;
    };
    return { app, appWithoutLogin, admin, changeProposer, db, ref, rooms, modelers, browser, loggedIn };
}

const linkIn = (html: string) => html.match(/data-copy-link="(\/app\/invite\/[^"]*)"/)?.[1] ?? "";
const linkFor = async (device: TestBrowser) => linkIn(await (await device.get(DIALOG, { htmx: true })).text());

/** The Room restricted by Ann. Ben is invited; Eve only visited it while it was open. */
async function restricted() {
    const set = await setUp();
    const [ann, ben, eve] = [await set.loggedIn(ANN), await set.loggedIn(BEN), await set.loggedIn(EVE)];
    await ben.get(await linkFor(ann));
    await eve.get(WALL_URL);
    expect((await ann.post(`${SHOP_URL}/restrict`, {}, { htmx: true })).status).toBe(200);
    return { ...set, ann, ben, eve, link: await linkFor(ann) };
}

type App = Awaited<ReturnType<typeof setUp>>["app"];

/** Every route, with its method. */
const routesOf = (app: App) => app.routes.filter((r) => r.method !== "ALL");

/** Every URL and method of the Room, so that a new one is tested too. */
const inRoom = (app: App) =>
    routesOf(app)
        .filter((r) => r.path.startsWith("/app/rooms/:room"))
        .map((r) => ({
            method: r.method,
            path: r.path
                .replace(":room", SHOP)
                .replace(":file", "time.svg")
                .replace(":id", "s1")
                .replaceAll(/:\w+/g, "1"),
        }));

const FORM = { text: "x", name: "Cinema", order: "newestFirst", apiKey: KEY, boundedContext: "1" };
const send = (device: TestBrowser, { method, path }: { method: string; path: string }, htmx = false) =>
    method === "GET" ? device.get(path, { htmx }) : device.post(path, FORM, { htmx });

/** Nothing about the Room is in this answer, not even in its headers. */
async function saysNothingAboutTheRoom(res: Response) {
    const all = `${await res.text()} ${JSON.stringify([...res.headers])}`;
    for (const secret of ["Pizza Shop", "Cinema", "alzone", "sk-ant", "<svg", "secretsecret", "Ann", "Ben", "@"]) {
        expect(all).not.toContain(secret);
    }
}

describe("every URL of a restricted Room", () => {
    test("refuses whoever is not invited, and changes, tells and records nothing", async () => {
        const { app, appWithoutLogin, db, ref, eve, browser, ann, rooms } = await restricted();
        const urls = inRoom(app);
        expect(urls.length).toBeGreaterThan(35);
        const shownToAnn = async () =>
            Promise.all([DIALOG, `${SHOP_URL}/bounded-contexts`].map(async (url) => (await ann.get(url)).text()));
        const before = [db.room(SHOP), db.model(ref), db.apiKey(SHOP), await shownToAnn()];
        const visitsOfEve = await (await eve.get("/app")).text();
        for (const device of [eve, browser(), browser(appWithoutLogin)]) {
            for (const url of urls) {
                const res = await send(device, url);
                expect([url, res.status, res.headers.get("Cache-Control")]).toEqual([url, 403, "no-store"]);
                expect(await res.clone().text()).toContain("<title>Restricted Room – Dictastorm</title>");
                await saysNothingAboutTheRoom(res);
                const open = await send(device, url, true);
                expect([url, open.status, open.headers.get("HX-Refresh")]).toEqual([url, 403, "true"]);
                await saysNothingAboutTheRoom(open);
            }
            for (const path of ["", "/", "/walls/9", "/models/9", "/no-such-page"]) {
                expect((await device.get(SHOP_URL + path)).status).toBe(403);
            }
        }
        expect((await rooms.access(SHOP, Ok("nobody").toOption())).isErr()).toBe(true);
        expect([db.room(SHOP), db.model(ref), db.apiKey(SHOP), await shownToAnn()]).toEqual(before);
        expect(await (await eve.get("/app")).text()).toBe(visitsOfEve);
    });

    test("is all there is of the Room: no other route leads into one", async () => {
        const { app } = await setUp();
        // A new route either is below a Room's URL, where the check covers it, or belongs in this list: then make
        // sure that it tells nobody anything about a Room they may not enter.
        const others = routesOf(app)
            .filter((r) => !r.path.startsWith("/app/rooms/:room"))
            // What is below a read-only link has a check of its own, and tests in read-only-room.test.ts.
            .filter((r) => !/^\/app\/(admin|login|read)(\/|$)/.test(r.path))
            .map((r) => `${r.method} ${r.path}`);
        // A route with a check of its own, such as where a form was posted from, is listed twice.
        expect([...new Set(others)].sort()).toEqual([
            "DELETE /app/agents/:agent",
            "GET /",
            "GET /.well-known/oauth-authorization-server/app/connect",
            "GET /.well-known/oauth-protected-resource/app/agents/:agent",
            "GET /app",
            "GET /app/",
            "GET /app/agents/:agent",
            "GET /app/bounded-contexts.js",
            "GET /app/connect",
            "GET /app/htmx.min.js",
            "GET /app/invite",
            "GET /app/invite/:secret",
            "GET /app/page.js",
            "GET /app/room.js",
            "GET /app/schemas/blueprint/:file{[123456]\\.json}",
            "GET /app/wall.js",
            "POST /app/agents/:agent",
            "POST /app/connect",
            "POST /app/connect/token",
            "POST /app/rooms",
            "POST /app/visited-rooms/take-off",
        ]);
        // A handler for every method would hide among the middleware.
        const forAll = app.routes.filter((r) => r.method === "ALL" && !r.path.endsWith("*"));
        expect(forAll.map((r) => r.path)).toEqual([]);
    });

    test("works for invited Modelers as before, and is kept by no browser without asking again", async () => {
        const { app, ann, ben, db, ref } = await restricted();
        for (const device of [ann, ben]) {
            const page = await device.get(`${SHOP_URL}/models/1`);
            expect([page.status, page.headers.get("Cache-Control")]).toEqual([200, "no-store"]);
            expect(await page.text()).toContain("the customer orders a calzone");
            for (const { method, path } of inRoom(app)) {
                if (method === "GET") expect([path, (await device.get(path)).status]).not.toEqual([path, 403]);
            }
        }
        await ben.post(`${SHOP_URL}/models/1/statements`, { text: "it is baked" }, { htmx: true });
        expect(db.model(ref)?.state.statements.map((s) => s.modeler)).toEqual(["Ann", "Ben"]);
    });

    test("has a drawing fetched again each time, which costs little while it is the same", async () => {
        const { ben, ann, rooms, ref } = await restricted();
        const [shown] = (await rooms.modelsOnWall({ room: SHOP, wall: 1 }, "alphabetic")).unwrap();
        const hash = shown?.drawings.time.unwrap().hash;
        const svg = `${SHOP_URL}/models/${ref.model}/views/time.svg?v=${hash}`;
        const first = await ben.get(svg);
        expect([first.status, first.headers.get("Cache-Control")]).toEqual([200, "private, no-cache"]);
        const again = () => ben.get(svg, { headers: { "If-None-Match": first.headers.get("ETag") ?? "" } });
        expect([(await again()).status, await (await again()).text()]).toEqual([304, ""]);
        await ann.post(`${SHOP_URL}/invited/1/remove`, {}, { htmx: true });
        expect((await again()).status).toBe(403);
    });
});

describe("the page that refuses", () => {
    test("says that an invite link is needed, and offers a login only to whoever isn't logged in", async () => {
        const { browser, eve } = await restricted();
        const page = `${SHOP_URL}/models/1?view=time`;
        const html = await (await browser().get(page)).text();
        expect(html).toContain("This Room is restricted");
        expect(html).toContain("invite link");
        expect(html).toContain(`href="/app/login?${new URLSearchParams({ from: page }).toString()}"`);
        const loggedIn = await (await eve.get(page)).text();
        expect(loggedIn).toContain("invite link");
        expect(loggedIn).not.toContain("/app/login");
    });

    test("leads to the start page, for everyone who is refused", async () => {
        const { browser, eve, appWithoutLogin } = await restricted();
        for (const device of [eve, browser(), browser(appWithoutLogin)]) {
            expect(await (await device.get(WALL_URL)).text()).toContain('<a href="/app">Go to the start page</a>');
        }
    });

    test("lets an invited Modeler in who only had to log in", async () => {
        const { browser } = await restricted();
        const phone = browser();
        phone.cookies.set("modeler", "Ben");
        const back = await phone.logIn(BEN, WALL_URL);
        expect((await phone.get(back.headers.get("Location") ?? "")).status).toBe(200);
    });

    test("where login is switched off, speaks of no login and says who can help", async () => {
        const { appWithoutLogin, browser, link, ann } = await restricted();
        const device = browser(appWithoutLogin);
        for (const url of [WALL_URL, link]) {
            const res = await device.get(url);
            expect(res.status).toBe(403);
            const html = (await res.text()).replace(/<style>[\s\S]*<\/style>/, "");
            expect(html).toContain("the Admin");
            expect(html).not.toMatch(/log.?in/i);
        }
        // The cookie of a login from before counts no more either.
        for (const [name, value] of ann.cookies) device.cookies.set(name, value);
        expect((await device.get(WALL_URL)).status).toBe(403);
    });
});

describe("a Modeler who was removed", () => {
    test("is refused at the next action or refresh of an open page, and can't come back with the old link", async () => {
        const { ann, ben, link, db, ref } = await restricted();
        for (const page of [WALL_URL, `${SHOP_URL}/models/1`]) expect((await ben.get(page)).status).toBe(200);
        const dialog = await (await ann.get(DIALOG, { htmx: true })).text();
        const button = dialog.match(/hx-post="([^"]*\/invited\/\d+\/remove)"[\s\S]*?Remove Ben/)?.[1] ?? "";
        const after = await ann.post(button, {}, { htmx: true });
        expect(after.status).toBe(200);
        const newLink = linkIn(await after.text());
        expect(newLink).not.toBe(link);
        const polls = [`${WALL_URL}/models?fingerprint=x`, `${SHOP_URL}/models/1/statements`, DIALOG];
        for (const poll of polls) {
            const res = await ben.get(poll, { htmx: true });
            expect([poll, res.status, res.headers.get("HX-Refresh")]).toEqual([poll, 403, "true"]);
        }
        const before = db.model(ref);
        const dictated = await ben.post(`${SHOP_URL}/models/1/statements`, { text: "x" }, { htmx: true });
        expect([dictated.status, db.model(ref)]).toEqual([403, before]);
        const gone = await ben.get(link);
        expect(gone.status).toBe(404);
        await saysNothingAboutTheRoom(gone);
        expect((await ben.get(WALL_URL)).status).toBe(403);
    });

    test("while Claude checked the API Key they pasted doesn't change the Room's", async () => {
        const { ann, ben, db, changeProposer } = await restricted();
        const before = db.apiKey(SHOP);
        changeProposer.checkApiKey = () =>
            new AsyncResult(ann.post(`${SHOP_URL}/invited/1/remove`, {}, { htmx: true }).then(() => Ok.EMPTY));
        const res = await ben.post(`${SHOP_URL}/api-key`, { apiKey: `${KEY.slice(0, -4)}Bens` }, { htmx: true });
        expect([res.status, res.headers.get("HX-Refresh")]).toEqual([403, "true"]);
        await saysNothingAboutTheRoom(res);
        expect(db.apiKey(SHOP)).toEqual(before);
    });

    test("while their change to the Bounded Contexts waited for its turn gets none of them, made or refused", async () => {
        for (const name of ["Cinema", ""]) {
            const { ann, ben, rooms } = await restricted();
            const { addModule } = rooms;
            rooms.addModule = (ref, given) =>
                Ok.EMPTY.toAsyncResult()
                    .map(() => ann.post(`${SHOP_URL}/invited/1/remove`, {}, { htmx: true }))
                    .andThen(() => addModule(ref, given));
            const res = await ben.post(`${SHOP_URL}/bounded-contexts/1/modules`, { name }, { htmx: true });
            expect([name, res.status, res.headers.get("HX-Refresh")]).toEqual([name, 403, "true"]);
            await saysNothingAboutTheRoom(res);
        }
    });

    test("while the page of the Bounded Contexts was read gets none of them, and neither does one without a login", async () => {
        const { ann, ben, browser, rooms } = await restricted();
        const { boundedContextsWithModels } = rooms;
        /** What Ann does once the page is read, before it is answered. */
        const meanwhile = (url: string) => {
            rooms.boundedContextsWithModels = (id) =>
                boundedContextsWithModels(id).map(async (found) => {
                    expect((await ann.post(`${SHOP_URL}/${url}`, {}, { htmx: true })).status).toBe(200);
                    return found;
                });
        };
        meanwhile("invited/1/remove");
        const removed = await ben.get(`${SHOP_URL}/bounded-contexts`);
        expect(removed.status).toBe(403);
        await saysNothingAboutTheRoom(removed);

        await ann.post(`${SHOP_URL}/lift-restriction`, {}, { htmx: true });
        meanwhile("restrict");
        const notLoggedIn = await browser().get(`${SHOP_URL}/bounded-contexts`);
        expect(notLoggedIn.status).toBe(403);
        await saysNothingAboutTheRoom(notLoggedIn);
    });

    test("gets nothing from a request that they began while they were invited", async () => {
        const { app, ann, ben, db } = await restricted();
        const body = new TransformStream<Uint8Array, Uint8Array>();
        const writer = body.writable.getWriter();
        const cookies = [...ben.cookies].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ");
        const slow = app.request(`${SHOP_URL}/name`, {
            method: "POST",
            body: body.readable,
            headers: { Cookie: cookies, "Content-Type": "application/x-www-form-urlencoded", "HX-Request": "true" },
        });
        void writer.write(new TextEncoder().encode("name=Ben"));
        await Bun.sleep(5);
        expect((await ann.post(`${SHOP_URL}/invited/1/remove`, {}, { htmx: true })).status).toBe(200);
        await writer.write(new TextEncoder().encode("%27s"));
        await writer.close();
        const res = await slow;
        expect(res.status).toBe(403);
        await saysNothingAboutTheRoom(res);
        expect(db.room(SHOP)?.name).toBe("Pizza Shop");
    });
});

describe("a form that another site posts", () => {
    const FOREIGN: Record<string, string>[] = [
        { Origin: "https://evil.example" },
        { Origin: "null", "Sec-Fetch-Site": "cross-site" },
    ];

    test("changes neither who may enter a Room nor the list of visited Rooms", async () => {
        const { ann, eve, link, db } = await restricted();
        const list = await (await eve.get("/app")).text();
        const entry = list.match(/name="entry" value="([^"]*)"/)?.[1] ?? "";
        for (const headers of FOREIGN) {
            for (const url of ["invite-link", "restrict", "lift-restriction", "invited/1/remove"]) {
                const res = await ann.post(`${SHOP_URL}/${url}`, {}, { headers });
                expect([url, res.status, await res.text()]).toEqual([url, 403, "Forbidden"]);
            }
            expect((await eve.post("/app/visited-rooms/take-off", { entry }, { headers })).status).toBe(403);
        }
        expect(await (await eve.get("/app")).text()).toBe(list);
        expect([db.room(SHOP)?.restricted, await linkFor(ann)]).toEqual([true, link]);
        expect(await (await ann.get(DIALOG)).text()).toContain("Remove Ben");
    });

    test("is told from one of our own behind a reverse proxy, with PUBLIC_URL or by what the browser says", async () => {
        const { ann } = await restricted();
        const ours: Record<string, string>[] = [
            { Origin: "https://dictastorm.example.org" },
            { Origin: "https://unknown.example.org", "Sec-Fetch-Site": "same-origin" },
        ];
        for (const headers of ours) {
            expect((await ann.post(`${SHOP_URL}/invite-link`, {}, { headers, htmx: true })).status).toBe(200);
        }
    });
});

describe("the invite link", () => {
    test("is what Copy invite link copies, in an open Room too, and it has nothing of the Room's ID", async () => {
        const { ann, link, browser } = await restricted();
        expect(link).toBe(`/app/invite/${secretNumber(2)}`);
        expect(await linkFor(ann)).toBe(link);
        const open = await setUp();
        for (const device of [open.browser(), browser(open.appWithoutLogin)]) {
            expect(await linkFor(device)).toBe(`/app/invite/${secretNumber(1)}`);
        }
    });

    test("invites a logged-in Modeler and takes them into the Room", async () => {
        const { eve, link } = await restricted();
        const res = await eve.get(link);
        expect([res.status, res.headers.get("Location")]).toEqual([303, WALL_URL]);
        expect((await eve.get(WALL_URL)).status).toBe(200);
    });

    test("of an open Room works without a login, also where that is switched off, and invites nobody", async () => {
        const { browser, appWithoutLogin, loggedIn } = await setUp();
        const link = await linkFor(browser());
        for (const device of [browser(), browser(appWithoutLogin)]) {
            const res = await device.get(link);
            expect([res.status, res.headers.get("Location")]).toEqual([303, WALL_URL]);
            expect(device.cookies.size).toBe(0);
        }
        expect(await (await (await loggedIn(ANN)).get(DIALOG)).text()).toContain("Nobody is invited yet");
    });

    test("of a restricted Room asks for a login first, and its secret is in no other URL", async () => {
        const { browser, link } = await restricted();
        const secret = secretNumber(2);
        const phone = browser();
        phone.cookies.set("modeler", "Flo");
        const asked = await phone.get(link);
        expect(asked.status).toBe(401);
        const html = await asked.text();
        expect(html).toContain('href="/app/login?from=%2Fapp%2Finvite"');
        for (const told of [secret, SHOP, "Pizza Shop", "plausible"]) expect(html).not.toContain(told);
        expect(asked.headers.get("Referrer-Policy")).toBe("no-referrer");
        const kept = asked.headers.getSetCookie().find((cookie) => cookie.includes(secret)) ?? "";
        expect(kept).toContain("HttpOnly");
        expect(kept).toContain("SameSite=Lax");
        expect(kept).toContain("Path=/app/invite");

        const loginPage = await (await phone.get("/app/login?from=%2Fapp%2Finvite")).text();
        expect(loginPage).not.toContain(secret);
        const back = await phone.logIn("flo@example.org", "/app/invite");
        expect(back.headers.get("Location")).toBe("/app/invite");
        const entered = await phone.get("/app/invite");
        expect([entered.status, entered.headers.get("Location")]).toEqual([303, WALL_URL]);
        expect([...phone.cookies.values()]).not.toContain(secret);
        expect((await phone.get(WALL_URL)).status).toBe(200);
    });

    test("that was replaced or never existed says so, tells nothing, and invites nobody", async () => {
        const { ann, eve, browser, link } = await restricted();
        const phone = browser();
        await phone.get(link);
        const replaced = await ann.post(`${SHOP_URL}/invite-link`, {}, { htmx: true });
        expect(replaced.status).toBe(200);
        expect(await replaced.text()).toContain("This is a new invite link.");
        expect(await (await ann.get(`${SHOP_URL}/dialog`, { htmx: true })).text()).not.toContain('role="status"');
        const links = [link, `/app/invite/${secretNumber(99)}`, "/app/invite/x", "/app/invite/%00", "/app/invite"];
        for (const device of [eve, browser()]) {
            for (const old of links) {
                const res = await device.get(old);
                expect([old, res.status]).toEqual([old, 404]);
                expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
                expect(res.headers.get("Cache-Control")).toBe("no-store");
                expect(await res.clone().text()).not.toContain("plausible");
                await saysNothingAboutTheRoom(res);
            }
        }
        // Whoever was on the way through the login meanwhile isn't invited either.
        await phone.logIn("flo@example.org", "/app/invite");
        expect((await phone.get("/app/invite")).status).toBe(404);
        expect((await phone.get(WALL_URL)).status).toBe(403);
        expect((await eve.get(await linkFor(ann))).status).toBe(303);
    });
});

describe("the Room dialog", () => {
    test("shows visitors who would lose access, restricts the Room, shows who is invited, and lifts it", async () => {
        const { loggedIn } = await setUp();
        const [ann, eve] = [await loggedIn(ANN), await loggedIn(EVE)];
        for (const device of [ann, eve]) await device.get(WALL_URL);
        const open = await (await ann.get(DIALOG, { htmx: true })).text();
        expect(open).toContain("so would these visitors: Eve.");
        expect(open).toContain(`hx-post="${SHOP_URL}/restrict"`);
        const after = await (await ann.post(`${SHOP_URL}/restrict`, {}, { htmx: true })).text();
        expect(linkIn(after)).not.toBe(linkIn(open));
        expect(after).toContain("This is a new invite link.");
        expect((await eve.get(linkIn(open))).status).toBe(404);
        const again = await (await ann.post(`${SHOP_URL}/restrict`, {}, { htmx: true })).text();
        expect(linkIn(again)).toBe(linkIn(after));
        expect(again).not.toContain("This is a new invite link.");
        expect(after).toMatch(/Ann[\s\S]*\(you\)[\s\S]*December 8, 2026/);
        expect(after).not.toContain("Eve");
        expect(after).not.toContain("Remove Ann");
        expect((await eve.get(WALL_URL)).status).toBe(403);
        const lifted = await ann.post(`${SHOP_URL}/lift-restriction`, {}, { htmx: true });
        expect(await lifted.text()).toContain("so would these visitors: Eve.");
        expect((await eve.get(WALL_URL)).status).toBe(200);
    });

    test("wants a login for restricting, and nothing else about it exists where login is switched off", async () => {
        const { browser, appWithoutLogin, db } = await setUp();
        const stranger = browser();
        const html = await (await stranger.get(DIALOG, { htmx: true })).text();
        expect(html).toContain(`href="/app/login?${new URLSearchParams({ from: SHOP_URL }).toString()}"`);
        expect(html).not.toContain(`${SHOP_URL}/restrict`);
        const refused = await stranger.post(`${SHOP_URL}/restrict`, {}, { htmx: true });
        expect([refused.status, await refused.text()]).toEqual([400, expect.stringContaining("Log in")]);
        const off = browser(appWithoutLogin);
        const without = await (await off.get(DIALOG, { htmx: true })).text();
        expect(without).toContain("New invite link");
        expect(without).not.toMatch(/restrict|log.?in|invited/i);
        for (const url of ["restrict", "lift-restriction", "invited/1/remove"]) {
            expect((await off.post(`${SHOP_URL}/${url}`, {}, { htmx: true })).status).toBe(404);
        }
        expect(db.room(SHOP)?.restricted).toBe(false);
    });

    test("is the only place in a Room with the invite link, and no page has another one's email address", async () => {
        const { app, ann, ben } = await restricted();
        for (const { path } of inRoom(app).filter((r) => r.method === "GET")) {
            const html = await (await ben.get(path)).text();
            for (const email of [ANN, BEN, EVE]) expect([path, html.includes(email)]).toEqual([path, false]);
            expect([path, html.includes("secretsecret")]).toEqual([path, path === DIALOG]);
        }
        const start = await (await ann.get("/app")).text();
        expect([start.includes(ANN), start.includes(BEN)]).toEqual([true, false]);
    });
});

describe("the start page", () => {
    test("marks a restricted Room, under its old name and without a link, for whoever is not invited", async () => {
        const { ann, ben, eve } = await restricted();
        await ann.post(`${SHOP_URL}/name`, { name: "Secret Plans" }, { htmx: true });
        await ben.get(WALL_URL);
        const html = await (await eve.get("/app")).text();
        expect(html).toContain("Pizza Shop");
        expect(html).toContain("Restricted: you need an invite link");
        expect(html).not.toContain("Secret Plans");
        expect(html).not.toContain(`href="${SHOP_URL}"`);
        const bens = await (await ben.get("/app")).text();
        expect(bens).toContain(`<a href="${SHOP_URL}">Secret Plans</a>`);
        expect(bens).not.toContain("Restricted:");
        const entry = html.match(/name="entry" value="([^"]*)"/)?.[1] ?? "";
        await eve.post("/app/visited-rooms/take-off", { entry });
        expect(await (await eve.get("/app")).text()).not.toContain("Pizza Shop");
    });

    test("marks one that is closed too as closed, and offers no way in, since an invite link can't help", async () => {
        const { eve, admin } = await restricted();
        (await admin.closeRoom(1, new Date())).unwrap();
        const html = await (await eve.get("/app")).text();
        const entry = html
            .match(/<li>(.*?)<form/s)?.[1]
            ?.replaceAll(/<[^>]*>/g, "")
            .trim();
        expect(entry).toBe("Pizza Shop (closed) Restricted");
        expect(html).not.toContain(`href="${SHOP_URL}"`);
    });

    test("invites whoever starts a Room while logged in", async () => {
        const { loggedIn } = await setUp();
        const ann = await loggedIn(ANN);
        const wall = (await ann.post("/app/rooms", { name: "Bank" })).headers.get("Location") ?? "";
        const dialog = await (await ann.get(wall.replace("/walls/1", "/dialog"), { htmx: true })).text();
        expect(dialog).toMatch(/Ann[\s\S]*\(you\)/);
    });
});

describe("the Admin", () => {
    test("lifts a restriction, and sees no invite link", async () => {
        const { browser, link } = await restricted();
        const admin = browser();
        admin.cookies.set("admin", newLogin(ADMIN_SECRET, new Date()));
        const pages = ["/app/admin", "/app/admin/rooms/1", "/app/admin/rooms/1/lift-restriction"];
        for (const url of pages) {
            const html = await (await admin.get(url)).text();
            expect([url, html.includes("estrict")]).toEqual([url, true]);
            for (const told of [link, "secretsecret", SHOP]) expect(html).not.toContain(told);
        }
        const log = spyOn(console, "log").mockImplementation(() => {});
        try {
            const res = await admin.post("/app/admin/rooms/1/lift-restriction", {});
            expect(res.headers.get("Location")).toBe("/app/admin/rooms/1");
            expect(log.mock.calls).toEqual([["The Admin lifted the restriction of Room 1"]]);
        } finally {
            log.mockRestore();
        }
        expect((await browser().get(WALL_URL)).status).toBe(200);
        expect(await (await admin.get("/app/admin/rooms/1")).text()).not.toContain("estrict");
        expect((await admin.get("/app/admin/rooms/9/lift-restriction")).status).toBe(404);
        expect((await admin.post("/app/admin/rooms/9/lift-restriction", {})).status).toBe(404);
    });
});

describe("when Postgres is gone", () => {
    const errors = spyOn(console, "error").mockImplementation(() => {});
    afterEach(() => errors.mockClear());

    test("neither the log nor analytics gets an invite link", async () => {
        const { rooms, app } = await setUp();
        const link = `/app/invite/${secretNumber(1)}`;
        const broken = webApp({
            rooms: {
                ...rooms,
                openInviteLink: () => {
                    throw Object.assign(new Error("connection lost"), { detail: `Key (secret)=(${secretNumber(1)})` });
                },
            },
            models: {} as Parameters<typeof webApp>[0]["models"],
            blueprints: {} as Parameters<typeof webApp>[0]["blueprints"],
            scripts: {} as Parameters<typeof webApp>[0]["scripts"],
            pdfs: {} as Parameters<typeof webApp>[0]["pdfs"],
            publicUrl: "http://localhost",
            plausibleScriptUrl: PLAUSIBLE,
        });
        const res = await broken.request(link);
        expect([res.status, res.headers.get("Referrer-Policy")]).toEqual([500, "no-referrer"]);
        expect(await res.text()).not.toContain("plausible");
        const logged = Bun.inspect(errors.mock.calls);
        expect(logged).toContain("GET /app/invite/:secret failed:");
        expect(logged).not.toContain("secretsecret");
        expect((await app.request(link)).status).toBe(303);
        errors.mockRestore();
    });
});

describe("where login is switched off", () => {
    test("the Room dialog speaks of no agents, and none of their URLs exists", async () => {
        const { app, appWithoutLogin, browser, loggedIn, rooms } = await setUp();
        const ann = await loggedIn(ANN);
        const add = { name: "Anna's laptop" };
        const added = await (await ann.post(`${SHOP_URL}/agents`, add, { htmx: true })).text();
        const agent = added.match(/\/app\/agents\/([\w-]+)/)?.[1] ?? "";
        const urls = [
            `/app/connect?resource=https://dictastorm.example.org/app/agents/${agent}`,
            "/.well-known/oauth-authorization-server/app/connect",
            `/.well-known/oauth-protected-resource/app/agents/${agent}`,
        ];
        for (const url of urls) expect([url, (await app.request(url)).status]).not.toEqual([url, 404]);

        const device = browser(appWithoutLogin);
        for (const url of urls) expect([url, (await device.get(url)).status]).toEqual([url, 404]);
        for (const url of [`${SHOP_URL}/agents`, "/app/connect", "/app/connect/token", `/app/agents/${agent}`])
            expect([url, (await device.post(url, add)).status]).toEqual([url, 404]);
        expect(await (await device.get(DIALOG, { htmx: true })).text()).not.toMatch(/agent/i);
        expect((await rooms.read(SHOP)).isOk()).toBe(true);
    });
});

describe("the agents of a Room", () => {
    test("are added by a logged-in Modeler only, with a name that is refused beside the field", async () => {
        const { loggedIn, browser } = await setUp();
        const ann = await loggedIn(ANN);
        const add = async (device: TestBrowser, name: string) => {
            const res = await device.post(`${SHOP_URL}/agents`, { name }, { htmx: true });
            return [res.status, await res.text()] as const;
        };
        const [status, html] = await add(ann, "Anna's laptop");
        expect(status).toBe(200);
        expect(html).toMatch(/<code>https:\/\/dictastorm\.example\.org\/app\/agents\/[\w-]{22}<\/code>/);
        expect(html).toContain('id="room-dialog-access" aria-labelledby="room-dialog-tab-access">');
        for (const [name, why] of [
            ["ANNA'S LAPTOP", "Another agent in this Room has this name."],
            [" ", "Give the agent a name."],
            ["x".repeat(41), "The name of an agent has at most 40 characters."],
        ] as const) {
            const [status, html] = await add(ann, name);
            expect([status, html.includes(why)]).toEqual([400, true]);
        }
        const [refused, page] = await add(browser(), "Somebody's");
        expect([refused, page.includes("to add an agent")]).toEqual([400, true]);
        expect(page).not.toContain("Somebody&#39;s");
    });

    test("are not shown by the read-only link", async () => {
        const { loggedIn, browser, rooms } = await setUp();
        const ann = await loggedIn(ANN);
        await ann.post(`${SHOP_URL}/agents`, { name: "Anna's laptop" }, { htmx: true });
        (await rooms.createReadOnlyLink(SHOP, None)).unwrap();
        const secret = (await rooms.access(SHOP, None)).unwrap().readOnlySecret.unwrap();
        for (const path of ["/walls/1", "/models/1"])
            expect(await (await browser().get(`/app/read/${secret}${path}`)).text()).not.toMatch(/laptop|\/agents/);
        expect((await browser().get(`/app/read/${secret}/agents`)).status).toBe(404);
    });
});
