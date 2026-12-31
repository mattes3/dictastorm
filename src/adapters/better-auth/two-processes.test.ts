// Logging in with everything real but the mail service's network: two web apps, each with connections of its own to
// one Postgres, and a mail service on this computer.

import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { SQL } from "bun";
import { blueprintService } from "../../application/blueprint-service";
import { fakeChangeProposer, fakeDiagramRenderer } from "../../application/fakes";
import { loginService } from "../../application/login-service";
import { modelService } from "../../application/model-service";
import type { EventBus } from "../../application/ports";
import { roomService } from "../../application/room-service";
import { testDatabase } from "../postgres/test-database";
import { postgresTransactions } from "../postgres/transactions";
import { smtpMailer } from "../smtp/smtp";
import { testMailService } from "../smtp/test-mail-service";
import { webApp } from "../web/app";
import { Browser } from "../web/test-browser";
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
        login: {
            service: loginService({
                logins: store.logins,
                mailer: smtpMailer({ url: mail.url, from: "login@example.org" }),
            }),
            publicUrl: "http://localhost",
        },
    });
    return { app, store };
}

const codeInMail = () => mail.mails.at(-1)?.data.match(/^\d{8}$/m)?.[0] ?? "";
const dictate = (browser: Browser, text: string) => browser.post(`${MODEL_URL}/statements`, { text }, { htmx: true });
const statements = () => database.sql`SELECT * FROM statements ORDER BY text`.then((rows) => [...rows]);

test("a login works in both processes until it is deleted, and only the Statements stay", async () => {
    const [one, two] = [newProcess(), newProcess()];
    const phone = new Browser(one.app, codeInMail);
    const laptop = new Browser(two.app, codeInMail);
    await phone.post("/app/rooms", { name: "Pizza Shop" });
    await phone.post(`/app/rooms/${ROOM}/walls/1/models`, {});
    phone.cookies.set("modeler", "Ann");

    expect((await phone.logIn(ANN, MODEL_URL)).headers.get("Location")).toBe(MODEL_URL);
    expect((await laptop.logIn(ANN, MODEL_URL)).headers.get("Location")).toBe(MODEL_URL);
    // The phone's next request goes to the other process.
    const roaming = new Browser(two.app, codeInMail);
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

test("when Postgres is gone, the log has neither the email address nor the code", async () => {
    const { app, store } = newProcess();
    const ann = new Browser(app, codeInMail);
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
    const eve = new Browser(app, codeInMail);
    await database.sql`ALTER TABLE logins ADD CONSTRAINT nobody CHECK (email = '')`;
    logged.length = 0;
    expect((await eve.logIn("eve@example.org")).status).toBe(500);
    await database.sql`ALTER TABLE logins DROP CONSTRAINT nobody`;
    expect(logged.length).toBe(1);
    expect(logged.join()).not.toContain("eve@example.org");
    expect(logged.join()).not.toContain(codeInMail());
});
