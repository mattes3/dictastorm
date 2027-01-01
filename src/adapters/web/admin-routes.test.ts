import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { Err, None } from "ts-results-es";
import { adminService } from "../../application/admin-service";
import { blueprintService } from "../../application/blueprint-service";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer, fakePdfWriter } from "../../application/fakes";
import { modelService } from "../../application/model-service";
import { pdfService } from "../../application/pdf-service";
import { roomService } from "../../application/room-service";
import { scriptService } from "../../application/script-service";
import { newLogin } from "../../domain/admin-login";
import { webApp } from "./app";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const SECRET = "correct-horse-battery-staple-0001";
const KEY = `sk-ant-api03-R2D${"x".repeat(84)}igAA`;
const NOW = new Date(Date.UTC(2026, 11, 8, 10));
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);

/** A server with one Room, its API Key and one Statement; without `admin`, `ADMIN_SECRET` is unset. */
async function setUp({ time = { now: NOW }, admin = true, isHttps = false, dictatedAt = NOW } = {}) {
    const { transactions } = fakeDatabase(() => NOW);
    const changeProposer = fakeChangeProposer([Err({ kind: "statement", reason: "no calzone here" })]).proposer;
    const now = () => NOW;
    const rooms = roomService({ transactions, now, changeProposer, newRoomId: () => ROOM });
    const models = modelService({
        transactions,
        now: () => dictatedAt,
        changeProposer,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => "s1",
    });
    const ref = (await rooms.newModel((await rooms.create("Pizza Shop")).unwrap())).unwrap();
    (await rooms.setApiKey(ROOM, None, KEY)).unwrap();
    (await models.dictate(ref, "the customer orders a calzone", "Ann")).unwrap();
    const app = webApp({
        models,
        rooms,
        blueprints: blueprintService({ transactions }),
        scripts: scriptService({ transactions }),
        pdfs: pdfService({ transactions, pdfWriter: fakePdfWriter() }),
        publicUrl: "http://localhost",
        plausibleScriptUrl: "https://plausible.example/js/x.js",
        admin: admin
            ? { service: adminService({ transactions }), secret: SECRET, isHttps, now: () => time.now }
            : undefined,
    });
    const get = (path: string, login = newLogin(SECRET, NOW)) =>
        app.request(path, { headers: { Cookie: `admin=${login}` } });
    const logIn = (secret: string) =>
        app.request("/app/admin/login", { method: "POST", body: new URLSearchParams({ secret }) });
    const post = (path: string, form: Record<string, string> = {}) =>
        app.request(path, {
            method: "POST",
            body: new URLSearchParams(form),
            headers: { Cookie: `admin=${newLogin(SECRET, time.now)}` },
        });
    return { app, get, post, logIn, rooms, models, ref, processModel: () => models.processModel(ref) };
}

const cookieOf = (res: Response) => res.headers.get("Set-Cookie") ?? "";

/** Every URL and method the admin pages answer, but the login's own, so that a new one is tested too. */
const guarded = (app: Awaited<ReturnType<typeof setUp>>["app"]) => {
    const all = app.routes
        .filter((r) => r.path.startsWith("/app/admin") && r.method !== "ALL" && r.path !== "/app/admin/login")
        .map((r) => ({ method: r.method, path: r.path.replaceAll(/:\w+/g, "1") }));
    return [...all, { method: "GET", path: "/app/admin/no-such-page" }];
};

describe("without ADMIN_SECRET", () => {
    test("every URL under /app/admin answers not found", async () => {
        const { app } = await setUp({ admin: false });
        const withPages = (await setUp()).app;
        const login = { method: "POST", path: "/app/admin/login" };
        for (const { method, path } of [...guarded(withPages), login, { ...login, method: "GET" }]) {
            const res = await app.request(path, { method });
            expect([method, path, res.status, await res.text()]).toEqual([method, path, 404, "Not found"]);
        }
    });
});

describe("logging in", () => {
    const logged = spyOn(console, "log").mockImplementation(() => {});
    const warned = spyOn(console, "warn").mockImplementation(() => {});
    afterEach(() => {
        logged.mockClear();
        warned.mockClear();
    });

    test("with the secret opens the Rooms for 12 hours, with a cookie that doesn't hold the secret", async () => {
        const { app, logIn } = await setUp();
        const res = await logIn(SECRET);
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe("/app/admin");
        const cookie = cookieOf(res);
        expect(cookie).toContain("Max-Age=43200");
        expect(cookie).toContain("Path=/app/admin");
        expect(cookie).toContain("HttpOnly");
        expect(cookie).toContain("SameSite=Strict");
        expect(cookie).not.toContain("Secure");
        expect(cookie).not.toContain(SECRET);
        const rooms = await app.request("/app/admin", { headers: { Cookie: cookie.split(";")[0]! } });
        expect(rooms.status).toBe(200);
        expect(await rooms.text()).toContain("Pizza Shop");
    });

    test("sends the cookie over HTTPS only, where browsers reach Dictastorm that way", async () => {
        expect(cookieOf(await (await setUp({ isHttps: true })).logIn(SECRET))).toContain("Secure");
    });

    test("with anything else is refused, and gives no cookie", async () => {
        const { logIn } = await setUp();
        const res = await logIn("not-the-secret-of-this-installation");
        expect(res.status).toBe(401);
        expect(cookieOf(res)).toBe("");
        const html = await res.text();
        expect(html).toContain("That is not the secret.");
        expect(html).not.toContain("not-the-secret-of-this-installation");
    });

    test("is recorded in the server log, also when it fails, without what was typed", async () => {
        const { logIn } = await setUp();
        await logIn(SECRET);
        expect(logged.mock.calls).toEqual([["The Admin logged in"]]);
        await logIn("wrong");
        expect(warned.mock.calls).toEqual([["An Admin login failed: wrong secret"]]);
    });
});

describe("every admin page", () => {
    test("refuses a request without a valid login, and shows the login page instead", async () => {
        const { app } = await setUp();
        const refused = [
            undefined,
            "forged",
            newLogin(SECRET, hoursAgo(12)),
            newLogin("an-earlier-secret-of-this-installation", NOW),
        ];
        for (const { method, path } of guarded(app)) {
            for (const login of refused) {
                const res = await app.request(path, { method, headers: login ? { Cookie: `admin=${login}` } : {} });
                expect([method, path, login, res.status]).toEqual([method, path, login, 401]);
                const html = await res.text();
                expect(html).toContain('action="/app/admin/login"');
                expect(html).not.toContain("Pizza Shop");
            }
        }
    });

    test("holds no Room ID, API Key, secret or Statement, isn't tracked and isn't kept by the browser", async () => {
        const { get } = await setUp();
        for (const path of [
            "/app/admin",
            "/app/admin/rooms/1",
            "/app/admin/failed-and-stuck",
            "/app/admin/login",
            "/app/admin/rooms/2",
        ]) {
            const res = await get(path);
            const html = await res.text();
            for (const secret of [ROOM, "/app/rooms", KEY, "sk-ant", SECRET, "calzone", "plausible"]) {
                expect(html).not.toContain(secret);
            }
            expect(res.headers.get("Cache-Control")).toBe("no-store");
        }
    });
});

describe("the admin pages, logged in", () => {
    test("search the Rooms by name and turn their order round", async () => {
        const { get } = await setUp();
        expect(await (await get("/app/admin?search=pizza&order=newest")).text()).toContain("Pizza Shop");
        const none = await (await get("/app/admin?search=cinema")).text();
        expect(none).not.toContain("Pizza Shop");
        expect(none).toContain('value="cinema"');
    });

    test("show a Room by its number, and answer not found for any other", async () => {
        const { get } = await setUp();
        const room = await get("/app/admin/rooms/1");
        expect(room.status).toBe(200);
        expect(await room.text()).toContain("Pizza Shop");
        for (const path of ["rooms/2", "rooms/0", "rooms/x", `rooms/${ROOM}`, "no-such-page"]) {
            expect((await get(`/app/admin/${path}`)).status).toBe(404);
        }
    });

    test("list a stuck Statement, and once it failed, its Failure, but never its text", async () => {
        const { get, processModel } = await setUp({ dictatedAt: hoursAgo(1) });
        expect(await (await get("/app/admin")).text()).toContain("0 failed, 1 stuck");
        const stuck = await get("/app/admin/failed-and-stuck");
        expect(stuck.status).toBe(200);
        expect(await stuck.text()).toContain("Stuck");
        (await processModel()).unwrap();
        expect(await (await get("/app/admin")).text()).toContain("1 failed, 0 stuck");
        const failed = await (await get("/app/admin/failed-and-stuck")).text();
        expect(failed).toContain("Pizza Shop");
        expect(failed).toContain("own reason");
        for (const secret of [ROOM, "/app/rooms", "calzone"]) expect(failed).not.toContain(secret);
    });

    test("are found with a slash at the end too", async () => {
        const res = await (await setUp()).get("/app/admin/");
        expect(res.status).toBe(302);
        expect(res.headers.get("Location")).toBe("/app/admin");
    });

    test("end with Log out, which takes the cookie away", async () => {
        const { app } = await setUp();
        const res = await app.request("/app/admin/logout", {
            method: "POST",
            headers: { Cookie: `admin=${newLogin(SECRET, NOW)}` },
        });
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe("/app/admin/login");
        expect(cookieOf(res)).toMatch(/^admin=;.*Max-Age=0.*Path=\/app\/admin/);
    });
});

describe("Erase Model", () => {
    const logged = spyOn(console, "log").mockImplementation(() => {});
    afterEach(() => {
        logged.mockClear();
    });
    const ERASE = "/app/admin/rooms/1/models/1/erase";

    test("asks for the Title, then erases the Model, records it, and its link is not found", async () => {
        const { app, get, post, rooms, ref } = await setUp();
        (await rooms.takeOff(ref)).unwrap();
        const asked = await get(ERASE);
        expect(asked.status).toBe(200);
        const html = await asked.text();
        expect(html).toContain("1 Statement");
        for (const secret of [ROOM, "/app/rooms", KEY, "calzone"]) expect(html).not.toContain(secret);

        const res = await post(ERASE, { title: "Untitled" });
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe("/app/admin/rooms/1");
        expect((await app.request(`/app/rooms/${ROOM}/models/1`)).status).toBe(404);
        expect(await (await get("/app/admin/rooms/1")).text()).toContain("No Models");
        expect(logged.mock.calls).toEqual([["The Admin erased Model 1 of Room 1"]]);
        expect((await post(ERASE, { title: "Untitled" })).status).toBe(404);
        expect((await get(ERASE)).status).toBe(404);
    });

    test("asks again when something else was typed", async () => {
        const { post, rooms, models, ref } = await setUp();
        (await rooms.takeOff(ref)).unwrap();
        const res = await post(ERASE, { title: "Order" });
        expect(res.status).toBe(422);
        expect(await res.text()).toContain("That is not the Title.");
        expect((await models.read(ref)).isOk()).toBe(true);
        expect(logged.mock.calls).toEqual([]);
    });

    test("refuses a Model that hangs on its Wall, also by a request made by hand", async () => {
        const { get, post, models, ref } = await setUp();
        for (const res of [await get(ERASE), await post(ERASE, { title: "Untitled" })]) {
            expect(res.status).toBe(409);
            expect(await res.text()).toContain(
                "This Model hangs on its Wall. Only one that is taken off can be erased.",
            );
        }
        expect((await models.read(ref)).isOk()).toBe(true);
        expect(logged.mock.calls).toEqual([]);
    });
});

describe("Remove API Key", () => {
    const logged = spyOn(console, "log").mockImplementation(() => {});
    afterEach(() => {
        logged.mockClear();
    });
    const REMOVE = "/app/admin/rooms/1/api-key/remove";

    test("asks, then removes the key and records it", async () => {
        const { get, post, rooms } = await setUp();
        expect(await (await get(REMOVE)).text()).toContain("Pizza Shop");
        expect((await rooms.read(ROOM)).unwrap().apiKey.hint).not.toBeNull();
        const res = await post(REMOVE);
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe("/app/admin/rooms/1");
        expect((await rooms.read(ROOM)).unwrap().apiKey.hint).toBeNull();
        expect(logged.mock.calls).toEqual([["The Admin removed the API Key of Room 1"]]);
    });

    test("of an unknown Room is not found", async () => {
        const { get, post } = await setUp();
        expect((await get("/app/admin/rooms/9/api-key/remove")).status).toBe(404);
        expect((await post("/app/admin/rooms/9/api-key/remove")).status).toBe(404);
    });
});

describe("Close Room, Reopen and Erase now", () => {
    const logged = spyOn(console, "log").mockImplementation(() => {});
    afterEach(() => {
        logged.mockClear();
    });
    const PAGE = "/app/admin/rooms/1";
    const LINK = `/app/rooms/${ROOM}/walls/1`;

    test("asks, closes the Room at once and records it, then reopens it", async () => {
        const { app, get, post } = await setUp();
        expect(await (await get(`${PAGE}/close`)).text()).toContain("Close “Pizza Shop”?");
        const closed = await post(`${PAGE}/close`);
        expect([closed.status, closed.headers.get("Location")]).toEqual([303, PAGE]);
        expect((await app.request(LINK)).status).toBe(403);
        expect(await (await get("/app/admin")).text()).toContain("will be erased on");
        // A second click changes nothing, and neither the question nor the log repeats it.
        await post(`${PAGE}/close`);
        expect((await get(`${PAGE}/close`)).headers.get("Location")).toBe(PAGE);

        const reopened = await post(`${PAGE}/reopen`);
        expect([reopened.status, reopened.headers.get("Location")]).toEqual([303, PAGE]);
        await post(`${PAGE}/reopen`);
        expect((await app.request(LINK)).status).toBe(200);
        expect(logged.mock.calls).toEqual([["The Admin closed Room 1"], ["The Admin reopened Room 1"]]);
    });

    test("refuses to reopen a Room that was closed for 30 days, also by a request made by hand", async () => {
        const time = { now: NOW };
        const { app, post } = await setUp({ time });
        await post(`${PAGE}/close`);
        logged.mockClear();
        time.now = new Date(NOW.getTime() + 30 * 24 * 3_600_000);
        const res = await post(`${PAGE}/reopen`);
        expect(res.status).toBe(409);
        expect(await res.text()).toContain("closed for 30 days");
        expect((await app.request(LINK)).status).toBe(403);
        expect(logged.mock.calls).toEqual([]);
    });

    test("erases a closed Room once its name is typed, and its link is not found", async () => {
        const { app, get, post } = await setUp();
        await post(`${PAGE}/close`);
        logged.mockClear();
        const asked = await (await get(`${PAGE}/erase`)).text();
        expect(asked).toContain("1 Wall, 1 Model, 1 Statement");
        for (const secret of [ROOM, "/app/rooms", KEY, "calzone"]) expect(asked).not.toContain(secret);
        const wrong = await post(`${PAGE}/erase`, { name: "Cinema" });
        expect(wrong.status).toBe(422);
        expect(await wrong.text()).toContain("That is not the Room’s name.");
        expect((await app.request(LINK)).status).toBe(403);

        const erased = await post(`${PAGE}/erase`, { name: "pizza  shop" });
        expect([erased.status, erased.headers.get("Location")]).toEqual([303, "/app/admin"]);
        expect((await app.request(LINK)).status).toBe(404);
        expect(logged.mock.calls).toEqual([["The Admin erased Room 1"]]);
    });

    test("refuses to erase an open Room, also by a request made by hand", async () => {
        const { app, get, post } = await setUp();
        for (const res of [await get(`${PAGE}/erase`), await post(`${PAGE}/erase`, { name: "Pizza Shop" })]) {
            expect(res.status).toBe(409);
            expect(await res.text()).toContain("This Room is open. Only a closed one can be erased.");
        }
        expect((await app.request(LINK)).status).toBe(200);
        expect(logged.mock.calls).toEqual([]);
    });

    test("refuses to remove the API Key of a closed Room, which has none", async () => {
        const { get, post } = await setUp();
        await post(`${PAGE}/close`);
        logged.mockClear();
        for (const res of [await get(`${PAGE}/api-key/remove`), await post(`${PAGE}/api-key/remove`)]) {
            expect(res.status).toBe(409);
            expect(await res.text()).toContain("This Room is closed, so it has no API Key.");
        }
        expect(logged.mock.calls).toEqual([]);
    });

    test("of an unknown Room is not found", async () => {
        const { get, post } = await setUp();
        for (const what of ["close", "erase"]) expect((await get(`/app/admin/rooms/9/${what}`)).status).toBe(404);
        for (const what of ["close", "reopen", "erase"]) {
            expect((await post(`/app/admin/rooms/9/${what}`, { name: "Pizza Shop" })).status).toBe(404);
        }
    });
});
