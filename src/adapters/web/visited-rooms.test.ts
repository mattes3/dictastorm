// The list "Rooms you visited" on the start page, and what puts a Room on it (#150).

import { describe, expect, test } from "bun:test";
import { adminService } from "../../application/admin-service";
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
import { webApp } from "./app";
import { type TestBrowser, testBrowser } from "./test-browser";

const SHOP = "shopshopshopshopshop01";
const BANK = "bankbankbankbankbank02";
const SHOP_URL = `/app/rooms/${SHOP}`;
const BANK_URL = `/app/rooms/${BANK}`;
const TAKE_OFF_URL = "/app/visited-rooms/take-off";
const ANN = "ann@example.org";

/** A server with the Rooms "Pizza Shop" and "Bank", each with a Model 1. */
async function setUp({ login = true } = {}) {
    const { transactions } = fakeDatabase();
    const mailer = fakeMailer();
    const changeProposer = fakeChangeProposer([]).proposer;
    const ids = [SHOP, BANK, "newnewnewnewnewnewnew3"];
    const rooms = roomService({ transactions, newRoomId: () => ids.shift() ?? "", changeProposer });
    const models = modelService({
        transactions,
        changeProposer,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => "s1",
    });
    for (const name of ["Pizza Shop", "Bank"]) {
        (await rooms.newModel((await rooms.create(name)).unwrap())).unwrap();
    }
    /** The Room of each visit that the server recorded. */
    const visits: string[] = [];
    const app = webApp({
        models,
        rooms: {
            ...rooms,
            visit(room, login) {
                visits.push(room);
                return rooms.visit(room, login);
            },
        },
        blueprints: blueprintService({ transactions }),
        scripts: scriptService({ transactions }),
        pdfs: pdfService({ transactions, pdfWriter: fakePdfWriter() }),
        login: login
            ? {
                  service: loginService({ logins: fakeLogins().logins, mailer: mailer.mailer }),
              }
            : undefined,
        publicUrl: "http://localhost",
    });
    const browser = () => testBrowser(app, mailer.lastCode);
    const loggedIn = async (email = ANN) => {
        const device = browser();
        await device.logIn(email);
        return device;
    };
    return { app, rooms, admin: adminService({ transactions }), visits, browser, loggedIn };
}

const listOf = (html: string) => html.match(/<section class="visited">.*?<\/section>/s)?.[0];

/** The Rooms on the start page's list, as the Modeler reads them, or undefined without a list. */
async function listed(browser: TestBrowser): Promise<string[] | undefined> {
    const list = listOf(await (await browser.get("/app")).text());
    if (list === undefined) return undefined;
    return [...list.matchAll(/<li>(.*?)<form/gs)].map((m) => m[1]!.replaceAll(/<[^>]*>/g, "").trim());
}

/** What the form that takes this Room off the Modeler's list posts. */
async function entryOf(browser: TestBrowser, name: string): Promise<string> {
    const items = listOf(await (await browser.get("/app")).text())?.split("<li>") ?? [];
    const form = items.find((item) => item.includes(name));
    return form?.match(/<input type="hidden" name="entry" value="([^"]*)"\/>/)?.[1] ?? "";
}

const takeOff = async (browser: TestBrowser, name: string) =>
    browser.post(TAKE_OFF_URL, { entry: await entryOf(browser, name) });

/** Follows redirects, as a browser does. */
async function open(browser: TestBrowser, url: string): Promise<Response> {
    const res = await browser.get(url);
    const next = res.headers.get("Location");
    return next ? open(browser, next) : res;
}

describe("entering a Room while logged in", () => {
    test.each([SHOP_URL, `${SHOP_URL}/walls/1`, `${SHOP_URL}/models/1`, `${SHOP_URL}/models/1?view=time`])(
        "puts it on the list: %s",
        async (url) => {
            const { loggedIn } = await setUp();
            const ann = await loggedIn();
            expect(await listed(ann)).toEqual([]);
            expect((await open(ann, url)).status).toBe(200);
            expect(await listed(ann)).toEqual(["Pizza Shop"]);
        },
    );

    test("by starting it, or by logging in on the way there, puts it on the list too", async () => {
        const { loggedIn, browser } = await setUp();
        const ann = await loggedIn();
        const started = await ann.post("/app/rooms", { name: "Museum" });
        await open(ann, started.headers.get("Location") ?? "");
        expect(await listed(ann)).toEqual(["Museum"]);
        const ben = browser();
        ben.cookies.set("modeler", "Ben");
        const back = await ben.logIn("ben@example.org", `${SHOP_URL}/models/1`);
        await open(ben, back.headers.get("Location") ?? "");
        expect(await listed(ben)).toEqual(["Pizza Shop"]);
    });

    test("is every full page of a Room, and nothing else that it answers", async () => {
        const { app, loggedIn, visits } = await setUp();
        const ann = await loggedIn();
        const paths = app.routes
            .filter((r) => r.method === "GET" && r.path.startsWith("/app/rooms/"))
            .map((r) =>
                r.path
                    .replace(":room", SHOP)
                    .replace(/:(wall|model)/, "1")
                    .replace(":file", "time.svg"),
            );
        expect(paths.length).toBeGreaterThanOrEqual(12);
        const pages: string[] = [];
        for (const path of paths) {
            visits.length = 0;
            const isPage = (await (await ann.get(path)).text()).startsWith("<!DOCTYPE html>");
            if (isPage) pages.push(path);
            expect([path, visits]).toEqual([path, isPage ? [SHOP] : []]);
            visits.length = 0;
            await ann.get(path, { htmx: true });
            expect([path, visits]).toEqual([path, []]);
        }
        expect(pages.sort()).toEqual([`${SHOP_URL}/bounded-contexts`, `${SHOP_URL}/models/1`, `${SHOP_URL}/walls/1`]);
        // The Wall comes as a full page also when it says why a new Wall's name was refused.
        await ann.post(`${SHOP_URL}/walls`, { name: "", from: "1" });
        expect(visits).toEqual([SHOP]);
    });

    test("is not over and over again while an open page polls", async () => {
        const { loggedIn, visits } = await setUp();
        const ann = await loggedIn();
        for (const page of [`${SHOP_URL}/walls/1`, `${SHOP_URL}/models/1`]) await ann.get(page);
        expect(visits).toHaveLength(2);
        for (const poll of [`${SHOP_URL}/walls/1/models`, `${SHOP_URL}/models/1/statements`]) {
            expect((await ann.get(poll, { htmx: true })).status).toBe(200);
        }
        expect(visits).toHaveLength(2);
    });
});

describe("the list", () => {
    test("is the same on every device, with the Room visited last first, and nobody else's", async () => {
        const { loggedIn } = await setUp();
        const [phone, laptop, ben] = [await loggedIn(), await loggedIn(), await loggedIn("ben@example.org")];
        await open(phone, SHOP_URL);
        await open(laptop, BANK_URL);
        for (const device of [phone, laptop]) expect(await listed(device)).toEqual(["Bank", "Pizza Shop"]);
        await open(phone, SHOP_URL);
        for (const device of [phone, laptop]) expect(await listed(device)).toEqual(["Pizza Shop", "Bank"]);
        expect(await listed(ben)).toEqual([]);
    });

    test("leads into the Room, and is still there when a name for a new Room is refused", async () => {
        const { loggedIn } = await setUp();
        const ann = await loggedIn();
        await open(ann, SHOP_URL);
        for (const res of [await ann.get("/app"), await ann.post("/app/rooms", { name: "" })]) {
            expect(listOf(await res.text())).toContain(`<a href="${SHOP_URL}">Pizza Shop</a>`);
        }
    });

    test("doesn't exist without a login, and nothing is recorded", async () => {
        const { browser, visits } = await setUp();
        const off = await setUp({ login: false });
        for (const device of [browser(), off.browser()]) {
            for (const url of [SHOP_URL, `${SHOP_URL}/models/1`]) expect((await open(device, url)).status).toBe(200);
            expect(await listed(device)).toBeUndefined();
        }
        expect([...visits, ...off.visits]).toEqual([]);
        const ann = browser();
        await ann.logIn(ANN);
        expect(await listed(ann)).toEqual([]);
        await open(ann, SHOP_URL);
        await ann.post("/app/login/logout", {});
        expect(await listed(ann)).toBeUndefined();
    });

    test("shows the name of the last visit until the Modeler enters the Room again", async () => {
        const { rooms, loggedIn } = await setUp();
        const ann = await loggedIn();
        await open(ann, SHOP_URL);
        (await rooms.rename(SHOP, "Secret Plans")).unwrap();
        expect(await listed(ann)).toEqual(["Pizza Shop"]);
        await open(ann, SHOP_URL);
        expect(await listed(ann)).toEqual(["Secret Plans"]);
    });

    test("marks a closed Room and loses an erased one", async () => {
        const { admin, loggedIn } = await setUp();
        const ann = await loggedIn();
        for (const url of [BANK_URL, SHOP_URL]) await open(ann, url);
        (await admin.closeRoom(1, new Date())).unwrap();
        expect(await listed(ann)).toEqual(["Pizza Shop (closed)", "Bank"]);
        (await admin.eraseRoom(1, "Pizza Shop")).unwrap();
        expect(await listed(ann)).toEqual(["Bank"]);
    });
});

describe("a Modeler who is refused", () => {
    test("has nothing recorded, and a visit before gives no access", async () => {
        const { admin, loggedIn } = await setUp();
        const [ann, ben] = [await loggedIn(), await loggedIn("ben@example.org")];
        for (const url of [SHOP_URL, BANK_URL]) await open(ann, url);
        (await admin.closeRoom(1, new Date())).unwrap();
        for (const url of [SHOP_URL, `${SHOP_URL}/walls/1`, `${SHOP_URL}/models/1`]) {
            for (const device of [ann, ben]) expect((await open(device, url)).status).toBe(403);
        }
        for (const url of [`${BANK_URL}/walls/9`, `${BANK_URL}/models/9`]) {
            expect((await open(ben, url)).status).toBe(404);
        }
        expect(await listed(ann)).toEqual(["Bank", "Pizza Shop (closed)"]);
        expect(await listed(ben)).toEqual([]);
    });
});

describe("taking a Room off the list", () => {
    test("changes only this Modeler's list, and the Room comes back when they enter it again", async () => {
        const { loggedIn } = await setUp();
        const [ann, ben] = [await loggedIn(), await loggedIn("ben@example.org")];
        for (const device of [ann, ben]) for (const url of [SHOP_URL, BANK_URL]) await open(device, url);
        const page = await (await ann.get("/app")).text();
        expect(page).toContain(`action="${TAKE_OFF_URL}"`);
        const res = await takeOff(ann, "Pizza Shop");
        expect([res.status, res.headers.get("Location")]).toEqual([303, "/app"]);
        expect(await listed(ann)).toEqual(["Bank"]);
        expect(await listed(ben)).toEqual(["Bank", "Pizza Shop"]);
        await open(ann, SHOP_URL);
        expect(await listed(ann)).toEqual(["Pizza Shop", "Bank"]);
    });

    test("works for a closed Room too", async () => {
        const { admin, loggedIn } = await setUp();
        const ann = await loggedIn();
        await open(ann, SHOP_URL);
        (await admin.closeRoom(1, new Date())).unwrap();
        await takeOff(ann, "Pizza Shop");
        expect(await listed(ann)).toEqual([]);
    });

    test("does nothing without a login, and doesn't exist where login is switched off", async () => {
        const { browser, loggedIn } = await setUp();
        const ann = await loggedIn();
        await open(ann, SHOP_URL);
        const entry = await entryOf(ann, "Pizza Shop");
        for (const other of [browser(), await loggedIn("ben@example.org")])
            expect((await other.post(TAKE_OFF_URL, { entry })).headers.get("Location")).toBe("/app");
        for (const wrong of ["\0", "", SHOP, `${entry}0`])
            expect((await ann.post(TAKE_OFF_URL, { entry: wrong })).status).toBe(303);
        expect(await listed(ann)).toEqual(["Pizza Shop"]);
        const off = await setUp({ login: false });
        expect((await off.browser().post(TAKE_OFF_URL, { entry })).status).toBe(404);
    });
});
