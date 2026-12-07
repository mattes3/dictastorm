import { describe, expect, test } from "bun:test";
import { AsyncResult, Err, Ok } from "ts-results-es";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "../../application/fakes";
import { type ModelService, modelService } from "../../application/model-service";
import { type RoomService, roomService } from "../../application/room-service";
import { fail, startProcessing, submit } from "../../domain/state";
import { webApp } from "./app";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const MODEL_URL = `/rooms/${ROOM}/models/1`;
const HTMX = { "HX-Request": "true" };

function setUp(override: { models?: Partial<ModelService>; rooms?: Partial<RoomService> } = {}) {
    const db = fakeDatabase();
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
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => `s${++ids}`,
        hostApiKey: "sk-host",
    });
    const rooms = roomService({ transactions: db.transactions, newRoomId: () => ROOM });
    const app = webApp({
        models: { ...models, ...override.models },
        rooms: { ...rooms, ...override.rooms },
        diagramRenderer: fakeDiagramRenderer(),
    });
    const post = (path: string, form: Record<string, string> = {}, headers: Record<string, string> = HTMX) =>
        app.request(path, { method: "POST", body: new URLSearchParams(form), headers });
    return { db, models, app, post };
}

/** A set-up with a Room "Pizza Shop" and its Model 1. */
async function withRoom(override: Parameters<typeof setUp>[0] = {}) {
    const setup = setUp(override);
    await setup.post("/rooms", { name: "Pizza Shop" }, {});
    return setup;
}

const REF = { room: ROOM, model: 1 };

describe("the landing page", () => {
    test("offers to start a Room", async () => {
        const { app } = setUp();
        const res = await app.request("/");
        expect(res.status).toBe(200);
        expect(await res.text()).toContain('action="/rooms"');
    });
});

describe("starting a Room", () => {
    test("creates it and sends the browser to its Model 1", async () => {
        const { db, post } = setUp();
        const res = await post("/rooms", { name: " Pizza Shop " }, {});
        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe(MODEL_URL);
        expect(db.room(ROOM)?.name).toBe("Pizza Shop");
    });

    test("without a name shows the landing page again, saying why", async () => {
        const { db, post } = setUp();
        const res = await post("/rooms", { name: "  " }, {});
        expect(res.status).toBe(400);
        expect(await res.text()).toContain("Give the Room a name.");
        expect(db.room(ROOM)).toBeUndefined();
    });
});

describe("the Model page", () => {
    test("is served at the Model's URL, and its requests go there too", async () => {
        const { app } = await withRoom();
        const res = await app.request(MODEL_URL);
        expect(res.status).toBe(200);
        const html = await res.text();
        expect(html).toContain(`hx-post="${MODEL_URL}/statements"`);
        expect(html).toContain(`action="/rooms/${ROOM}/walls/1/models"`);
    });

    test("serves the main area for switching Views", async () => {
        const { app } = await withRoom();
        const res = await app.request(`${MODEL_URL}/main?view=responsibility`, { headers: HTMX });
        expect(await res.text()).toStartWith('<main id="main"');
    });
});

describe("dictating", () => {
    test("queues the Statement, from Modeler Unknown, and answers with the Statements", async () => {
        const { db, post } = await withRoom();
        const res = await post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" });
        expect(res.status).toBe(200);
        expect(await res.text()).toContain("a pizza gets ordered");
        expect(db.model(REF)?.state.statements[0]).toMatchObject({ text: "a pizza gets ordered", modeler: "Unknown" });
    });

    test("when another write kept coming first, asks the Modeler to try again in the status line", async () => {
        const { post } = await withRoom({
            models: { dictate: () => Err({ kind: "versionConflict" as const }).toAsyncResult() },
        });
        const res = await post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" });
        expect(res.status).toBe(409);
        expect(res.headers.get("HX-Retarget")).toBe("#status-line");
        expect(await res.text()).toContain("try again");
    });
});

describe("a failed Statement, Undo and Download", () => {
    async function withFailed() {
        const setup = await withRoom();
        setup.db.writeBehindTheBack(REF, (s) =>
            fail(startProcessing(submit(s, { id: "a", text: "a", modeler: "Ann" }), "a"), "a", "boom"),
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

    test("Download gives the open View's .puml as a file, and inline for Copy .puml", async () => {
        const { app } = await withRoom();
        const res = await app.request(`${MODEL_URL}/download?view=time`);
        expect(res.headers.get("Content-Disposition")).toStartWith("attachment;");
        expect(await res.text()).toContain("@startuml");
        const inline = await app.request(`${MODEL_URL}/download?view=time&inline`);
        expect(inline.headers.get("Content-Disposition")).toBe("inline");
    });
});

describe("New", () => {
    test("hangs a new, empty Model on the Wall and sends the browser to it; the old Model stays", async () => {
        const { db, post, app } = await withRoom();
        await post(`${MODEL_URL}/statements`, { text: "a pizza gets ordered" });

        const res = await post(`/rooms/${ROOM}/walls/1/models`, {}, {});

        expect(res.status).toBe(303);
        expect(res.headers.get("Location")).toBe(`/rooms/${ROOM}/models/2`);
        expect(db.model({ room: ROOM, model: 2 })?.state.statements).toEqual([]);
        expect(db.model(REF)?.state.statements).toHaveLength(1);
        expect((await app.request(`/rooms/${ROOM}/models/2`)).status).toBe(200);
    });
});

describe("anything unknown", () => {
    test("gets the same plain 404", async () => {
        const { app, post } = await withRoom();
        const responses = await Promise.all([
            app.request(`/rooms/BbCdEfGhIjKlMnOpQr-_09/models/1`),
            app.request(`/rooms/${ROOM}/models/2`),
            app.request(`/rooms/${ROOM}/models/1x`),
            app.request(`/rooms/${ROOM}/models/0`),
            app.request(`/rooms/not-a-room-id/models/1`),
            app.request(`/rooms/${ROOM}/models/2/statements`),
            post(`/rooms/${ROOM}/models/2/statements`, { text: "x" }),
            post(`/rooms/${ROOM}/walls/2/models`, {}, {}),
            post(`/rooms/BbCdEfGhIjKlMnOpQr-_09/walls/1/models`, {}, {}),
            app.request("/statements"),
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
