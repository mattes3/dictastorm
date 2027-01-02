// Logging in with everything real but the mail service's network: two web apps, each with connections of its own to
// one Postgres, and a mail service on this computer.

import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { SQL } from "bun";
import { blueprintService } from "../../application/blueprint-service";
import { fakeChangeProposer, fakeDiagramRenderer, fakePdfWriter } from "../../application/fakes";
import { loginService } from "../../application/login-service";
import { modelService } from "../../application/model-service";
import { pdfService } from "../../application/pdf-service";
import type { EventBus } from "../../application/ports";
import { roomService } from "../../application/room-service";
import { scriptService } from "../../application/script-service";
import { testDatabase } from "../postgres/test-database";
import { postgresTransactions } from "../postgres/transactions";
import { smtpMailer } from "../smtp/smtp";
import { testMailService } from "../smtp/test-mail-service";
import { webApp } from "../web/app";
import { type TestBrowser, testBrowser } from "../web/test-browser";
import { betterAuthLogins } from "./better-auth";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const MODEL_URL = `/app/rooms/${ROOM}/models/1`;
const ANN = "ann@example.org";

const NO_EVENTS: EventBus = {
    fireStatementDictated: async () => {},
    fireStatementRetried: async () => {},
    fireStatementRemoved: async () => {},
    fireModelChanged: async () => {},
    fireOriginalChanged: async () => {},
    fireRoomReopened: async () => {},
    forgetRoom: async () => {},
};

let database: Awaited<ReturnType<typeof testDatabase>>;
let mail: Awaited<ReturnType<typeof testMailService>>;
const toClose: (() => Promise<void>)[] = [];
const logged: string[] = [];
const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
    spyOn(console, level).mockImplementation((...line: unknown[]) => void logged.push(Bun.inspect(line))),
);

beforeAll(async () => {
    database = await testDatabase();
    mail = await testMailService();
});
afterAll(async () => {
    for (const close of toClose) await close();
    await mail.stop();
    await database.drop();
    for (const spy of spies) spy.mockRestore();
});

function newProcess() {
    const sql = new SQL(database.url);
    const store = betterAuthLogins({
        databaseUrl: database.url,
        secret: "correct-horse-battery-staple-0005",
        publicUrl: "http://localhost",
        path: "/app",
        connectPath: "/app/connect",
    });
    toClose.push(store.close, () => sql.close());
    const transactions = postgresTransactions(sql, () => NO_EVENTS);
    const changeProposer = fakeChangeProposer([]).proposer;
    const app = webApp({
        models: modelService({
            transactions,
            changeProposer,
            diagramRenderer: fakeDiagramRenderer(),
            newStatementId: () => crypto.randomUUID(),
        }),
        rooms: roomService({ transactions, changeProposer, newRoomId: () => ROOM }),
        blueprints: blueprintService({ transactions }),
        scripts: scriptService({ transactions }),
        pdfs: pdfService({ transactions, pdfWriter: fakePdfWriter() }),
        login: {
            service: loginService({
                logins: store.logins,
                mailer: smtpMailer({ url: mail.url, from: "login@example.org" }),
            }),
        },
        publicUrl: "http://localhost",
    });
    return { app, store };
}

const codeInMail = () => mail.mails.at(-1)?.data.match(/^\d{8}$/m)?.[0] ?? "";
const dictate = (browser: TestBrowser, text: string) =>
    browser.post(`${MODEL_URL}/statements`, { text }, { htmx: true });
const statements = () => database.sql`SELECT * FROM statements ORDER BY text`.then((rows) => [...rows]);

test("a login works in both processes until it is deleted, and only the Statements stay", async () => {
    const [one, two] = [newProcess(), newProcess()];
    const phone = testBrowser(one.app, codeInMail);
    const laptop = testBrowser(two.app, codeInMail);
    await phone.post("/app/rooms", { name: "Pizza Shop" });
    await phone.post(`/app/rooms/${ROOM}/walls/1/models`, {});
    phone.cookies.set("modeler", "Ann");

    expect((await phone.logIn(ANN, MODEL_URL)).headers.get("Location")).toBe(MODEL_URL);
    expect((await laptop.logIn(ANN, MODEL_URL)).headers.get("Location")).toBe(MODEL_URL);
    // The phone's next request goes to the other process.
    const roaming = testBrowser(two.app, codeInMail);
    for (const [name, value] of phone.cookies) roaming.cookies.set(name, value);
    expect((await dictate(roaming, "a pizza gets ordered")).status).toBe(200);
    await laptop.post("/app/login/name", { modeler: "Annie" });
    expect((await dictate(phone, "it gets baked")).status).toBe(200);
    const before = await statements();
    expect(before.map((s) => [s.text, s.modeler])).toEqual([
        ["a pizza gets ordered", "Ann"],
        ["it gets baked", "Annie"],
    ]);

    expect((await laptop.post("/app/login/delete", {})).headers.get("Location")).toBe("/app");

    for (const device of [phone, laptop, roaming]) {
        expect(await (await device.get("/app")).text()).toContain('<a href="/app/login">Log in</a>');
    }
    expect(await statements()).toEqual(before);
    for (const table of ["logins", "login_sessions", "login_accounts", "login_codes", "login_code_mails"]) {
        expect([table, [...(await database.sql.unsafe(`SELECT * FROM ${table}`))]]).toEqual([table, []]);
    }
});

test("who may enter a restricted Room counts at once in the other process", async () => {
    const [one, two] = [newProcess(), newProcess()];
    const [ann, ben] = [testBrowser(one.app, codeInMail), testBrowser(two.app, codeInMail)];
    ann.cookies.set("modeler", "Ann");
    ben.cookies.set("modeler", "Ben");
    await ann.logIn(ANN);
    const dialog = async (browser: TestBrowser) =>
        (await browser.get(`/app/rooms/${ROOM}/dialog`, { htmx: true })).text();
    logged.length = 0;
    await ann.post(`/app/rooms/${ROOM}/restrict`, {}, { htmx: true });
    const link = (await dialog(ann)).match(/data-copy-link="(\/app\/invite\/[^"]*)"/)?.[1] ?? "";

    expect((await ben.get(MODEL_URL)).status).toBe(403);
    expect((await ben.get(link)).status).toBe(401);
    expect((await ben.logIn("ben@example.org", "/app/invite")).headers.get("Location")).toBe("/app/invite");
    expect((await ben.get("/app/invite")).status).toBe(303);
    expect((await ben.get(MODEL_URL)).status).toBe(200);

    const remove = (await dialog(ann)).match(/hx-post="([^"]*)"[^>]*><span[^>]*>Ben/)?.[1] ?? "";
    expect((await ann.post(remove, {}, { htmx: true })).status).toBe(200);
    expect((await ben.get(MODEL_URL)).status).toBe(403);
    expect((await ben.get(link)).status).toBe(404);

    for (const device of [ann, ben]) await device.post("/app/login/delete", {});
    expect([...(await database.sql`SELECT * FROM invitations`)]).toEqual([]);
    expect(logged).toEqual([]);
});

test("when Postgres is gone, the log has neither the email address nor the code", async () => {
    const { app, store } = newProcess();
    const ann = testBrowser(app, codeInMail);
    await ann.post("/app/login", { email: ANN });
    const code = codeInMail();
    await store.close();
    toClose.splice(toClose.indexOf(store.close), 1);
    logged.length = 0;
    expect((await ann.post("/app/login/code", { email: ANN, code })).status).toBe(500);
    expect((await ann.post("/app/login", { email: ANN })).status).toBe(500);
    expect(logged.length).toBe(2);
    for (const line of logged) {
        expect(line).not.toContain(ANN);
        expect(line).not.toContain(code);
    }
});

test("when Postgres refuses the new login, the log has neither the email address nor the code", async () => {
    const { app } = newProcess();
    const eve = testBrowser(app, codeInMail);
    await database.sql`ALTER TABLE logins ADD CONSTRAINT nobody CHECK (email = '')`;
    logged.length = 0;
    expect((await eve.logIn("eve@example.org")).status).toBe(500);
    await database.sql`ALTER TABLE logins DROP CONSTRAINT nobody`;
    expect(logged.length).toBe(1);
    expect(logged.join()).not.toContain("eve@example.org");
    expect(logged.join()).not.toContain(codeInMail());
});
