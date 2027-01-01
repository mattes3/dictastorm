import { describe, expect, test } from "bun:test";
import { None, Ok } from "ts-results-es";
import { adminService } from "../../application/admin-service";
import { blueprintService } from "../../application/blueprint-service";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer, fakePdfWriter } from "../../application/fakes";
import { modelService } from "../../application/model-service";
import { pdfService } from "../../application/pdf-service";
import { roomService } from "../../application/room-service";
import { scriptService } from "../../application/script-service";
import { webApp } from "./app";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const KEY = `sk-ant-api03-R2D${"x".repeat(84)}igAA`;
const CLOSED_AT = new Date(Date.UTC(2026, 11, 8, 10));
const TITLE = { op: "set_title" as const, title: "Order a Calzone" };

/** A server with the Room "Pizza Shop", whose Model 1 has a done Statement, a drawing and a failed Statement. */
async function setUp() {
    const db = fakeDatabase();
    const { transactions } = db;
    let ids = 0;
    const changeProposer = fakeChangeProposer([
        Ok({ summary: "Set the Title", language: "en", changes: [TITLE] }),
    ]).proposer;
    const rooms = roomService({ transactions, changeProposer, newRoomId: () => ROOM });
    const models = modelService({
        transactions,
        changeProposer,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => `s${++ids}`,
    });
    const admin = adminService({ transactions });
    const ref = (await rooms.newModel((await rooms.create("Pizza Shop")).unwrap())).unwrap();
    (await rooms.setApiKey(ROOM, None, KEY)).unwrap();
    (await models.dictate(ref, "the customer orders a calzone", "Ann")).unwrap();
    (await models.processModel(ref)).unwrap();
    (await models.drawModel(ref, { lastAttempt: true })).unwrap();
    const time = { now: CLOSED_AT };
    const app = webApp({
        models,
        rooms,
        blueprints: blueprintService({ transactions }),
        scripts: scriptService({ transactions }),
        pdfs: pdfService({ transactions, pdfWriter: fakePdfWriter() }),
        publicUrl: "http://localhost",
        now: () => time.now,
    });
    const close = async () => (await admin.closeRoom(1, CLOSED_AT)).unwrap();
    /** Every URL and method inside the Room, so that a new one is tested too. */
    const inRoom = app.routes
        .filter((r) => r.path.startsWith("/app/rooms/:room") && r.method !== "ALL")
        .map((r) => ({
            method: r.method,
            path: r.path
                .replace(":room", ROOM)
                .replace(":file", "time.svg")
                .replace(":id", "s1")
                .replaceAll(/:\w+/g, "1"),
        }));
    const request = ({ method, path }: { method: string; path: string }, headers: Record<string, string> = {}) =>
        app.request(path, {
            method,
            headers: { Cookie: "modeler=Ann", ...headers },
            body:
                method === "POST"
                    ? new URLSearchParams({ text: "x", name: "Cinema", order: "newestFirst", apiKey: KEY })
                    : undefined,
        });
    return { app, time, db, admin, ref, close, inRoom, request };
}

describe("every URL of a closed Room", () => {
    test("says that the Admin closed it, when, and when it will be erased, and nothing about the Room", async () => {
        const { db, ref, close, inRoom, request } = await setUp();
        await close();
        const before = [db.room(ROOM), db.model(ref), db.apiKey(ROOM)];
        expect(inRoom.length).toBeGreaterThan(20);
        for (const url of inRoom) {
            const res = await request(url);
            expect([url, res.status]).toEqual([url, 403]);
            const html = await res.text();
            expect(html).toContain("The Admin closed this Room on December 8, 2026.");
            expect(html).toContain("It will be erased on January 8, 2027.");
            expect(html).toContain("The Admin can reopen it until January 7, 2027 at 10:00 AM UTC.");
            for (const secret of ["Pizza Shop", "alzone", "sk-ant", "<svg"]) expect(html).not.toContain(secret);
        }
        expect([db.room(ROOM), db.model(ref), db.apiKey(ROOM)]).toEqual(before);
    });

    test("has an open page load again at its next action or refresh, which then says so", async () => {
        const { close, inRoom, request } = await setUp();
        await close();
        for (const url of inRoom) {
            const res = await request(url, { "HX-Request": "true" });
            expect([url, res.status, res.headers.get("HX-Refresh")]).toEqual([url, 403, "true"]);
        }
    });

    test("says it also for a Wall or a Model that the Room never had", async () => {
        const { app, close } = await setUp();
        await close();
        for (const path of ["walls/9", "models/9"]) {
            expect((await app.request(`/app/rooms/${ROOM}/${path}`)).status).toBe(403);
        }
    });

    test("fits a phone, because a link is often opened there", async () => {
        const { app, close } = await setUp();
        await close();
        const html = await (await app.request(`/app/rooms/${ROOM}`)).text();
        expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1"');
    });

    test("doesn't say that it can be reopened once that is over", async () => {
        const { app, time, close } = await setUp();
        await close();
        time.now = new Date(Date.UTC(2027, 0, 7, 10));
        const html = await (await app.request(`/app/rooms/${ROOM}`)).text();
        expect(html).toContain("It will be erased on January 8, 2027.");
        expect(html).toContain("be reopened any more.");
        expect(html).not.toContain("The Admin can reopen it");
    });

    test("works again after a Reopen", async () => {
        const { app, admin, close } = await setUp();
        await close();
        (await admin.reopenRoom(1, CLOSED_AT)).unwrap();
        expect(await (await app.request(`/app/rooms/${ROOM}/walls/1`)).text()).toContain("Order a Calzone");
    });
});

test("every URL of an erased Room answers not found", async () => {
    const { admin, close, inRoom, request } = await setUp();
    await close();
    (await admin.eraseRoom(1, "Pizza Shop")).unwrap();
    for (const url of inRoom) {
        const res = await request(url);
        expect([url, res.status, await res.text()]).toEqual([url, 404, "Not found"]);
    }
});
