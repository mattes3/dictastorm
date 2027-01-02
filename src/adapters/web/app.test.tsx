import { describe, expect, spyOn, test } from "bun:test";
import { AsyncResult, Err, Ok } from "ts-results-es";
import { blueprintService } from "../../application/blueprint-service";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer, fakePdfWriter } from "../../application/fakes";
import { type ModelService, modelService } from "../../application/model-service";
import { pdfService } from "../../application/pdf-service";
import type { DiagramRenderer, PdfNotWritten } from "../../application/ports";
import { type RoomService, roomService } from "../../application/room-service";
import { scriptService } from "../../application/script-service";
import { DEFAULT_CONTEXT } from "../../domain/bounded-contexts";
import { gapId } from "../../domain/gaps";
import { applyChanges, type Change } from "../../domain/model";
import { complete, fail, type State, startProcessing, submit } from "../../domain/state";
import { webApp } from "./app";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const MODEL_URL = `/app/rooms/${ROOM}/models/1`;
const WALL_URL = `/app/rooms/${ROOM}/walls/1`;
const HTMX = { "HX-Request": "true" };
/** An HTMX request from a browser whose Modeler goes by `name`. */
const AS = (name: string) => ({ ...HTMX, Cookie: `modeler=${encodeURIComponent(name)}` });

function setUp(
    override: { models?: Partial<ModelService>; rooms?: Partial<RoomService>; pdfNotWritten?: PdfNotWritten } = {},
) {
    const db = fakeDatabase();
    // Processing and drawing may call PlantUML; a page request never may (ADR 0009).
    let mayRender = true;
    const drawing = fakeDiagramRenderer();
    const renderer: DiagramRenderer = {
        render(puml) {
            if (!mayRender) throw new Error("a page request called PlantUML");
            return drawing.render(puml);
        },
    };
    const proposer = fakeChangeProposer([
        Ok({
            summary: "Added Pizza Ordered",
            language: "en",
            changes: [{ op: "add_element", id: "ordered", kind: "domain_event", label: "Pizza Ordered" }],
        }),
    ]);
    let ids = 0;
    const models = modelService({
        transactions: db.transactions,
        changeProposer: proposer.proposer,
        diagramRenderer: renderer,
        newStatementId: () => `s${++ids}`,
    });
    const rooms = roomService({
        transactions: db.transactions,
        newRoomId: () => ROOM,
        changeProposer: proposer.proposer,
    });
    const app = webApp({
        models: { ...models, ...override.models },
        rooms: { ...rooms, ...override.rooms },
        blueprints: blueprintService({ transactions: db.transactions }),
        scripts: scriptService({ transactions: db.transactions }),
        pdfs: pdfService({ transactions: db.transactions, pdfWriter: fakePdfWriter(override.pdfNotWritten) }),
        publicUrl: "http://localhost",
    });
    const post = (path: string, form: Record<string, string> = {}, headers: Record<string, string> = HTMX) =>
        app.request(path, { method: "POST", body: new URLSearchParams(form), headers });
    /** From here on, a call to PlantUML fails the test. */
    const forbidRendering = () => {
        mayRender = false;
    };
    return { db, models, app, post, forbidRendering, proposer };
}

/** The fingerprint the Models on a Wall send back when they poll. */
const fingerprintOf = (html: string) => html.match(/hx-vals="\{&quot;fingerprint&quot;:&quot;([^&]+)&quot;\}"/)?.[1];

/** An API Key as a Modeler pastes it. */
const KEY = `sk-ant-api03-R2D${"x".repeat(84)}igAA`;

/**
 * A set-up with a Room "Pizza Shop" and, hung on its Wall with New Model, its Model 1. A Modeler
 * pasted the Room's API Key, unless `apiKey` is false.
 */
async function withRoom(override: Parameters<typeof setUp>[0] = {}, { apiKey = true } = {}) {
    const setup = setUp(override);
    await setup.post("/app/rooms", { name: "Pizza Shop" }, {});
    await setup.post(`${WALL_URL}/models`, {}, {});
    if (apiKey) await setup.post(`/app/rooms/${ROOM}/api-key`, { apiKey: KEY });
    return setup;
}

const REF = { room: ROOM, model: 1 };

describe("the server's root", () => {
    test("sends the browser to Dictastorm at /app", async () => {
        const res = await setUp().app.request("/");
        expect(res.status).toBe(302);
        expect(res.headers.get("Location")).toBe("/app");
    });

    test("with a slash at its end sends the browser to /app too", async () => {
        const res = await setUp().app.request("/app/");
        expect(res.status).toBe(302);
        expect(res.headers.get("Location")).toBe("/app");
    });
});

describe("every URL the server puts in a page", () => {
    test("starts with /app", async () => {
        const { app, post } = await withRoom();
        await post(`${MODEL_URL}/statements`, { text: "Pizza ordered" }, AS("Ann"));
        const pages = await Promise.all(
            [
                "/app",
                WALL_URL,
                `/app/rooms/${ROOM}/bounded-contexts`,
                MODEL_URL,
                `${MODEL_URL}/main`,
                `${MODEL_URL}/export`,
                `${MODEL_URL}/script-dialog`,
                `/app/rooms/${ROOM}/dialog`,
            ].map(async (url) => {
                const res = await app.request(url, { headers: url.endsWith("dialog") ? HTMX : {} });
                expect(res.status).toBe(200);
                return res.text();
            }),
        );
        const urls = pages.flatMap((html) =>
            [...html.matchAll(/\b(?:href|src|action|hx-get|hx-post|hx-push-url|data-copy-link)="([^"]*)"/g)].map(
                (m) => m[1],
            ),
        );
        expect(urls.length).toBeGreaterThan(20);
        for (const url of urls) expect(url).toStartWith("/app/");
    });
});

describe("the landing page", () => {
    test("offers to start a Room", async () => {
        const { app } = setUp();
        const res = await app.request("/app");
        expect(res.status).toBe(200);
        expect(await res.text()).toContain('action="/app/rooms"');
    });
});

describe("starting a Room", () => {
    test("creates it and sends the browser to its empty Wall 1, without making a Model", async () => {
        const { db, post } = setUp();
        const res = await post("/app/rooms", { name: " Pizza Shop " }, {});
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe(WALL_URL);
        expect(db.room(ROOM)?.name).toBe("Pizza Shop");
        expect(db.model(REF)).toBeUndefined();
    });

    test("without a name shows the landing page again, saying why", async () => {
        const { db, post } = setUp();
        const res = await post("/app/rooms", { name: "  " }, {});
        expect(res.status).toBe(400);
        expect(await res.text()).toContain("Give the Room a name.");
        expect(db.room(ROOM)).toBeUndefined();
    });
});

describe("a Room's link", () => {
    test("sends the browser to the Room's Wall 1", async () => {
        const { app } = await withRoom();
        const res = await app.request(`/app/rooms/${ROOM}`);
        expect(res.status).toBe(302);
        expect(res.headers.get("Location")).toBe(WALL_URL);
    });
});

describe("a Wall", () => {
    test("of a new Room is empty, with the Room's name as its heading, no API Key yet, and New Model", async () => {
        const { app, post } = setUp();
        await post("/app/rooms", { name: "Pizza Shop" }, {});
        const res = await app.request(WALL_URL);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toMatch(
            /<h1 id="room-heading"><button[^>]*>Pizza Shop<\/button> <button[^>]*>No API Key<\/button><\/h1>/,
        );
        expect(html).toContain("No Model hangs on this Wall yet.");
        expect(html).toContain(`action="${WALL_URL}/models"`);
    });

    test("has a script of its own, which keeps the “Taken off” list open across swaps", async () => {
        const res = await setUp().app.request("/app/wall.js");
        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toBe("text/javascript");
        expect(await res.text()).toContain(".taken-off");
    });

    test("New Model hangs a Model there and opens it", async () => {
        const { app, post } = setUp();
        await post("/app/rooms", { name: "Pizza Shop" }, {});
        const res = await post(`${WALL_URL}/models`, {}, {});
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe(MODEL_URL);
        const html = await (await app.request(WALL_URL)).text();
        expect(html).toContain(`<a class="title untitled" href="${MODEL_URL}">Untitled</a>`);
    });

    test("polling brings a processed Statement onto its Model, and never calls PlantUML", async () => {
        const { app, models, forbidRendering } = await withRoom();
        const before = await (await app.request(`${WALL_URL}/models`, { headers: HTMX })).text();
        expect(before).toStartWith('<div id="models-on-wall"');
        expect(before).toContain("0 Statements");

        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        await models.drawModel(REF, { lastAttempt: false });
        forbidRendering();

        const res = await app.request(`${WALL_URL}/models?fingerprint=${fingerprintOf(before)}`, { headers: HTMX });
        expect(res.status).toBe(200);
        const after = await res.text();
        expect(after).toContain("1 Statement<");
        expect(after).toContain(`<img src="${MODEL_URL}/views/time.svg?v=${await hashOf(models)}"`);
        expect(fingerprintOf(after)).not.toBe(fingerprintOf(before));
    });

    test("polling while nothing changed answers 204, so htmx swaps nothing and no thumbnail reloads", async () => {
        const { app, models } = await withRoom();
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        await models.drawModel(REF, { lastAttempt: false });
        const shown = await (await app.request(`${WALL_URL}/models`, { headers: HTMX })).text();

        const res = await app.request(`${WALL_URL}/models?fingerprint=${fingerprintOf(shown)}`, { headers: HTMX });

        expect(res.status).toBe(204);
        expect(await res.text()).toBe("");
    });

    describe("shows how many Components, Gaps and Hot Spots each Model has", () => {
        /**
         * Models 1 and 2 on the Wall, 2 with a Command that refers to the one of 1. Its field without a type is a
         * Gap in both. In 1 the Command has no Component, and a Hot Spot asks what the System under Design is called.
         */
        async function withReference() {
            const setup = await withRoom();
            await setup.post(`${WALL_URL}/models`, {}, {});
            const command = { op: "add_element", id: "c", kind: "command", label: "Order Pizza" } as const;
            const change = (model: number, ...changes: Change[]) =>
                setup.db.writeBehindTheBack({ room: ROOM, model }, (s) => ({
                    ...s,
                    model: applyChanges(s.model, changes, {
                        room: {
                            number: model,
                            models: [
                                { number: 1, boundedContext: DEFAULT_CONTEXT, model: setup.db.model(REF)!.state.model },
                            ],
                        },
                    }),
                }));
            change(1, command, { op: "add_field", id: "f", of: "c", name: "size" });
            change(2, command, { op: "set_reference", id: "c", model: 1, original: "c" });
            change(2, { op: "add_element", id: "h", kind: "hot_spot", label: "Who pays?" });
            const poll = (shown: string) =>
                setup.app.request(`${WALL_URL}/models?fingerprint=${fingerprintOf(shown)}`, { headers: HTMX });
            return { ...setup, change, poll };
        }
        const linesOf = (html: string) => [...html.matchAll(/<p class="counts">(.*?)<\/p>/g)].map((m) => m[1]);

        test("not at once, but with the first poll; after that a poll answers 204 until something changes", async () => {
            const { app, poll } = await withReference();
            const page = await (await app.request(WALL_URL)).text();
            expect(linesOf(page)).toEqual([]);

            const first = await (await poll(page)).text();
            expect(linesOf(first)).toEqual(["2 Gaps · 1 Hot Spot", "1 Gap · 1 Hot Spot"]);
            expect((await poll(first)).status).toBe(204);
        });

        test("also for a Model that refers to an original, when that one changes", async () => {
            const { app, change, poll } = await withReference();
            const shown = await (await app.request(`${WALL_URL}/models`, { headers: HTMX })).text();
            change(1, { op: "add_field", id: "g", of: "c", name: "special wishes" });
            const res = await poll(shown);
            expect(res.status).toBe(200);
            expect(linesOf(await res.text())).toEqual(["3 Gaps · 1 Hot Spot", "2 Gaps · 1 Hot Spot"]);
        });

        test("in every answer that brings the Models, so that no line goes away", async () => {
            const { post } = await withReference();
            const both = ["2 Gaps · 1 Hot Spot", "1 Gap · 1 Hot Spot"];
            expect(linesOf(await (await post(`${WALL_URL}/order`, { order: "oldestFirst" })).text())).toEqual(both);
            expect(linesOf(await (await post(`${MODEL_URL}/take-off`)).text())).toEqual(["1 Gap · 1 Hot Spot"]);
            expect(linesOf(await (await post(`${MODEL_URL}/hang-back`)).text())).toEqual(both);
        });
    });
});

describe("adding a Wall", () => {
    test("adds it with the name asked for and opens it, as a tab beside the others", async () => {
        const { app, post } = await withRoom();
        const res = await post(`/app/rooms/${ROOM}/walls`, { name: " Ideas ", from: "1" }, {});
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe(`/app/rooms/${ROOM}/walls/2`);
        const html = await (await app.request(`/app/rooms/${ROOM}/walls/2`)).text();
        expect(html).toContain(`<a href="${WALL_URL}">default <span class="count">1</span></a>`);
        expect(html).toContain(
            `<a href="/app/rooms/${ROOM}/walls/2" aria-current="page">Ideas <span class="count">0</span></a>`,
        );
    });

    test("with a name the Room has already, in any case, shows the Wall again, saying why", async () => {
        const { app, post } = await withRoom();
        await post(`/app/rooms/${ROOM}/walls`, { name: "Ideas", from: "1" }, {});
        const res = await post(`/app/rooms/${ROOM}/walls`, { name: "IDEAS", from: "2" }, {});
        expect(res.status).toBe(400);
        const html = await res.text();
        expect(html).toContain("This Room has a Wall of that name already.");
        expect(html).toContain('value="IDEAS"');
        expect(html).toContain(`<a href="/app/rooms/${ROOM}/walls/2" aria-current="page">`);
        expect((await app.request(`/app/rooms/${ROOM}/walls/3`)).status).toBe(404);
    });

    test("with an empty name or one over 80 characters is refused", async () => {
        const { post } = await withRoom();
        expect(await (await post(`/app/rooms/${ROOM}/walls`, { name: " ", from: "1" }, {})).text()).toContain(
            "Give the Wall a name.",
        );
        const tooLong = await post(`/app/rooms/${ROOM}/walls`, { name: "x".repeat(81), from: "1" }, {});
        expect(tooLong.status).toBe(400);
        expect(await tooLong.text()).toContain("A Wall name has at most 80 characters.");
    });
});

describe("renaming a Wall", () => {
    test("leads back to it, default too: its tab and its Models' pages show the name, and every link works", async () => {
        const { app, post } = await withRoom();
        const fingerprint = fingerprintOf(await (await app.request(WALL_URL)).text());
        const res = await post(`${WALL_URL}/name`, { name: "Payments" }, {});
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe(WALL_URL);

        const wallPoll = await (
            await app.request(`${WALL_URL}/models?fingerprint=${fingerprint}`, { headers: HTMX })
        ).text();
        expect(wallPoll).toContain(
            `<a href="${WALL_URL}" aria-current="page">Payments <span class="count">1</span></a>`,
        );
        const modelPoll = await (await app.request(`${MODEL_URL}/statements`, { headers: HTMX })).text();
        expect(modelPoll).toContain(`<a href="${WALL_URL}">← Payments</a>`);
        expect((await app.request(WALL_URL)).status).toBe(200);
        expect((await app.request(MODEL_URL)).status).toBe(200);
    });

    test("with another Wall's name shows the Wall again, saying why: the old name stays", async () => {
        const { app, post } = await withRoom();
        await post(`/app/rooms/${ROOM}/walls`, { name: "Ideas", from: "1" }, {});
        const res = await post(`${WALL_URL}/name`, { name: "IDEAS" }, {});
        expect(res.status).toBe(400);
        const html = await res.text();
        expect(html).toContain("This Room has a Wall of that name already.");
        expect(html).toContain('value="IDEAS"');
        expect(await (await app.request(WALL_URL)).text()).toContain(`aria-current="page">default <`);
    });
});

describe("the Room dialog", () => {
    /** The Room's name as the Room dialog shows them now. */
    const dialogOf = async (app: ReturnType<typeof setUp>["app"]) =>
        (await app.request(`/app/rooms/${ROOM}/dialog`, { headers: HTMX })).text();

    test("is fetched fresh, with the Room's name and invite link", async () => {
        const { app } = await withRoom();
        const html = await dialogOf(app);
        expect(html).toStartWith('<div id="room-dialog-body"');
        expect(html).toContain('value="Pizza Shop"');
        expect(html).toMatch(/data-copy-link="\/app\/invite\/[\w-]{22}"/);
    });

    test("stays on its second tab after a change of the links there, and on its first after a new name", async () => {
        const { post } = await withRoom();
        const openTab = async (url: string, form = {}) =>
            (
                await (await post(`/app/rooms/${ROOM}/${url}`, form, { ...HTMX, Origin: "http://localhost" })).text()
            ).match(/id="room-dialog-tab-(\w+)"[^>]*aria-selected="true"/)?.[1];
        expect(await openTab("invite-link")).toBe("access");
        expect(await openTab("read-only-link")).toBe("access");
        expect(await openTab("name", { name: "Pizza Place" })).toBe("general");
    });

    test("has a script of its own, which opens it and copies the invite link", async () => {
        const res = await setUp().app.request("/app/room.js");
        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toBe("text/javascript");
        expect(await res.text()).toContain("data-copy-link");
    });

    test("renames the Room, which every page of the Room shows on its next poll", async () => {
        const { app, post } = await withRoom();
        const fingerprint = fingerprintOf(await (await app.request(WALL_URL)).text());
        const res = await post(`/app/rooms/${ROOM}/name`, { name: " Pizza Place " });
        expect(res.status).toBe(200);
        expect(await res.text()).toContain('value="Pizza Place"');
        // The page that renamed it polls at once.
        expect(res.headers.get("HX-Trigger")).toBe('{"roomChanged":{"target":"body"}}');

        const wallPoll = await app.request(`${WALL_URL}/models?fingerprint=${fingerprint}`, { headers: HTMX });
        expect(wallPoll.status).toBe(200);
        expect(await wallPoll.text()).toMatch(/<h1 id="room-heading" hx-swap-oob="true"><button[^>]*>Pizza Place</);
        const modelPoll = await (await app.request(`${MODEL_URL}/statements`, { headers: HTMX })).text();
        expect(modelPoll).toMatch(/<p id="where" hx-swap-oob="outerMorph">[\s\S]*>Pizza Place<\/button>/);
    });

    test("refuses an empty Room name, saying why: the old name stays", async () => {
        const { app, post } = await withRoom();
        const res = await post(`/app/rooms/${ROOM}/name`, { name: "  " });
        expect(res.status).toBe(400);
        expect(res.headers.get("HX-Trigger")).toBeNull();
        const html = await res.text();
        expect(html).toStartWith('<div id="room-dialog-body"');
        expect(html).toContain("Give the Room a name.");
        expect(await dialogOf(app)).toContain('value="Pizza Shop"');
    });
});

describe("the Bounded Contexts of a Room", () => {
    const URL = `/app/rooms/${ROOM}/bounded-contexts`;
    /** A Room with a second Bounded Context, "Warehouse", under number 2. */
    async function withWarehouse() {
        const setup = await withRoom();
        const added = await setup.post(URL, { name: " Warehouse " });
        const page = async () => {
            const res = await setup.app.request(URL);
            expect(res.status).toBe(200);
            return res.text();
        };
        return { ...setup, added, page };
    }
    const poll = async (app: ReturnType<typeof setUp>["app"], url: string) =>
        (await app.request(url, { headers: HTMX })).text();

    test("have a page that shows their Models, those taken off too", async () => {
        const { post, page } = await withWarehouse();
        const html = await page();
        expect(html).toStartWith("<!DOCTYPE html>");
        for (const shown of [">Default context</h2>", ">Warehouse</h2>", `href="${MODEL_URL}"`, "No Models yet"])
            expect(html).toContain(shown);
        expect(html).not.toContain("taken off");
        await post(`${MODEL_URL}/take-off`);
        expect(await page()).toContain("taken off");
    });

    test("have a page whose script is served", async () => {
        const res = await (await withWarehouse()).app.request("/app/bounded-contexts.js");
        expect(res.headers.get("Content-Type")).toStartWith("text/javascript");
    });

    test("have no page in a Room that doesn't exist", async () => {
        const res = await setUp().app.request(URL);
        expect(res.status).toBe(404);
    });

    test("are added on their page, which shows the new one", async () => {
        const { added } = await withWarehouse();
        expect(added.status).toBe(200);
        const html = await added.text();
        expect(html).toStartWith('<div id="bounded-contexts"');
        expect(html).toContain(">Warehouse</h2>");
    });

    test("show a new name on the Wall and on the Model page with the next poll", async () => {
        const { app, post } = await withWarehouse();
        const fingerprint = fingerprintOf(await (await app.request(WALL_URL)).text());
        const renamed = await post(`${URL}/1/name`, { name: "Ordering" });
        expect(renamed.status).toBe(200);
        expect(await poll(app, `${WALL_URL}/models?fingerprint=${fingerprint}`)).toContain(
            '<p class="bounded-context">Ordering</p>',
        );
        expect(await poll(app, `${MODEL_URL}/statements`)).toMatch(/<option value="1" selected[^>]*>Ordering</);
    });

    test("say why a name was refused", async () => {
        const { post } = await withWarehouse();
        for (const [name, text] of [
            ["", "Give the Bounded Context a name."],
            ["x".repeat(81), "The name of a Bounded Context has at most 80 characters."],
            ["DEFAULT CONTEXT", "This Room has a Bounded Context of that name already."],
        ] as const) {
            for (const url of [URL, `${URL}/2/name`]) {
                const res = await post(url, { name });
                expect(res.status).toBe(400);
                const html = await res.text();
                expect(html).toContain(text);
                expect(html).toContain(`value="${name}" data-name=`);
            }
        }
    });

    test("can't be removed with a Model, or as the last one, also not by a request made by hand", async () => {
        const { post, page } = await withWarehouse();
        const used = await post(`${URL}/1/remove`);
        expect(used.status).toBe(400);
        expect(await used.text()).toMatch(/role="alert"[^>]*>It has Models, so it can&#39;t be removed./);
        const removed = await post(`${URL}/2/remove`);
        expect(removed.status).toBe(200);
        expect(await removed.text()).not.toContain("Warehouse");
        const last = await post(`${URL}/1/remove`);
        expect(last.status).toBe(400);
        expect(await last.text()).toMatch(/role="alert"[^>]*>It is the last Bounded Context/);
        expect(await page()).toContain(">Default context</h2>");
    });

    test("removed meanwhile, answer with the page as it is now", async () => {
        const { post } = await withWarehouse();
        await post(`${URL}/2/remove`);
        for (const url of [`${URL}/2/remove`, `${URL}/2/name`, `${URL}/0/remove`, `${URL}/2/modules`]) {
            const res = await post(url, { name: "Stock" });
            expect(res.status).toBe(400);
            const html = await res.text();
            expect(html).toStartWith('<div id="bounded-contexts"');
            expect(html).toContain("Someone removed this Bounded Context at the same moment.");
        }
    });

    test("have Modules that can be added, renamed and removed, and say why not", async () => {
        const { post, page } = await withWarehouse();
        const MODULES = `${URL}/2/modules`;
        const added = await post(MODULES, { name: "Storage" });
        expect(added.status).toBe(200);
        expect(await added.text()).toContain('<span class="name">Storage</span>');
        await post(MODULES, { name: "Inbound" });
        expect(await (await post(`${MODULES}/1/name`, { name: "Shelves" })).text()).toContain(
            '<span class="name">Shelves</span>',
        );
        for (const [name, text] of [
            ["", "Give the Module a name."],
            ["x".repeat(81), "The name of a Module has at most 80 characters."],
            ["INBOUND", "This Bounded Context has a Module of that name already."],
        ] as const) {
            for (const url of [MODULES, `${MODULES}/1/name`]) {
                const res = await post(url, { name });
                expect(res.status).toBe(400);
                expect(await res.text()).toContain(text);
            }
        }
        expect((await post(`${MODULES}/1/remove`)).status).toBe(200);
        expect(await page()).not.toContain("Shelves");
        for (const url of [`${MODULES}/1/remove`, `${MODULES}/1/name`, `${MODULES}/x/remove`]) {
            const res = await post(url, { name: "Stock" });
            expect(res.status).toBe(400);
            expect(await res.text()).toContain("Someone removed this Module at the same moment.");
        }
    });

    test("show what belongs to a Module, and after that one is removed, that it is in none", async () => {
        const { db, post } = await withWarehouse();
        for (const name of ["Storage", "Inbound"]) await post(`${URL}/1/modules`, { name });
        db.writeBehindTheBack(REF, (s) => ({
            ...s,
            model: {
                ...s.model,
                elements: [{ id: "stock", kind: "component", label: "Stock Item", role: null, module: 1 }],
            },
        }));
        const link = `<a href="${MODEL_URL}?view=time&amp;inside=stock&amp;kind=component">Stock Item</a>`;
        const renamed = await (await post(`${URL}/1/modules/1/name`, { name: "Shelves" })).text();
        expect(renamed).toContain(`<ul aria-label="In Module Shelves"><li>${link}`);
        expect(renamed).not.toContain("In no Module");
        const removed = await (await post(`${URL}/1/modules/1/remove`)).text();
        expect(removed).toContain(`<ul aria-label="In no Module of Default context"><li>${link}`);
    });

    test("are chosen for a Model on its page, and again", async () => {
        const { db, app, post } = await withWarehouse();
        const chosen = await post(`${MODEL_URL}/bounded-context`, { boundedContext: "2" });
        expect(chosen.status).toBe(200);
        const html = await chosen.text();
        expect(html).toStartWith('<form id="bounded-context"');
        expect(html).toMatch(/<option value="2" selected[^>]*>Warehouse</);
        expect(db.model(REF)?.boundedContext).toBe(2);
        expect(await (await app.request(WALL_URL)).text()).toContain('<p class="bounded-context">Warehouse</p>');
        await post(`${MODEL_URL}/bounded-context`, { boundedContext: "1" });
        expect(db.model(REF)?.boundedContext).toBe(1);
    });

    test("that the Room doesn't have can't be chosen: the select shows the one that stays, and says why", async () => {
        const { db, post } = await withWarehouse();
        for (const boundedContext of ["7", "x", ""]) {
            const res = await post(`${MODEL_URL}/bounded-context`, { boundedContext });
            expect(res.status).toBe(400);
            const html = await res.text();
            expect(html).toMatch(/<option value="1" selected/);
            expect(html).toContain("Someone removed this Bounded Context at the same moment.");
        }
        expect(db.model(REF)?.boundedContext).toBe(1);
    });
});

describe("a Wall's order", () => {
    /** A Room whose Wall 1 holds Model 1 "Pizza Delivery" and Model 2 "Baking". */
    async function withTwoModels() {
        const setup = await withRoom();
        await setup.post(`${WALL_URL}/models`, {}, {});
        const title = (title: string) => (s: State) => ({ ...s, model: { ...s.model, title } });
        setup.db.writeBehindTheBack(REF, title("Pizza Delivery"));
        setup.db.writeBehindTheBack({ room: ROOM, model: 2 }, title("Baking"));
        return setup;
    }
    const order = (html: string) => [html.indexOf("Pizza Delivery"), html.indexOf("Baking")];

    test("is alphabetic at first", async () => {
        const { app } = await withTwoModels();
        const html = await (await app.request(WALL_URL)).text();
        expect(html).toContain('<option value="alphabetic" selected="">');
        const [pizza, baking] = order(html);
        expect(baking).toBeLessThan(pizza!);
    });

    test("chosen in one browser is what another browser sees, on its next poll and when it loads the Wall", async () => {
        const { app, post } = await withTwoModels();
        const shown = await (await app.request(`${WALL_URL}/models`, { headers: HTMX })).text();

        const res = await post(`${WALL_URL}/order`, { order: "oldestFirst" });
        expect(res.status).toBe(200);
        const answer = await res.text();
        expect(answer).toStartWith('<div id="models-on-wall"');
        const [pizza, baking] = order(answer);
        expect(pizza).toBeLessThan(baking!);

        const polled = await app.request(`${WALL_URL}/models?fingerprint=${fingerprintOf(shown)}`, { headers: HTMX });
        expect(polled.status).toBe(200);
        expect(await polled.text()).toContain('<option value="oldestFirst" selected="">');
        const page = await (await app.request(WALL_URL)).text();
        expect(page).toContain('<option value="oldestFirst" selected="">');
        const [pizzaOnPage, bakingOnPage] = order(page);
        expect(pizzaOnPage).toBeLessThan(bakingOnPage!);
    });

    test("set without htmx sends the browser back to the Wall", async () => {
        const { post } = await withRoom();
        const res = await post(`${WALL_URL}/order`, { order: "newestFirst" }, {});
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe(WALL_URL);
    });

    test("that does not exist is refused", async () => {
        const { app, post } = await withRoom();
        expect((await post(`${WALL_URL}/order`, { order: "byColour" })).status).toBe(400);
        expect(await (await app.request(WALL_URL)).text()).toContain('<option value="alphabetic" selected="">');
    });
});

describe("the Model page", () => {
    test("is served at the Model's URL, and its requests go there too", async () => {
        const { app } = await withRoom();
        const res = await app.request(MODEL_URL);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain(`hx-post="${MODEL_URL}/statements"`);
        expect(html).toContain(`action="${WALL_URL}/models"`);
    });

    test("links back to its Wall, in its Room", async () => {
        const { app } = await withRoom();
        const html = await (await app.request(MODEL_URL)).text();
        expect(html).toMatch(new RegExp(`<a href="${WALL_URL}">← default</a> in <button[^>]*>Pizza Shop</button>`));
    });

    test("serves the main area for switching Views", async () => {
        const { app } = await withRoom();
        const res = await app.request(`${MODEL_URL}/main?view=responsibility`, { headers: HTMX });
        expect(await res.text()).toStartWith('<main id="main"');
    });
});

/** The hash of the Time-based View's stored drawing. */
const hashOf = async (models: ModelService) => (await models.drawing(REF, "time")).unwrap().unwrap().hash;

/** A Model with one processed Statement and its drawing. */
async function withDrawing(override: Parameters<typeof setUp>[0] = {}) {
    const setup = await withRoom(override);
    await setup.models.dictate(REF, "a pizza gets ordered", "Ann");
    await setup.models.processModel(REF);
    await setup.models.drawModel(REF, { lastAttempt: false });
    return setup;
}

describe("the diagram", () => {
    test("comes from the stored drawing: no page request calls PlantUML", async () => {
        const { app, models, post, forbidRendering } = await withDrawing();
        forbidRendering();
        const hash = await hashOf(models);
        const responses = [
            await app.request(MODEL_URL),
            await app.request(`${MODEL_URL}?view=responsibility`),
            await app.request(`${MODEL_URL}/main?view=time`, { headers: HTMX }),
            await app.request(`${MODEL_URL}/statements`, { headers: { ...HTMX, "Diagram-Key": "stale" } }),
            await app.request(`${MODEL_URL}/views/time.svg?v=${hash}`),
            await app.request(`${MODEL_URL}/download?view=time`),
            await post(`${MODEL_URL}/statements`, { text: "it gets baked" }, AS("Ann")),
            await post(`${MODEL_URL}/undo`),
        ];
        for (const res of responses) expect(res.status).toBe(200);
        expect(await responses[0]!.text()).toContain("<svg>");
    });

    test("shows “Drawing…” while the Model has no drawing yet", async () => {
        const { app, models } = await withRoom();
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        expect(await (await app.request(MODEL_URL)).text()).toContain("Drawing…");
    });

    test("reaches a second browser by polling, once what another Modeler dictated is drawn", async () => {
        const { app, models } = await withRoom();
        const before = await app.request(`${MODEL_URL}/statements`, { headers: HTMX });
        const key = (await before.text()).match(/data-diagram-key="([^"]*)"/)?.[1] ?? "";

        await models.dictate(REF, "a pizza gets ordered", "Bea");
        await models.processModel(REF);
        await models.drawModel(REF, { lastAttempt: false });

        const after = await app.request(`${MODEL_URL}/statements`, { headers: { ...HTMX, "Diagram-Key": key } });
        const html = await after.text();
        expect(html).toContain("a pizza gets ordered");
        expect(html).toContain("<svg>");
    });
});

describe("the example sentences of a Gap", () => {
    test("come for the ID that a red text in the drawing links to, and say so once the Gap is closed", async () => {
        const { app } = await withDrawing();
        const gap = gapId({ element: "ordered", reason: "no fields described" });
        const res = await app.request(`${MODEL_URL}/gaps/${gap}`);
        expect(res.status).toBe(200);
        expect(await res.text()).toContain('data-sentence="The domain event Pizza Ordered carries no data."');
        const closed = await app.request(`${MODEL_URL}/gaps/gap-000000000000`);
        expect(closed.status).toBe(200);
        expect(await closed.text()).toBe("<p>This is decided by now.</p>");
    });

    test("have a box on the page that knows where to fetch them", async () => {
        const { app } = await withDrawing();
        const html = await (await app.request(MODEL_URL)).text();
        expect(html).toMatch(new RegExp(`<div id="sentences-box" popover="auto"[^>]* data-gaps="${MODEL_URL}/gaps">`));
        expect(html).toMatch(/<p id="replaced-text" hidden/);
    });
});

describe("what can be said", () => {
    const words = async (res: Response) => (await res.text()).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

    test("is about the diagram in the URL that the button at the tabs has", async () => {
        const { app } = await withDrawing();
        const url = (html: string) =>
            html.match(/id="what-can-i-say" data-offers="([^"]*)"/)![1]!.replace("&amp;", "&");
        const inView = await (await app.request(MODEL_URL)).text();
        expect(url(inView)).toBe(`${MODEL_URL}/sentences?view=time`);
        const res = await app.request(url(inView));
        expect(res.status).toBe(200);
        expect(await words(res)).toContain("You can say, for example: Policy Whenever the domain event Pizza Ordered");
    });

    test("says so when the Element or the box is gone", async () => {
        const { app } = await withDrawing();
        for (const query of ["view=time&inside=gone", "view=time&inside=gone&box=gone/service"]) {
            const res = await app.request(`${MODEL_URL}/sentences?${query}`);
            expect(res.status).toBe(200);
            expect(await res.text()).toBe("<p>This is no longer in the Model.</p>");
        }
    });
});

describe("the field panel", () => {
    const OPEN = (id: string) => ({ ...HTMX, "Open-Element": encodeURIComponent(id) });

    test("shows the Element named in the header", async () => {
        const { app } = await withDrawing();
        const res = await app.request(`${MODEL_URL}/field-panel`, { headers: OPEN("ordered") });
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toStartWith('<section id="field-panel"');
        expect(html).toContain("Pizza Ordered");
        expect(html).toContain("No fields described");
    });

    test("comes along with polling, a Statement and the other View while it is open", async () => {
        const { app, post } = await withDrawing();
        const headers = { ...AS("Ann"), ...OPEN("ordered") };
        const responses = [
            await app.request(`${MODEL_URL}/statements`, { headers }),
            await app.request(`${MODEL_URL}/main?view=responsibility`, { headers }),
            await post(`${MODEL_URL}/statements`, { text: "it gets baked" }, headers),
        ];
        for (const res of responses) expect(await res.text()).toContain('data-element="ordered"');
    });

    test("says that the Element was removed once Undo took it away", async () => {
        const { post } = await withDrawing();
        const html = await (await post(`${MODEL_URL}/undo`, {}, OPEN("ordered"))).text();
        expect(html).toContain("This Element was removed from the Model.");
    });

    test("takes an ID with any characters, and a header that is no valid encoding", async () => {
        const { app } = await withDrawing();
        const panel = async (header: string) => {
            const headers = { ...HTMX, "Open-Element": header };
            const res = await app.request(`${MODEL_URL}/field-panel`, { headers });
            expect(res.status).toBe(200);
            return res.text();
        };
        expect(await panel(encodeURIComponent("größe & 1+1"))).toContain('data-element="größe &amp; 1+1"');
        expect(await panel("%E0%A4%A")).toContain("This Element was removed from the Model.");
    });
});

describe("a View as SVG", () => {
    test("is the stored drawing, cached for good under its hash", async () => {
        const { app, models } = await withDrawing();
        const res = await app.request(`${MODEL_URL}/views/time.svg?v=${await hashOf(models)}`);
        expect(res.headers.get("Content-Type")).toStartWith("image/svg+xml");
        expect(res.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
        expect(await res.text()).toStartWith("<svg>");
    });

    test("is not cached under another hash than the drawing's", async () => {
        const { app } = await withDrawing();
        const res = await app.request(`${MODEL_URL}/views/time.svg?v=1`);
        expect(res.status).toBe(200);
        expect(res.headers.get("Cache-Control")).toBe("no-cache");
    });

    test("is not found for an unknown View, or a View without an SVG", async () => {
        const { app } = await withDrawing();
        for (const path of ["views/other.svg", "views/time", "views/responsibility.svg"]) {
            const res = await app.request(`${MODEL_URL}/${path}`);
            expect(res.status).toBe(404);
        }
    });
});

describe("the Room's API Key", () => {
    const dialogOf = async (app: ReturnType<typeof setUp>["app"]) =>
        (await app.request(`/app/rooms/${ROOM}/dialog`, { headers: HTMX })).text();
    const REFUSED = { kind: "apiKeyRefused" } as const;

    test("a new Room has none: both pages show the red badge", async () => {
        const { app } = await withRoom({}, { apiKey: false });
        expect(await (await app.request(WALL_URL)).text()).toContain(">No API Key</button>");
        expect(await (await app.request(MODEL_URL)).text()).toContain(">No API Key</button>");
        expect(await dialogOf(app)).toContain('<span class="no-api-key-text">No API Key</span>');
    });

    test("pasted, is checked and kept: the dialog shows only its hint, and the badge goes on every page's next poll", async () => {
        const { app, post, proposer } = await withRoom({}, { apiKey: false });
        const fingerprint = fingerprintOf(await (await app.request(WALL_URL)).text());
        const res = await post(`/app/rooms/${ROOM}/api-key`, { apiKey: ` ${KEY} ` });
        expect(res.status).toBe(200);
        expect(res.headers.get("HX-Trigger")).toBe('{"roomChanged":{"target":"body"}}');
        const html = await res.text();
        expect(html).toStartWith('<div id="room-dialog-body"');
        expect(html).toContain("sk-ant-api03-R2D…igAA");
        expect(html).not.toContain(KEY);
        expect(proposer.checked).toEqual([KEY]);

        const wallPoll = await app.request(`${WALL_URL}/models?fingerprint=${fingerprint}`, { headers: HTMX });
        expect(wallPoll.status).toBe(200);
        expect(await wallPoll.text()).not.toContain("No API Key");
        const modelPoll = await (await app.request(`${MODEL_URL}/statements`, { headers: HTMX })).text();
        expect(modelPoll).not.toContain("No API Key");
    });

    test("never reaches a browser: no page or fragment of the Room contains it", async () => {
        const { app } = await withRoom();
        const pages = await Promise.all(
            [WALL_URL, MODEL_URL, `${WALL_URL}/models`, `${MODEL_URL}/statements`, `/app/rooms/${ROOM}/dialog`].map(
                async (url) => (await app.request(url, { headers: HTMX })).text(),
            ),
        );
        for (const html of pages) expect(html).not.toContain(KEY);
    });

    test("refused by Claude, is not kept: the dialog says why, without the key, and the old key stays", async () => {
        const { app, post, proposer } = await withRoom();
        proposer.answerChecks(Err(REFUSED));
        const other = `sk-ant-api03-Zz9${"y".repeat(84)}k0Ok`;
        const res = await post(`/app/rooms/${ROOM}/api-key`, { apiKey: other });
        expect(res.status).toBe(400);
        expect(res.headers.get("HX-Trigger")).toBeNull();
        const html = await res.text();
        expect(html).toContain("Claude refused this API Key. The old one stays.");
        expect(html).not.toContain(other);
        expect(await dialogOf(app)).toContain("sk-ant-api03-R2D…igAA");
    });

    test("pasted empty is refused without asking Claude", async () => {
        const { post, proposer } = await withRoom({}, { apiKey: false });
        const res = await post(`/app/rooms/${ROOM}/api-key`, { apiKey: "  " });
        expect(res.status).toBe(400);
        expect(await res.text()).toContain("Paste an API Key.");
        expect(proposer.checked).toEqual([]);
    });

    test("removed, is gone, and the badge shows again", async () => {
        const { app, post } = await withRoom();
        const res = await post(`/app/rooms/${ROOM}/api-key/remove`);
        expect(res.status).toBe(200);
        expect(res.headers.get("HX-Trigger")).toBe('{"roomChanged":{"target":"body"}}');
        expect(await res.text()).toContain('<span class="no-api-key-text">No API Key</span>');
        expect(await (await app.request(WALL_URL)).text()).toContain(">No API Key</button>");
    });
});

describe("dictating", () => {
    test("queues the Statement as the Modeler named in the cookie, and answers with the Statements", async () => {
        const { db, post } = await withRoom();
        const res = await post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" }, AS("Ben"));
        expect(res.status).toBe(200);
        expect(await res.text()).toContain("a pizza gets ordered");
        expect(db.model(REF)?.state.statements[0]).toMatchObject({ text: "a pizza gets ordered", modeler: "Ben" });
    });

    test("without a name, asks for it in place of the field, and keeps the Statement to send with it", async () => {
        const { db, post } = await withRoom();
        const res = await post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" });
        expect(res.status).toBe(200);
        expect(res.headers.get("HX-Retarget")).toBe("#dictation");
        expect(res.headers.get("HX-Reswap")).toBe("outerHTML");
        const html = await res.text();
        expect(html).toContain('name="modeler"');
        expect(html).toContain('<input type="hidden" name="text" value="a pizza gets ordered"');
        expect(db.model(REF)?.state.statements).toEqual([]);
    });

    test("takes the Statement once a name is given, and keeps the name in a long-lived cookie for every Room", async () => {
        const { db, post } = await withRoom();
        const res = await post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered", modeler: "  Ben " });
        expect(res.status).toBe(200);
        expect(db.model(REF)?.state.statements[0]).toMatchObject({ text: "a pizza gets ordered", modeler: "Ben" });
        const cookie = res.headers.get("Set-Cookie") ?? "";
        expect(cookie).toStartWith("modeler=Ben;");
        expect(cookie).toContain("Path=/app;");
        expect(Number(cookie.match(/Max-Age=(\d+)/)?.[1])).toBeGreaterThanOrEqual(365 * 24 * 60 * 60);
        const html = await res.text();
        expect(html).toContain("a pizza gets ordered");
        expect(html).toMatch(
            /<div id="dictation" hx-swap-oob="true">[\s\S]*you are: <span class="modeler">Ben<\/span>/,
        );
    });

    describe("inside a Component", () => {
        const STATEMENTS = `${MODEL_URL}/statements`;
        const PAGE = `http://localhost${MODEL_URL}`;
        const INSIDE = { "HX-Current-URL": `${PAGE}?view=time&inside=cart&kind=component` };
        const text = "it has a delivery address";

        async function withComponent() {
            const setup = await withRoom();
            setup.db.writeBehindTheBack(REF, (s) => ({
                ...s,
                model: applyChanges(s.model, [
                    { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
                    { op: "add_element", id: "order", kind: "component", label: "Order" },
                ]),
            }));
            const places = () => setup.db.model(REF)?.state.statements.map((s) => s.inside);
            return { ...setup, places };
        }

        test("the Statement remembers it; in a View, or with a field panel open there, it doesn't", async () => {
            const { post, places } = await withComponent();
            await post(STATEMENTS, { text }, { ...AS("Ann"), ...INSIDE });
            const view = { "HX-Current-URL": `${PAGE}?view=responsibility` };
            await post(STATEMENTS, { text }, { ...AS("Ann"), ...view });
            await post(STATEMENTS, { text }, { ...AS("Ann"), ...view, "Open-Element": "cart" });
            expect(places()).toEqual(["cart", null, null]);
        });

        test("the field asking for a name keeps the place, though the Modeler navigates on meanwhile", async () => {
            const { post, places } = await withComponent();
            const asked = await (await post(STATEMENTS, { text }, { ...HTMX, ...INSIDE })).text();
            expect(asked).toContain('<input type="hidden" name="inside" value="cart"');

            const elsewhere = { ...HTMX, "HX-Current-URL": `${PAGE}?view=time&inside=order` };
            const refused = await (await post(STATEMENTS, { text, inside: "cart", modeler: " " }, elsewhere)).text();
            expect(refused).toContain('<input type="hidden" name="inside" value="cart"');

            await post(STATEMENTS, { text, inside: "cart", modeler: "Ben" }, elsewhere);
            await post(STATEMENTS, { text, inside: "", modeler: "Ben" }, elsewhere);
            expect(places()).toEqual(["cart", null]);
        });

        test("a place that the Model doesn't have counts as a View", async () => {
            const { post, places } = await withComponent();
            await post(STATEMENTS, { text, inside: "<script>", modeler: "Ben" });
            await post(STATEMENTS, { text }, { ...AS("Ann"), "HX-Current-URL": `${PAGE}?view=time&inside=gone` });
            expect(places()).toEqual([null, null]);
        });
    });

    test("keeps a name of any letters in the cookie", async () => {
        const { app, post } = await withRoom();
        const res = await post(`${MODEL_URL}/statements`, { text: "x", modeler: "Jürgen; Ö" });
        const cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
        const page = await (await app.request(MODEL_URL, { headers: { Cookie: cookie } })).text();
        expect(page).toContain('you are: <span class="modeler">Jürgen; Ö</span>');
    });

    test("refuses an empty or too long name, asks again saying why, and takes no Statement", async () => {
        const { db, post } = await withRoom();
        for (const [modeler, why] of [
            ["  ", "Give yourself a name."],
            ["x".repeat(41), "at most 40 characters"],
        ] as const) {
            const res = await post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered", modeler });
            expect(res.status).toBe(400);
            expect(res.headers.get("HX-Retarget")).toBe("#dictation");
            expect(res.headers.get("Set-Cookie")).toBeNull();
            const html = await res.text();
            expect(html).toContain(why);
            expect(html).toContain('<input type="hidden" name="text" value="a pizza gets ordered"');
        }
        expect(db.model(REF)?.state.statements).toEqual([]);
    });

    test("treats a cookie with an invalid name as no name", async () => {
        const { post } = await withRoom();
        const res = await post(`${MODEL_URL}/statements`, { text: "x" }, AS("x".repeat(41)));
        expect(res.headers.get("HX-Retarget")).toBe("#dictation");
    });

    test("works for two browsers with the same name", async () => {
        const { db, post } = await withRoom();
        expect((await post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" }, AS("Ben"))).status).toBe(200);
        expect((await post(`${MODEL_URL}/statements`, { text: "it gets baked" }, AS("Ben"))).status).toBe(200);
        expect(db.model(REF)?.state.statements.map((s) => [s.text, s.modeler])).toEqual([
            ["a pizza gets ordered", "Ben"],
            ["it gets baked", "Ben"],
        ]);
    });

    test("doesn't ask for a name when there is no Statement", async () => {
        const { post } = await withRoom();
        const res = await post(`${MODEL_URL}/statements`, { text: "  " });
        expect(res.status).toBe(200);
        expect(res.headers.get("HX-Retarget")).toBeNull();
    });

    test("when another write kept coming first, asks the Modeler to try again in the status line", async () => {
        const { post } = await withRoom({
            models: { dictate: () => Err({ kind: "versionConflict" as const }).toAsyncResult() },
        });
        const res = await post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" }, AS("Ann"));
        expect(res.status).toBe(409);
        expect(res.headers.get("HX-Retarget")).toBe("#status-line");
        expect(await res.text()).toContain("try again");
    });
});

describe("a Modeler's name", () => {
    test("shows on the Model page, which asks for none when there is none", async () => {
        const { app } = await withRoom();
        expect(await (await app.request(MODEL_URL, { headers: { Cookie: "modeler=Ben" } })).text()).toContain(
            'you are: <span class="modeler">Ben</span>',
        );
        const without = await (await app.request(MODEL_URL)).text();
        expect(without).not.toContain("you are:");
        expect(without).not.toContain('name="modeler"');
    });

    test("is offered to edit by ✎", async () => {
        const { app } = await withRoom();
        const res = await app.request(`${MODEL_URL}/modeler`, { headers: AS("Ben") });
        expect(res.status).toBe(200);
        expect(await res.text()).toMatch(/<input [^>]*name="modeler"[^>]*value="Ben"/);
    });

    test("changes without a Statement; Statements already dictated keep the name they had", async () => {
        const { db, post } = await withRoom();
        await post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" }, AS("Ben"));
        const res = await post(`${MODEL_URL}/statements`, { text: "", modeler: "Cy" }, AS("Ben"));
        expect(res.status).toBe(200);
        expect(res.headers.get("Set-Cookie")).toStartWith("modeler=Cy;");
        expect(await res.text()).toContain('you are: <span class="modeler">Cy</span>');
        expect(db.model(REF)?.state.statements.map((s) => s.modeler)).toEqual(["Ben"]);
    });
});

describe("a failed Statement, Undo and Download", () => {
    async function withFailed() {
        const setup = await withRoom();
        setup.db.writeBehindTheBack(REF, (s) =>
            fail(startProcessing(submit(s, { id: "a", text: "a", modeler: "Ann" }), "a"), "a", {
                kind: "statement",
                reason: "boom",
            }),
        );
        return setup;
    }

    test("Retry queues it again", async () => {
        const { db, post } = await withFailed();
        expect((await post(`${MODEL_URL}/statements/a/retry`)).status).toBe(200);
        expect(db.model(REF)?.state.statements[0]?.status).toBe("pending");
    });

    test("Remove takes it out", async () => {
        const { db, post } = await withFailed();
        expect((await post(`${MODEL_URL}/statements/a/remove`)).status).toBe(200);
        expect(db.model(REF)?.state.statements).toEqual([]);
    });

    test("Undo takes back the last processed Statement", async () => {
        const { db, models, post } = await withRoom();
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        expect((await post(`${MODEL_URL}/undo`)).status).toBe(200);
        expect(db.model(REF)?.state.statements).toEqual([]);
    });

    test("Remove Hot Spot takes that of an Agent Question out of the Model, and the question stays", async () => {
        const { db, models, post } = await withRoom();
        const agent = { id: "a1", name: "Ann's Claude" };
        const mayEnter = () => Ok.EMPTY.toAsyncResult();
        (await models.ask(REF, { agent, text: "Who pays?", element: null }, mayEnter)).unwrap();
        for (const question of ["2", "x"]) {
            expect((await post(`${MODEL_URL}/agent-questions/${question}/remove`)).status).toBe(200);
            expect(db.model(REF)?.state.model.elements).toHaveLength(1);
        }
        const res = await post(`${MODEL_URL}/agent-questions/1/remove`);
        expect(res.status).toBe(200);
        expect(await res.text()).toContain("Who pays?");
        expect(db.model(REF)?.state.model.elements).toEqual([]);
    });

    test("Download gives the open View's .puml as a file, and inline for Copy", async () => {
        const { app } = await withRoom();
        const res = await app.request(`${MODEL_URL}/download?view=time`);
        expect(res.headers.get("Content-Disposition")).toStartWith("attachment;");
        expect(await res.text()).toContain("@startuml");
        const inline = await app.request(`${MODEL_URL}/download?view=time&inline`);
        expect(inline.headers.get("Content-Disposition")).toBe("inline");
    });
});

describe("typing a Model's Title", () => {
    const typed = async (res: Response | Promise<Response>) =>
        (await (await res).text()).match(/<input id="model-title"[^>]*>/)?.[0] ?? "";

    test("sets it, and every page and the Wall show it", async () => {
        const { app, post, db } = await withRoom();
        const res = await post(`${MODEL_URL}/title`, { title: "  Pizza Delivery " });
        expect(res.status).toBe(200);
        expect(await typed(res)).toContain('value="Pizza Delivery"');
        expect(db.model(REF)?.state.model.title).toBe("Pizza Delivery");
        expect(await typed(app.request(`${MODEL_URL}/statements`))).toContain('value="Pizza Delivery"');
        expect(await (await app.request(WALL_URL)).text()).toContain(">Pizza Delivery</a>");
        const download = await app.request(`${MODEL_URL}/download`);
        expect(download.headers.get("Content-Disposition")).toContain('filename="pizza-delivery.puml"');
    });

    test("clears it with an empty one", async () => {
        const { post, db } = await withRoom();
        await post(`${MODEL_URL}/title`, { title: "Pizza Delivery" });
        expect(await typed(post(`${MODEL_URL}/title`, { title: " " }))).toContain('value=""');
        expect(db.model(REF)?.state.model.title).toBeNull();
    });

    test("of an unknown Model is not found", async () => {
        const { post } = await withRoom();
        expect((await post(`/app/rooms/${ROOM}/models/9/title`, { title: "x" })).status).toBe(404);
    });
});

describe("exporting Models as a Script", () => {
    /** The Room with Model 1 after one Statement, and a second Model with nothing in it. */
    async function withScript() {
        const { app, db, post } = await withRoom();
        await post(`${WALL_URL}/models`, {}, {});
        db.writeBehindTheBack({ room: ROOM, model: 1 }, (state) => {
            const queued = submit(state, { id: "s1", text: "a pizza is ordered", modeler: "Ann" });
            const model = applyChanges(state.model, [{ op: "set_title", title: "Order" }]);
            return complete(queued, "s1", model, "Added it");
        });
        const takeOff = (model: number) => post(`/app/rooms/${ROOM}/models/${model}/take-off`);
        return { app, takeOff };
    }

    test("downloads one Markdown file, and gives the same text inline for Copy", async () => {
        const { app } = await withScript();
        const res = await app.request(`${MODEL_URL}/script?model=1`);
        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
        expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="order.script.md"');
        const text = await res.text();
        expect(text).toContain("1. a pizza is ordered (Ann)\n   → Added it\n");
        const inline = await app.request(`${MODEL_URL}/script?model=1&inline`);
        expect(inline.headers.get("Content-Disposition")).toBe("inline");
        expect(await inline.text()).toBe(text);
    });

    test("is not found for a Model that isn't in the Room or is taken off, or without a choice", async () => {
        const { app, takeOff } = await withScript();
        const status = async (query: string) => (await app.request(`${MODEL_URL}/script${query}`)).status;
        for (const query of ["", "?model=2", "?model=1&model=9", "?model=1&model=x"]) {
            expect(await status(query)).toBe(404);
        }
        await takeOff(2);
        expect(await status("?model=1&model=2")).toBe(404);
        expect(await status("?model=1")).toBe(200);
    });

    test("its dialog ticks the open Model at first, and then only what is chosen", async () => {
        const { app, takeOff } = await withScript();
        const dialog = async (query = "") => (await app.request(`${MODEL_URL}/script-dialog${query}`)).text();
        const ticked = (html: string) => [...html.matchAll(/name="model" value="(\d+)" checked/g)].map((m) => m[1]);
        expect(ticked(await dialog())).toEqual(["1"]);
        expect(ticked(await dialog("?chosen=yes"))).toEqual([]);
        expect(ticked(await dialog("?chosen=yes&model=1&model=2"))).toEqual(["1", "2"]);
        await takeOff(1);
        const now = await dialog("?chosen=yes&model=1&model=2");
        expect(ticked(now)).toEqual(["2"]);
        expect(now).toContain("“Order” is taken off its Wall");
        expect((await app.request(`/app/rooms/${ROOM}/models/9/script-dialog`)).status).toBe(404);
    });
});

describe("exporting a Model as a PDF", () => {
    const pdfOf = async (app: Awaited<ReturnType<typeof withRoom>>["app"]) => {
        const res = await app.request(`${MODEL_URL}/pdf`, { headers: HTMX });
        return { res, status: res.status, text: await res.text() };
    };

    test("Download gives it as a file called after the Model, from the stored drawings, also when it is taken off", async () => {
        const { app, post, forbidRendering } = await withDrawing();
        forbidRendering();
        const { res, status, text } = await pdfOf(app);
        expect(status).toBe(200);
        expect(res.headers.get("Content-Type")).toBe("application/pdf");
        expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="event-storming.pdf"');
        expect(JSON.parse(text).entries).toHaveLength(1);
        await post(`${MODEL_URL}/take-off`);
        expect((await pdfOf(app)).status).toBe(200);
    });

    test("says which View is still being drawn, and which could not be drawn", async () => {
        const { app, db, models } = await withRoom();
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        const waiting = await pdfOf(app);
        expect(waiting.status).toBe(409);
        expect(waiting.res.headers.get("Content-Type")).toStartWith("text/plain");
        expect(waiting.text).toBe("The Time-based View is still being drawn. Try again in a moment.");
        await db.transactions.run(({ drawings }) =>
            Ok.EMPTY.toAsyncResult().map(() => drawings.save(REF, "time", 99, { error: "PlantUML server: timeout" })),
        );
        const failed = await pdfOf(app);
        expect(failed.status).toBe(409);
        expect(failed.text).toBe(
            "The last attempt to draw the Time-based View failed, so there is no PDF. If the Model just changed, try again in a moment.",
        );
    });

    test("gives none from a drawing that is older than the Model", async () => {
        const { app, db } = await withDrawing();
        db.writeBehindTheBack(REF, (s) => ({
            ...s,
            model: applyChanges(s.model, [{ op: "set_title", title: "New" }]),
        }));
        expect(await pdfOf(app)).toMatchObject({
            status: 409,
            text: "The Time-based View is still being drawn. Try again in a moment.",
        });
    });

    test("says what of a drawing can't be in a PDF", async () => {
        const message = "The Time-based View contains <image>, which Dictastorm can't put into a PDF.";
        const { app } = await withDrawing({ pdfNotWritten: { kind: "pdfNotWritten", message } });
        expect(await pdfOf(app)).toMatchObject({ status: 409, text: message });
    });

    test("of an empty or an unknown Model is a 404", async () => {
        const { app } = await withRoom();
        expect((await pdfOf(app)).status).toBe(404);
        expect((await app.request(`/app/rooms/${ROOM}/models/9/pdf`)).status).toBe(404);
    });
});

describe("exporting a Model as a Blueprint", () => {
    test("Download gives it as a JSON file called after the Model, and Copy the same text inline", async () => {
        const { app, models } = await withRoom();
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);

        const res = await app.request(`${MODEL_URL}/blueprint`);
        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toStartWith("application/json");
        expect(res.headers.get("Content-Disposition")).toBe('attachment; filename="event-storming.blueprint.json"');
        const text = await res.text();
        expect(JSON.parse(text).models[0].eventStorming.domainEvents[0].name).toBe("Pizza Ordered");

        const inline = await app.request(`${MODEL_URL}/blueprint?inline`);
        expect(inline.headers.get("Content-Disposition")).toBe("inline");
        expect(await inline.text()).toBe(text);
    });

    test("of an unknown Model is a 404", async () => {
        const { app } = await withRoom();
        expect((await app.request(`/app/rooms/${ROOM}/models/9/blueprint`)).status).toBe(404);
    });

    test("of a choice in the dialog without a tick is a 404, not the Blueprint of the open Model", async () => {
        const { app } = await withRoom();
        const chosen = async (query: string) =>
            (await app.request(`${MODEL_URL}/blueprint?chosen=yes&${query}`)).status;
        expect(await chosen("archetype=CLI")).toBe(404);
        expect(await chosen("context=1")).toBe(404);
        expect(await chosen("context=1&archetype=CLI")).toBe(200);
    });

    /** The Room with its Models 1 and 3 in the "Default context", and Model 2 in the Bounded Context 2. */
    async function withTwoContexts() {
        const set = await withRoom();
        for (let i = 0; i < 2; i++) await set.post(`${WALL_URL}/models`, {}, {});
        await set.post(`/app/rooms/${ROOM}/bounded-contexts`, { name: "Warehouse" });
        await set.post(`/app/rooms/${ROOM}/models/2/bounded-context`, { boundedContext: "2" });
        expect(set.db.model({ room: ROOM, model: 2 })!.boundedContext).toBe(2);
        return set;
    }

    test("of several Bounded Contexts is one file, whatever the order in the query, and only of this Room", async () => {
        const { app } = await withTwoContexts();
        const text = async (query: string) => (await app.request(`${MODEL_URL}/blueprint?${query}`)).text();
        const models = async (query: string) => JSON.parse(await text(query)).models.map((m: { id: string }) => m.id);
        expect(await models("context=2&context=1")).toEqual(["m1", "m2", "m3"]);
        expect(await text("context=2&context=1")).toBe(await text("context=1&context=2"));
        expect(await models("context=2")).toEqual(["m2"]);
        // An old link names Models. Each stands for its whole Bounded Context.
        expect(await text("model=3")).toBe(await text("context=1"));
        expect(await text("model=2&model=1")).toBe(await text("context=1&context=2"));
        expect(await text("")).toBe(await text("context=1"));
        for (const other of ["3", "x", "-1", "", "ZbCdEfGhIjKlMnOpQr-_09%2F1", "..%2F1"]) {
            expect((await app.request(`${MODEL_URL}/blueprint?context=1&context=${other}`)).status).toBe(404);
            if (other === "3") continue;
            expect((await app.request(`${MODEL_URL}/blueprint?model=1&model=${other}`)).status).toBe(404);
        }
    });

    test("has the Platform Layers that the query names, and the one for a web application if it names none", async () => {
        const { app } = await withRoom();
        const archetypes = async (query: string) => {
            const { platforms } = await (await app.request(`${MODEL_URL}/blueprint${query}`)).json();
            return platforms.map((p: { archetype: string }) => p.archetype);
        };
        expect(await archetypes("")).toEqual(["web application"]);
        expect(await archetypes("?archetype=CLI")).toEqual(["CLI"]);
        // As a form sends it.
        expect(await archetypes("?archetype=CLI&archetype=web+application")).toEqual(["web application", "CLI"]);
        for (const unknown of ["?archetype=", "?archetype=cli", "?archetype=CLI&archetype=mainframe"]) {
            expect((await app.request(`${MODEL_URL}/blueprint${unknown}`)).status).toBe(404);
        }
    });

    test("that is strict is refused with the reasons", async () => {
        const { app, models } = await withRoom();
        await models.dictate(REF, "a pizza gets ordered", "Ann");
        await models.processModel(REF);
        const res = await app.request(`${MODEL_URL}/blueprint?model=1&strict=on`);
        expect(res.status).toBe(409);
        expect(await res.text()).toContain("Model 1: Domain Event “Pizza Ordered”: origin undecided");
    });

    test("starts in the dialog with the Bounded Context of the open Model ticked and strict off, and shows what is ticked then", async () => {
        const { app } = await withTwoContexts();
        const dialog = async (query = "") => (await app.request(`${MODEL_URL}/export${query}`)).text();
        const opened = await dialog();
        expect(opened).toMatch(/name="context" value="1" checked/);
        expect(opened).not.toMatch(/name="context" value="2" checked/);
        expect(opened).not.toMatch(/name="strict" checked/);
        expect(opened).toContain(`href="${MODEL_URL}/blueprint?context=1&amp;archetype=web%20application"`);
        expect(await dialog("?chosen=yes&context=2&context=1&archetype=CLI&strict=on")).toContain(
            `href="${MODEL_URL}/blueprint?context=1&amp;context=2&amp;archetype=CLI&amp;strict=on"`,
        );
        const nothing = await dialog("?chosen=yes");
        expect(nothing).toContain("Tick at least one Bounded Context.");
        expect(nothing).toContain("Tick at least one archetype.");
        expect((await app.request(`/app/rooms/${ROOM}/models/9/export`)).status).toBe(404);
    });

    test("its schema is served without a Room, at the path every Blueprint names", async () => {
        const { app } = await withRoom();
        const { $schema } = await (await app.request(`${MODEL_URL}/blueprint`)).json();
        const res = await app.request(new URL($schema).pathname);
        expect(res.status).toBe(200);
        expect(res.headers.get("Content-Type")).toStartWith("application/json");
        expect((await res.json()).$id).toBe($schema);
        expect((await app.request("/app/schemas/blueprint/7.json")).status).toBe(404);
    });

    test("the schemas of older versions are still served, for the Blueprints that name them", async () => {
        const { app } = await withRoom();
        for (const version of [1, 2, 3, 4, 5]) {
            const res = await app.request(`/app/schemas/blueprint/${version}.json`);
            expect(res.status).toBe(200);
            const schema = await res.json();
            expect(schema.$id).toBe(`https://dictastorm.de/app/schemas/blueprint/${version}.json`);
            expect(schema.properties.schemaVersion.const).toBe(version);
        }
    });
});

describe("New", () => {
    test("hangs a new, empty Model on the Wall and sends the browser to it; the old Model stays", async () => {
        const { db, post, app } = await withRoom();
        await post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" }, AS("Ann"));

        const res = await post(`/app/rooms/${ROOM}/walls/1/models`, {}, {});

        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe(`/app/rooms/${ROOM}/models/2`);
        expect(db.model({ room: ROOM, model: 2 })?.state.statements).toEqual([]);
        expect(db.model(REF)?.state.statements).toHaveLength(1);
        expect((await app.request(`/app/rooms/${ROOM}/models/2`)).status).toBe(200);
    });
});

describe("taking a Model off its Wall", () => {
    const TAKE_OFF = `${MODEL_URL}/take-off`;
    const HANG_BACK = `${MODEL_URL}/hang-back`;
    const PAINTING = `<a class="title untitled" href="${MODEL_URL}">Untitled</a>`;

    test("answers with the Wall without it, saying so with Undo, and lists it under “Taken off” at the foot", async () => {
        const { post } = await withRoom();
        const res = await post(TAKE_OFF);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toStartWith('<div id="models-on-wall"');
        expect(html).toContain("“Untitled” taken off default.");
        expect(html).toContain(`hx-post="${HANG_BACK}"`);
        expect(html).not.toContain(PAINTING);
        expect(html).toContain('<details class="taken-off"><summary>Taken off (1)</summary>');
    });

    test("leaves its Wall's tab counting one Model less", async () => {
        const { post } = await withRoom();
        const html = await (await post(TAKE_OFF)).text();
        expect(html).toMatch(/<ul id="wall-tabs"[^>]* hx-swap-oob="true"/);
        expect(html).toContain(`aria-current="page">default <span class="count">0</span>`);
    });

    test("Undo hangs it back where it hung, and the “Taken off” list goes away", async () => {
        const { app, post } = await withRoom();
        await post(TAKE_OFF);
        // Undo sends no values, so htmx may send no body at all.
        const html = await (await app.request(HANG_BACK, { method: "POST", headers: HTMX })).text();
        expect(html).toContain(PAINTING);
        expect(html).not.toContain("Taken off");
        expect(html).not.toContain("taken off default");
    });

    test("reaches every browser in the Room, which can hang it back too", async () => {
        const { app, post } = await withRoom();
        const shown = await (await app.request(`${WALL_URL}/models`, { headers: HTMX })).text();
        await post(TAKE_OFF);

        const polled = await app.request(`${WALL_URL}/models?fingerprint=${fingerprintOf(shown)}`, { headers: HTMX });
        expect(polled.status).toBe(200);
        expect(await polled.text()).toContain("Taken off (1)");
        expect(await (await app.request(WALL_URL)).text()).toContain("Taken off (1)");
        expect(await (await post(HANG_BACK)).text()).toContain(PAINTING);
    });

    test("leaves its link working", async () => {
        const { app, post } = await withRoom();
        await post(TAKE_OFF);
        const res = await app.request(MODEL_URL);
        expect(res.status).toBe(200);
        expect(await res.text()).toContain(`href="${WALL_URL}"`);
    });

    test("of an unknown Model gets the plain 404", async () => {
        const { post } = await withRoom();
        expect((await post(`/app/rooms/${ROOM}/models/2/take-off`)).status).toBe(404);
        expect((await post(`/app/rooms/${ROOM}/models/2/hang-back`)).status).toBe(404);
    });
});

describe("anything unknown", () => {
    test("gets the same plain 404", async () => {
        const { app, post } = await withRoom();
        const responses = await Promise.all([
            app.request(`/app/rooms/BbCdEfGhIjKlMnOpQr-_09/models/1`),
            app.request(`/app/rooms/${ROOM}/models/2`),
            app.request(`/app/rooms/${ROOM}/models/1x`),
            app.request(`/app/rooms/${ROOM}/models/0`),
            app.request(`/app/rooms/not-a-room-id/models/1`),
            app.request(`/app/rooms/${ROOM}/models/2/statements`),
            post(`/app/rooms/${ROOM}/models/2/statements`, { text: "x" }),
            post(`/app/rooms/${ROOM}/walls/2/models`, {}, {}),
            post(`/app/rooms/BbCdEfGhIjKlMnOpQr-_09/walls/1/models`, {}, {}),
            app.request("/statements"),
            app.request(`/rooms/${ROOM}`),
            app.request(`/rooms/${ROOM}/walls/1`),
            app.request(`/rooms/${ROOM}/models/1`),
            app.request("/page.js"),
            app.request("/htmx.min.js"),
            post("/rooms", { name: "Pizza Shop" }, {}),
            app.request(`/app/rooms/${ROOM}/walls/2`),
            app.request(`/app/rooms/${ROOM}/walls/2/models`),
            app.request(`/app/rooms/${ROOM}/walls/x`),
            app.request(`/app/rooms/${ROOM}/walls/01`),
            app.request(`/app/rooms/BbCdEfGhIjKlMnOpQr-_09/walls/1`),
            app.request(`/app/rooms/BbCdEfGhIjKlMnOpQr-_09`),
            app.request(`/app/rooms/not-a-room-id`),
            app.request(`/app/rooms/not-a-room-id/walls/1`),
            post(`/app/rooms/BbCdEfGhIjKlMnOpQr-_09/walls`, { name: "Ideas", from: "1" }, {}),
            post(`/app/rooms/not-a-room-id/walls`, { name: "Ideas", from: "1" }, {}),
            post(`/app/rooms/${ROOM}/walls/2/order`, { order: "alphabetic" }),
            app.request(`/app/rooms/BbCdEfGhIjKlMnOpQr-_09/dialog`),
            app.request(`/app/rooms/not-a-room-id/dialog`),
            post(`/app/rooms/BbCdEfGhIjKlMnOpQr-_09/name`, { name: "Pizza Place" }),
            post(`/app/rooms/${ROOM}/walls/2/name`, { name: "Ideas" }),
            post(`/app/rooms/BbCdEfGhIjKlMnOpQr-_09/walls`, { name: "Ideas" }),
            post(`/app/rooms/BbCdEfGhIjKlMnOpQr-_09/api-key`, { apiKey: KEY }),
            post(`/app/rooms/not-a-room-id/api-key`, { apiKey: KEY }),
            post(`/app/rooms/BbCdEfGhIjKlMnOpQr-_09/api-key/remove`),
        ]);
        for (const res of responses) {
            expect(res.status).toBe(404);
            expect(await res.text()).toBe("Not found");
        }
    });
});

describe("when Dictastorm is broken", () => {
    const broken = () =>
        withRoom({ models: { read: () => new AsyncResult(Promise.reject(new Error("connection refused"))) } });

    test("an HTMX request gets the message in the status line", async () => {
        const { app } = await broken();
        const res = await app.request(`${MODEL_URL}/statements`, { headers: HTMX });
        expect(res.status).toBe(500);
        expect(res.headers.get("HX-Retarget")).toBe("#status-line");
        expect(res.headers.get("HX-Reswap")).toBe("innerHTML");
        expect(await res.text()).toContain("Dictastorm can&#39;t reach its database right now.");
    });

    test("the log says which route failed, without the Room's ID", async () => {
        const logged = spyOn(console, "error").mockImplementation(() => {});
        try {
            const { app, post } = await broken();
            await app.request(MODEL_URL);
            await post(`${MODEL_URL}/undo`);
            expect(logged.mock.calls.map(([line]) => line)).toEqual([
                "GET /app/rooms/:room/models/:model failed:",
                "POST /app/rooms/:room/models/:model/undo failed:",
            ]);
            expect(Bun.inspect(logged.mock.calls)).toContain("connection refused");
            expect(Bun.inspect(logged.mock.calls)).not.toContain(ROOM);
        } finally {
            logged.mockRestore();
        }
    });

    test("a full page load gets a plain error page with the same text", async () => {
        const { app } = await broken();
        const res = await app.request(MODEL_URL);
        expect(res.status).toBe(500);
        const html = await res.text();
        expect(html).toStartWith("<!DOCTYPE html>");
        expect(html).toContain(
            "Dictastorm can&#39;t reach its database right now. Your last action may not have been saved; try again in a moment.",
        );
    });
});
