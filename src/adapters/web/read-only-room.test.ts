// A Room read through its read-only link, through the routes (#159), and how it is listed on the start page (#160).

import { describe, expect, spyOn, test } from "bun:test";
import { None, Ok } from "ts-results-es";
import { extractText, getDocumentProxy, getMeta } from "unpdf";
import { adminService } from "../../application/admin-service";
import { blueprintService } from "../../application/blueprint-service";
import { fakeChangeProposer, fakeDatabase, fakeLogins, fakeMailer } from "../../application/fakes";
import { loginService } from "../../application/login-service";
import { modelService } from "../../application/model-service";
import { pdfService } from "../../application/pdf-service";
import { roomService } from "../../application/room-service";
import { scriptService } from "../../application/script-service";
import { newLogin } from "../../domain/admin-login";
import type { Change } from "../../domain/model";
import { pdfWriter } from "../pdf/pdf";
import { webApp } from "./app";
import { OPEN_ELEMENT } from "./field-panel";
import { type TestBrowser, testBrowser } from "./test-browser";

const SHOP = "shopshopshopshopshop01";
const SHOP_URL = `/app/rooms/${SHOP}`;
const DIALOG = `${SHOP_URL}/dialog`;
const KEY = `sk-ant-api03-R2D${"x".repeat(84)}igAA`;
const ADMIN_SECRET = "correct-horse-battery-staple-0001";
const PLAUSIBLE = "https://plausible.example/js/x.js";
const NOW = new Date(Date.UTC(2026, 11, 8, 10));
const inviteSecret = (n: number) => `invitesecretinvite${String(n).padStart(4, "0")}`;
const readSecret = (n: number) => `readsecretreadsecr${String(n).padStart(4, "0")}`;
const [ANN, BEN] = ["ann@example.org", "ben@example.org"];
const CHANGES: Change[] = [
    { op: "set_title", title: "Order a Calzone" },
    { op: "add_element", id: "order", kind: "command", label: "Order Calzone" },
    { op: "add_element", id: "shop", kind: "component", label: "Shop" },
    { op: "add_element", id: "ordered", kind: "domain_event", label: "Calzone Ordered" },
    { op: "add_link", from: "order", to: "shop", command: null },
    { op: "add_link", from: "shop", to: "ordered", command: "order" },
];

/**
 * A server with the open Room "Pizza Shop" with two Walls and two Bounded Contexts. Its Model 1 has a done Statement,
 * one that failed without an API Key, and one that waits. Model 2 is empty and Model 3 is taken off.
 */
async function setUp() {
    const { logins, modelers } = fakeLogins();
    const db = fakeDatabase(undefined, modelers);
    const { transactions } = db;
    const mailer = fakeMailer();
    const changeProposer = fakeChangeProposer([
        Ok({ summary: "Added the order", language: "en", changes: CHANGES }),
    ]).proposer;
    let [invites, reads, statements] = [0, 0, 0];
    const rooms = roomService({
        transactions,
        changeProposer,
        newRoomId: () => SHOP,
        newInviteSecret: () => inviteSecret(++invites),
        newReadOnlySecret: () => readSecret(++reads),
        now: () => NOW,
    });
    const models = modelService({
        transactions,
        changeProposer,
        // A drawing that the PDF can show.
        diagramRenderer: {
            render: () =>
                Ok('<svg viewBox="0 0 90 20"><text x="1" y="9" font-size="9">Calzone</text></svg>').toAsyncResult(),
        },
        newStatementId: () => `s${++statements}`,
    });
    const wall = (await rooms.create("Pizza Shop")).unwrap();
    (await rooms.addWall(SHOP, "Day 2")).unwrap();
    (await rooms.addBoundedContext(SHOP, "Warehouse")).unwrap();
    const ref = (await rooms.newModel(wall)).unwrap();
    (await rooms.setApiKey(SHOP, None, KEY)).unwrap();
    (await models.dictate(ref, "the customer orders a calzone", "Ann")).unwrap();
    (await models.processModel(ref)).unwrap();
    (await rooms.removeApiKey(SHOP)).unwrap();
    for (const text of ["it is baked", "it is eaten"]) (await models.dictate(ref, text, "Ben")).unwrap();
    (await models.processModel(ref)).unwrap();
    (await models.drawModel(ref, { lastAttempt: true })).unwrap();
    (await rooms.newModel(wall)).unwrap();
    (await rooms.takeOff((await rooms.newModel(wall)).unwrap())).unwrap();
    const admin = adminService({ transactions });
    const deps = {
        models,
        rooms,
        blueprints: blueprintService({ transactions }),
        scripts: scriptService({ transactions }),
        pdfs: pdfService({ transactions, pdfWriter: pdfWriter() }),
        admin: { service: admin, secret: ADMIN_SECRET, isHttps: false },
        plausibleScriptUrl: PLAUSIBLE,
        publicUrl: "http://localhost",
        now: () => NOW,
    };
    const app = webApp({ ...deps, login: { service: loginService({ logins, mailer: mailer.mailer }) } });
    const appWithoutLogin = webApp(deps);
    const browser = (on = app) => testBrowser(on, mailer.lastCode);
    const loggedIn = async (email: string) => {
        const device = browser();
        device.cookies.set("modeler", email.slice(0, 1).toUpperCase() + email.slice(1, 3));
        await device.logIn(email);
        return device;
    };
    return { app, appWithoutLogin, deps, admin, db, ref, rooms, models, browser, loggedIn };
}

const press = async (device: TestBrowser, what: string) => {
    const res = await device.post(`${SHOP_URL}/${what}`, {}, { htmx: true });
    expect([what, res.status]).toEqual([what, 200]);
    return res.text();
};
const readLinkIn = (html: string) => html.match(/data-copy-link="(\/app\/read\/[^"]*)"/)?.[1];

/** The Room as `setUp` makes it, with a read-only link that Ann created; she restricted the Room before if `restricted`. */
async function readable({ restricted = false } = {}) {
    const set = await setUp();
    const ann = await set.loggedIn(ANN);
    if (restricted) await press(ann, "restrict");
    const link = readLinkIn(await press(ann, "read-only-link"))!;
    return { ...set, ann, link };
}

type App = Awaited<ReturnType<typeof setUp>>["app"];

const INSIDE = "?view=time&inside=shop&kind=component";

/** Every URL below the read-only link, so that a new one is tested too, each with the queries that bring out more. */
const below = (app: App, link: string) =>
    app.routes
        .filter((r) => r.path.startsWith("/app/read/") && r.method !== "ALL")
        .flatMap((r) => {
            const path = r.path
                .replace("/app/read/:secret", link)
                .replace(":file", "time.svg")
                .replace(":gap", "gap-none")
                .replaceAll(/:\w+/g, "1");
            const queries = [
                "",
                INSIDE,
                "?view=responsibility",
                "?context=1&context=2&archetype=CLI",
                "?model=1&inline",
            ];
            return path.includes("/models/1") ? queries.map((q) => path + q) : [path];
        });

/** No response below the link has the Room's ID, an invite link or anything of the Room dialog, also in its headers. */
async function givesNothingAway(url: string, res: Response) {
    const all = `${await res.clone().text()} ${JSON.stringify([...res.headers])}`;
    for (const secret of [
        SHOP,
        "invitesecret",
        "/app/invite",
        "room-dialog",
        "data-open-room",
        'class="room-button"',
        "room.js",
        "/bounded-contexts",
    ])
        expect([url, secret, all.includes(secret)]).toEqual([url, secret, false]);
    for (const change of ["hx-post", 'method="post"', "<input id=", 'id="dictation"', "data-new-model"]) {
        const isPalette = all.includes('<input id="palette-filter"') && change === "<input id=";
        if (!isPalette) expect([url, change, all.includes(change)]).toEqual([url, change, false]);
    }
}

describe("every URL below a read-only link", () => {
    test("only reads: each route answers GET, and no other method or URL gets anywhere", async () => {
        const { app, appWithoutLogin, link, db, ref, ann, rooms } = await readable();
        const routes = app.routes.filter((r) => r.path.startsWith("/app/read/"));
        expect(routes.filter((r) => !["GET", "ALL"].includes(r.method))).toEqual([]);
        expect(routes.filter((r) => r.method === "ALL" && !r.path.endsWith("*"))).toEqual([]);
        const stateOf = async () => [
            db.room(SHOP),
            db.model(ref),
            (await rooms.walls(SHOP)).unwrap(),
            (await rooms.boundedContexts(SHOP)).unwrap(),
            await (await ann.get(DIALOG)).text(),
        ];
        const before = await stateOf();
        // Whatever exists below the Room's own URL, tried below the link with its method.
        const inRoom = app.routes.filter((r) => r.path.startsWith("/app/rooms/:room") && r.method !== "ALL");
        const reading = new Set(routes.map((r) => `${r.method} ${r.path.replace("/app/read/:secret", "")}`));
        const form = { text: "x", title: "x", name: "Cinema", order: "newestFirst", apiKey: KEY, boundedContext: "2" };
        for (const r of inRoom) {
            const rest = r.path.replace("/app/rooms/:room", "");
            if (reading.has(`${r.method} ${rest}`)) continue;
            const url = link + rest.replace(":id", "s2").replaceAll(/:\w+/g, "1");
            for (const on of [app, appWithoutLogin]) {
                const device = testBrowser(on, () => "");
                const res = r.method === "GET" ? await device.get(url) : await device.post(url, form, { htmx: true });
                expect([r.method, url, res.status]).toEqual([r.method, url, 404]);
                await givesNothingAway(url, res);
            }
        }
        for (const url of below(app, link)) await ann.get(url);
        expect(await stateOf()).toEqual(before);
    });

    test("can't set a Model's Title, which a reader sees as plain text", async () => {
        const { link, browser, db, ref } = await readable();
        const reader = browser();
        const url = `${link}/models/1`;
        expect((await reader.post(`${url}/title`, { title: "Mine" }, { htmx: true })).status).toBe(404);
        expect(db.model(ref)?.state.model.title).toBe("Order a Calzone");
        for (const page of [url, `${url}/statements`]) {
            expect(await (await reader.get(page)).text()).toMatch(/<h1 id="model-title"[^>]*>Order a Calzone<\/h1>/);
        }
    });

    test("gives away neither the Room's ID nor an invite link nor the Room dialog", async () => {
        const { app, link, browser, ann } = await readable();
        const urls = below(app, link);
        expect(urls.length).toBeGreaterThan(40);
        for (const device of [browser(), ann]) {
            for (const url of [
                ...urls,
                `${link}/`,
                `${link}/walls/2`,
                `${link}/models/3`,
                `${link}/models/9`,
                `${link}/x`,
            ]) {
                for (const htmx of [false, true]) {
                    const res = await device.get(url, { htmx });
                    await givesNothingAway(url, res);
                    expect([url, res.headers.get("Referrer-Policy")]).toEqual([url, "no-referrer"]);
                    expect(res.headers.getSetCookie()).toEqual([]);
                    expect(res.status).toBeLessThan(500);
                }
            }
        }
    });

    test("gives nothing away either in the field panel of an Element and below one of its Gaps", async () => {
        const { link, browser } = await readable();
        const reader = browser();
        const panelUrl = `${link}/models/1/field-panel${INSIDE}`;
        const panel = await reader.get(panelUrl, { headers: { [OPEN_ELEMENT]: "order" } });
        await givesNothingAway(panelUrl, panel);
        const html = await panel.text();
        expect(html).toContain("Order Calzone");
        const gap = html.match(/"(gap-[^"]+)"/)?.[1];
        const gapUrl = `${link}/models/1/gaps/${gap}`;
        const explained = await reader.get(gapUrl);
        await givesNothingAway(gapUrl, explained);
        expect(await explained.text()).toContain(`data-gap="${gap}"`);
    });

    test("works without a login, also for a restricted Room and where login is switched off", async () => {
        const { app, appWithoutLogin, link, browser } = await readable({ restricted: true });
        for (const device of [browser(), browser(appWithoutLogin)]) {
            expect((await device.get(`${SHOP_URL}/walls/1`)).status).toBe(403);
            const start = await device.get(link);
            expect([start.status, start.headers.get("Location")]).toEqual([302, `${link}/walls/1`]);
            for (const url of below(app, link)) expect([url, (await device.get(url)).status]).not.toEqual([url, 403]);
        }
    });

    test("is refused once the link is replaced or removed, and an open page then loads again", async () => {
        const { app, link, browser, ann } = await readable();
        const reader = browser();
        const [wall, model] = [`${link}/walls/1/models`, `${link}/models/1/statements`];
        for (const poll of [wall, model]) expect((await reader.get(poll, { htmx: true })).status).toBe(200);
        const newLink = readLinkIn(await press(ann, "read-only-link/replace"))!;
        expect(newLink).not.toBe(link);
        const isRefused = async (old: string) => {
            for (const url of below(app, old)) {
                const res = await reader.get(url, { htmx: true });
                expect([url, res.status, res.headers.get("HX-Refresh")]).toEqual([url, 404, "true"]);
                const html = await res.text();
                expect(html).toContain("This read-only link doesn&#39;t work");
                expect(html).not.toContain("Pizza Shop");
            }
        };
        await isRefused(link);
        expect((await reader.get(`${newLink}/walls/1`)).status).toBe(200);
        await press(ann, "read-only-link/remove");
        await isRefused(newLink);
    });

    test("has a drawing fetched again each time, so that a replaced link gives none any more", async () => {
        const { link, browser, ann } = await readable();
        const reader = browser();
        const src = (await (await reader.get(`${link}/walls/1`)).text()).match(/<img src="([^"]*)"/)?.[1] ?? "";
        expect(src).toStartWith(`${link}/models/1/views/`);
        const first = await reader.get(src);
        expect([first.status, first.headers.get("Cache-Control")]).toEqual([200, "private, no-cache"]);
        const again = () => reader.get(src, { headers: { "If-None-Match": first.headers.get("ETag") ?? "" } });
        expect((await again()).status).toBe(304);
        await press(ann, "read-only-link/replace");
        expect((await again()).status).toBe(404);
    });
});

describe("what a reader sees", () => {
    test("is every Wall as a tab with its Models, those taken off too, and nothing to change them with", async () => {
        const { link, browser } = await readable();
        for (const url of [`${link}/walls/1`, `${link}/walls/1/models`]) {
            const html = await (await browser().get(url)).text();
            expect(html).toContain('<h1 id="room-heading"');
            for (const shown of ["Pizza Shop", "Day 2", "Order a Calzone", "Default context", "Taken off (1)"])
                expect([url, html.includes(shown)]).toEqual([url, true]);
            expect(html).toContain(`href="${link}/walls/2"`);
            expect(html).toContain(`href="${link}/models/1"`);
            expect(html).toContain(`hx-get="${link}/walls/1/models"`);
            const body = html.replace(/<style>[\s\S]*<\/style>/, "");
            for (const gone of ["<button", "<select", "<form", "No API Key", "Hang back"])
                expect(body).not.toContain(gone);
        }
    });

    test("is the Model with its Statements, their Modelers and its Bounded Context as plain text", async () => {
        const { link, browser } = await readable();
        const reader = browser();
        for (const url of [`${link}/models/1`, `${link}/models/1/statements`]) {
            const html = await (await reader.get(url)).text();
            for (const shown of ["the customer orders a calzone", "Ann", "Ben", "Added the order", "Pizza Shop"])
                expect([url, html.includes(shown)]).toEqual([url, true]);
            expect(html).toMatch(/<p id="bounded-context"[^>]*>Bounded Context: Default context<\/p>/);
            expect(html).toContain(`href="${link}/walls/1"`);
            expect(html).toContain(`hx-get="${link}/models/1/statements"`);
            expect(html).toContain("This Room has no API Key.");
            expect(html).not.toContain("Paste one");
            const body = html.replace(/<style>[\s\S]*<\/style>/, "");
            for (const gone of ["<select", ">Undo", "Retry", "Remove", ">New", "you are", "Put it back"])
                expect([url, gone, body.includes(gone)]).toEqual([url, gone, false]);
        }
    });

    test("changes as others dictate, and nobody asks a reader to dictate", async () => {
        const { link, browser, models, ref } = await readable();
        const reader = browser();
        const empty = await (await reader.get(`${link}/models/2`)).text();
        expect(empty).toContain("The Model is empty.");
        expect(empty).toContain("No Statement yet.");
        expect(empty).not.toContain("Dictate");
        expect(await (await reader.get(`${link}/walls/1`)).text()).not.toContain("Dictate");
        (await models.dictate(ref, "it is delivered", "Flo")).unwrap();
        expect(await (await reader.get(`${link}/models/1/statements`, { htmx: true })).text()).toContain(
            "it is delivered",
        );
    });

    test("can be exported as PlantUML, Blueprint and Script, from links that stay below the read-only link", async () => {
        const { link, browser } = await readable();
        const reader = browser();
        const model = `${link}/models/1`;
        const page = await (await reader.get(model)).text();
        const fileIn = (html: string) =>
            html.match(/href="([^"]*)" download="[^"]*" data-export-file/)?.[1]?.replaceAll("&amp;", "&") ?? "";
        const links = [
            page,
            await (await reader.get(`${model}/export`)).text(),
            await (await reader.get(`${model}/script-dialog`)).text(),
        ].map(fileIn);
        const contents = ["@startuml", '"Order Calzone"', "the customer orders a calzone"];
        for (const [i, url] of links.entries()) {
            expect(url).toStartWith(`${model}/`);
            const file = await reader.get(url);
            expect([url, file.status]).toEqual([url, 200]);
            expect(file.headers.get("Content-Disposition")).toContain("attachment");
            expect(await file.text()).toContain(contents[i]!);
        }
    });

    test("can be exported as a PDF, with no secret of the Room and no failure in its text or metadata", async () => {
        const { link, browser, db } = await readable();
        const reader = browser();
        const model = `${link}/models/1`;
        expect(await (await reader.get(model)).text()).toContain(`href="${model}/pdf"`);
        const file = await reader.get(`${model}/pdf`);
        expect(file.status).toBe(200);
        const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()));
        const { text } = await extractText(pdf, { mergePages: true });
        expect(text).toContain("Calzone");
        expect(text).toContain("the customer orders a calzone");
        const all = text.replace(/\s+/g, " ") + JSON.stringify(await getMeta(pdf));
        const failed = db.model({ room: SHOP, model: 1 })!.state.statements.find((s) => s.status === "failed")!;
        expect(failed.error).toBeTruthy();
        for (const secret of [SHOP, inviteSecret(1), readSecret(1), failed.error!, failed.text, "it is eaten"]) {
            expect(all).not.toContain(secret);
        }
    });

    test("still loads Plausible's script", async () => {
        const { link, browser } = await readable();
        for (const url of [`${link}/walls/1`, `${link}/models/1`])
            expect(await (await browser().get(url)).text()).toContain(PLAUSIBLE);
    });
});

describe("the three secrets of a Room", () => {
    test("each work only where they belong", async () => {
        const { browser, ann } = await readable();
        const [invite, read] = [inviteSecret(1), readSecret(1)];
        for (const other of [SHOP, invite, "x", "%00"])
            expect((await browser().get(`/app/read/${other}/walls/1`)).status).toBe(404);
        for (const device of [browser(), ann]) {
            for (const other of [SHOP, read]) expect((await device.get(`/app/invite/${other}`)).status).toBe(404);
            for (const other of [invite, read])
                expect((await device.get(`/app/rooms/${other}/walls/1`)).status).toBe(404);
        }
    });
});

describe("opening a read-only link", () => {
    test("invites nobody, also not a logged-in Modeler, and the Room dialog doesn't say they would lose access", async () => {
        const { app, link, loggedIn, rooms, ann } = await readable();
        const ben = await loggedIn(BEN);
        for (const url of [link, ...below(app, link)]) await ben.get(url);
        expect(await listed(ben)).toEqual(["Pizza Shop read-only"]);
        expect(await (await ann.get(DIALOG)).text()).not.toContain("Ben");
        const access = (await rooms.access(SHOP, None)).unwrap();
        expect([access.invited, access.wouldLoseAccess]).toEqual([[], []]);
    });

    test("of a closed Room says so, and works again once it is reopened", async () => {
        const { app, link, browser, admin } = await readable();
        (await admin.closeRoom(1, NOW)).unwrap();
        for (const url of [link, ...below(app, link)]) {
            const res = await browser().get(url, { htmx: true });
            expect([url, res.status, res.headers.get("HX-Refresh")]).toEqual([url, 403, "true"]);
            expect(await res.clone().text()).toContain("This Room is closed");
            expect(await res.clone().text()).not.toContain("Pizza Shop");
            await givesNothingAway(url, res);
        }
        (await admin.reopenRoom(1, NOW)).unwrap();
        expect((await browser().get(`${link}/walls/1`)).status).toBe(200);
    });
});

const startPage = async (device: TestBrowser) => (await device.get("/app")).text();

/** The Rooms on the start page's list, as the Modeler reads them. */
const listed = async (device: TestBrowser) =>
    [...(await startPage(device)).matchAll(/<li>(.*?)<form/gs)].map((m) => m[1]!.replaceAll(/<[^>]*>/g, "").trim());

/** Where the only Room on the list leads, or undefined if it can't be clicked. */
const leadsTo = async (device: TestBrowser) =>
    (await startPage(device)).match(/<li>(?:(?!<\/li>).)*?<a href="([^"]*)"/s)?.[1];

const READ_ONLY = "Pizza Shop read-only";
const GONE = "Pizza Shop Read-only: the link that you used was replaced or removed";
const NEEDS_INVITE = "Pizza Shop Restricted: you need an invite link";

describe("the Rooms a Modeler visited", () => {
    test("have one that they read, on every device, and it leads back to the link without the Room's ID", async () => {
        const { link, loggedIn } = await readable();
        const [phone, laptop] = [await loggedIn(BEN), await loggedIn(BEN)];
        for (const url of [
            link,
            `${link}/walls/1`,
            `${link}/walls/2`,
            `${link}/models/1`,
            `${link}/models/1${INSIDE}`,
        ]) {
            let res = await phone.get(url);
            if (res.status === 302) res = await phone.get(res.headers.get("Location")!);
            expect([url, res.status]).toEqual([url, 200]);
            for (const device of [phone, laptop]) {
                expect([url, await listed(device)]).toEqual([url, [READ_ONLY]]);
                expect(await leadsTo(device)).toBe(link);
                expect(await startPage(device)).not.toContain(SHOP);
                const refused = await device.post("/app/rooms", { name: "" });
                expect(await refused.text()).not.toContain(SHOP);
            }
            const entry = (await startPage(phone)).match(/name="entry" value="([^"]*)"/)?.[1] ?? "";
            expect((await phone.post("/app/visited-rooms/take-off", { entry })).status).toBe(303);
            expect(await listed(laptop)).toEqual([]);
        }
    });

    test("have none that was read without a login, where login is switched off, or by a poll", async () => {
        const { app, appWithoutLogin, link, browser, loggedIn } = await readable();
        for (const device of [browser(), browser(appWithoutLogin)]) {
            for (const url of below(app, link)) await device.get(url);
            expect(await startPage(device)).not.toContain("Pizza Shop");
        }
        const ben = await loggedIn(BEN);
        for (const url of below(app, link)) await ben.get(url, { htmx: true });
        for (const url of [`${link}/walls/1/models`, `${link}/models/1/statements`, `${link}/models/9`])
            await ben.get(url);
        expect(await listed(ben)).toEqual([]);
    });

    test("lead into the Room itself once they entered it, before or after they read it", async () => {
        const { link, loggedIn } = await readable();
        const ben = await loggedIn(BEN);
        for (const url of [`${link}/walls/1`, `${SHOP_URL}/walls/1`, `${link}/models/1`]) {
            await ben.get(url);
            const isEntered = url !== `${link}/walls/1`;
            expect([url, await leadsTo(ben)]).toEqual([url, isEntered ? SHOP_URL : link]);
            expect([url, await listed(ben)]).toEqual([url, [isEntered ? "Pizza Shop" : READ_ONLY]]);
        }
    });

    test.each(["replace", "remove"])(
        "can't be clicked once the link is gone (%s), and give away neither the new link nor a new name",
        async (how) => {
            const { ann, link, loggedIn } = await readable();
            const ben = await loggedIn(BEN);
            await ben.get(`${link}/walls/1`);
            await press(ann, `read-only-link/${how}`);
            const newLink = readLinkIn(await press(ann, "read-only-link"))!;
            await ann.post(`${SHOP_URL}/name`, { name: "Secret Plans" }, { htmx: true });
            await ben.get(`${link}/walls/1`);
            expect([await listed(ben), await leadsTo(ben)]).toEqual([[GONE], undefined]);
            for (const secret of [SHOP, "readsecret", "Secret Plans"])
                expect(await startPage(ben)).not.toContain(secret);
            await ben.get(`${newLink}/walls/1`);
            expect([await listed(ben), await leadsTo(ben)]).toEqual([["Secret Plans read-only"], newLink]);
        },
    );

    test("lead back read-only while the Room is restricted without them, and into it once they can enter", async () => {
        const { ann, link, loggedIn } = await readable();
        const [ben, eve] = [await loggedIn(BEN), await loggedIn("eve@example.org")];
        await ben.get(`${SHOP_URL}/walls/1`);
        for (const device of [ben, eve]) await device.get(`${link}/walls/1`);
        await press(ann, "restrict");
        const restricted = readLinkIn(await press(ann, "read-only-link"))!;
        expect([await listed(ben), await listed(eve)]).toEqual([[NEEDS_INVITE], [GONE]]);
        for (const device of [ben, eve]) {
            expect(await leadsTo(device)).toBeUndefined();
            await device.get(`${restricted}/walls/1`);
            expect([await listed(device), await leadsTo(device)]).toEqual([[READ_ONLY], restricted]);
            expect(await startPage(device)).not.toContain(SHOP);
            expect((await device.get(`${SHOP_URL}/walls/1`)).status).toBe(403);
        }
        const replaced = await press(ann, "read-only-link/replace");
        expect([await listed(ben), await listed(eve)]).toEqual([[NEEDS_INVITE], [GONE]]);
        for (const device of [ben, eve]) {
            expect(await startPage(device)).not.toContain("readsecret");
            await device.get(`${readLinkIn(replaced)}/walls/1`);
        }
        await press(ann, "lift-restriction");
        expect([await leadsTo(ben), await leadsTo(eve)]).toEqual([SHOP_URL, readLinkIn(replaced)]);
        expect(await startPage(eve)).not.toContain(SHOP);
    });

    test("lead an invited Modeler into the restricted Room, also after they read it", async () => {
        const { ann, link } = await readable({ restricted: true });
        await ann.get(`${SHOP_URL}/walls/1`);
        await ann.get(`${link}/walls/1`);
        expect([await listed(ann), await leadsTo(ann)]).toEqual([["Pizza Shop"], SHOP_URL]);
    });

    test("mark a closed one that they read, whether its link works or not, and lose it when it is erased", async () => {
        const { admin, ann, link, loggedIn } = await readable();
        const [ben, eve] = [await loggedIn(BEN), await loggedIn("eve@example.org")];
        await eve.get(`${link}/walls/1`);
        const newLink = readLinkIn(await press(ann, "read-only-link/replace"))!;
        await ben.get(`${newLink}/walls/1`);
        (await admin.closeRoom(1, NOW)).unwrap();
        expect([await listed(ben), await leadsTo(ben)]).toEqual([["Pizza Shop (closed) read-only"], newLink]);
        expect(await listed(eve)).toEqual([GONE.replace("Shop", "Shop (closed)")]);
        for (const device of [ben, eve]) expect(await startPage(device)).not.toContain(SHOP);
        (await admin.eraseRoom(1, "Pizza Shop")).unwrap();
        expect([await listed(ben), await listed(eve)]).toEqual([[], []]);
    });
});

describe("the Room dialog", () => {
    test("creates, copies, replaces and removes the link, in an open Room without a login too", async () => {
        const { browser, appWithoutLogin } = await setUp();
        const device = browser(appWithoutLogin);
        expect(readLinkIn(await (await device.get(DIALOG, { htmx: true })).text())).toBeUndefined();
        const created = await press(device, "read-only-link");
        expect(readLinkIn(created)).toBe(`/app/read/${readSecret(1)}`);
        expect(created).toContain("can read this Room without being invited");
        const replaced = await press(device, "read-only-link/replace");
        expect(readLinkIn(replaced)).toBe(`/app/read/${readSecret(2)}`);
        expect(replaced).toContain("This is a new read-only link. The old one no longer works.");
        const removed = await press(device, "read-only-link/remove");
        expect(readLinkIn(removed)).toBeUndefined();
        expect(removed).not.toContain("without being invited");
    });

    test("says before restricting and removing that the link goes, and then it is gone", async () => {
        const { ann, link, loggedIn, browser } = await readable();
        const goes = "The read-only link will be removed";
        expect(await (await ann.get(DIALOG, { htmx: true })).text()).toContain(goes);
        const restricted = await press(ann, "restrict");
        expect(readLinkIn(restricted)).toBeUndefined();
        expect((await browser().get(link)).status).toBe(404);
        const ben = await loggedIn(BEN);
        await ben.get(restricted.match(/data-copy-link="(\/app\/invite\/[^"]*)"/)?.[1] ?? "");
        const also = "and removes the read-only link";
        expect(await (await ann.get(DIALOG, { htmx: true })).text()).not.toContain(also);
        const again = await press(ann, "read-only-link");
        expect(again).toContain(also);
        const button =
            again.match(/hx-post="[^"]*\/(invited\/\d+\/remove)"(?:(?!hx-post)[\s\S])*Remove Ben/)?.[1] ?? "";
        expect(readLinkIn(await press(ann, button))).toBeUndefined();
        expect((await browser().get(readLinkIn(again)!)).status).toBe(404);
    });

    test("takes no form about the link that another site posted", async () => {
        const { ann, link } = await readable();
        for (const what of ["read-only-link", "read-only-link/replace", "read-only-link/remove"]) {
            const headers = { Origin: "https://evil.example" };
            expect((await ann.post(`${SHOP_URL}/${what}`, {}, { headers })).status).toBe(403);
        }
        expect(readLinkIn(await (await ann.get(DIALOG)).text())).toBe(link);
    });
});

describe("nobody else gets to know a read-only link", () => {
    test("the admin pages don't show it", async () => {
        const { browser } = await readable();
        const admin = browser();
        admin.cookies.set("admin", newLogin(ADMIN_SECRET, new Date()));
        for (const url of [
            "/app/admin",
            "/app/admin/rooms/1",
            "/app/admin/rooms/1/close",
            "/app/admin/failed-and-stuck",
        ]) {
            const res = await admin.get(url);
            expect([url, res.status]).toEqual([url, 200]);
            expect(await res.text()).not.toContain("readsecret");
        }
    });

    test("the log doesn't get it when Postgres is gone", async () => {
        const { deps, link } = await readable();
        const errors = spyOn(console, "error").mockImplementation(() => {});
        try {
            const broken = webApp({
                ...deps,
                rooms: {
                    ...deps.rooms,
                    openReadOnlyLink: () => {
                        throw Object.assign(new Error("connection lost"), {
                            detail: `Key (secret)=(${readSecret(1)})`,
                        });
                    },
                },
            });
            const res = await broken.request(`${link}/models/1`);
            expect([res.status, res.headers.get("Referrer-Policy")]).toEqual([500, "no-referrer"]);
            const logged = Bun.inspect(errors.mock.calls);
            expect(logged).toContain("GET /app/read/:secret");
            expect(logged).not.toContain("readsecret");
        } finally {
            errors.mockRestore();
        }
    });
});
