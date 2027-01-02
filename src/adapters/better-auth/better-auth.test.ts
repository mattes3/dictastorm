import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import type { SQL } from "bun";
import { None, Some } from "ts-results-es";
import type { Logins } from "../../application/ports";
import { CODE_MINUTES, CODE_TRIES, CODES_PER_ADDRESS, CODES_PER_INSTALLATION, LOGIN_DAYS } from "../../domain/login";
import { newRoom } from "../../domain/room";
import { invitationRepository, roomRepository, visitRepository } from "../postgres/repositories";
import { testDatabase } from "../postgres/test-database";
import { betterAuthLogins, type LoginStore } from "./better-auth";

const SECRET = "correct-horse-battery-staple-0003";

let sql: SQL;
let url: string;
let drop: () => Promise<void>;
const stores: LoginStore[] = [];
/** Two processes, each with connections of its own. */
let one: Logins;
let two: Logins;

const newProcess = (publicUrl = "http://localhost:3000") => {
    const store = betterAuthLogins({
        databaseUrl: url,
        secret: SECRET,
        publicUrl,
        path: "/app",
        connectPath: "/app/connect",
    });
    stores.push(store);
    return store.logins;
};

/** Everything that was written to the server log. */
const logged: unknown[][] = [];
const spies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
    spyOn(console, level).mockImplementation((...line: unknown[]) => void logged.push(line)),
);

beforeAll(async () => {
    ({ sql, url, drop } = await testDatabase());
    one = newProcess();
    two = newProcess();
});
afterEach(async () => {
    setSystemTime();
    await sql`DELETE FROM login_code_mails`;
});
afterAll(async () => {
    for (const store of stores) await store.close();
    await drop();
    for (const spy of spies) spy.mockRestore();
});

let count = 0;
const newAddress = () => `ann${++count}@example.org`;

/** What a browser sends back of the cookies it was given. */
const sentBack = (cookies: string[]) => cookies.map((cookie) => cookie.split(";")[0]).join("; ");

const codeFor = async (email: string, logins = one) => (await logins.issueCode(email)).unwrap().code;

/** A code of the same form that is not this one. */
const otherThan = (code: string) => (code === "00000000" ? "00000001" : "00000000");

async function logIn(email = newAddress(), logins = one) {
    const { modeler, cookies } = (await logins.logIn(email, await codeFor(email, logins))).unwrap();
    return { modeler, setCookies: cookies, cookies: sentBack(cookies) };
}

const whoIs = async (cookies: string, logins = two) => (await logins.find(cookies)).unwrap().modeler;

/** Whether any row of any table in the database has this text. */
async function databaseHas(text: string) {
    const tables = await sql`SELECT table_schema AS s, table_name AS t FROM information_schema.tables
        WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`;
    for (const { s, t } of tables) {
        const [{ found }] = await sql.unsafe(
            `SELECT EXISTS (SELECT 1 FROM "${s}"."${t}" AS r WHERE strpos(r::text, $1) > 0) AS found`,
            [text],
        );
        if (found) return true;
    }
    return false;
}

const REFUSED = { kind: "codeRefused" } as const;

describe("a login", () => {
    test("made in one process is valid in every other", async () => {
        const email = newAddress();
        const { modeler, cookies } = await logIn(email, one);
        expect(modeler).toEqual({ id: modeler.id, email, name: None });
        expect((await whoIs(cookies, two)).unwrap()).toEqual(modeler);
    });

    test("belongs to the same Modeler on each device, by the email address", async () => {
        const first = await logIn();
        const second = await logIn(first.modeler.email, two);
        expect(second.modeler.id).toBe(first.modeler.id);
        expect(second.cookies).not.toBe(first.cookies);
    });

    test("ends in every process with Log out, and only this one", async () => {
        const { modeler, cookies } = await logIn();
        const otherDevice = await logIn(modeler.email);
        const forgotten = (await one.logOut(cookies)).unwrap();
        expect(forgotten.join()).toContain("Max-Age=0");
        expect(await whoIs(cookies, one)).toEqual(None);
        expect(await whoIs(cookies, two)).toEqual(None);
        expect((await whoIs(otherDevice.cookies, two)).isSome()).toBe(true);
    });

    test("needs a cookie that Dictastorm signed", async () => {
        const { cookies } = await logIn();
        expect(await whoIs("")).toEqual(None);
        expect(await whoIs(`${cookies.slice(0, -8)}AAAAAAA%3D`)).toEqual(None);
    });

    test("ends when the Modeler doesn't come back, and is extended when they do", async () => {
        const { cookies } = await logIn();
        const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);
        setSystemTime(inDays(LOGIN_DAYS - 1));
        const extended = (await two.find(cookies)).unwrap();
        expect(extended.modeler.isSome()).toBe(true);
        expect(extended.cookies.join()).toContain("Max-Age=");
        setSystemTime(inDays(LOGIN_DAYS - 1));
        expect((await whoIs(cookies)).isSome()).toBe(true);
        setSystemTime(inDays(LOGIN_DAYS + 1));
        expect(await whoIs(cookies)).toEqual(None);
    });

    test("is kept in cookies that no script can read, sent only to Dictastorm", async () => {
        const { setCookies } = await logIn();
        expect(setCookies).toHaveLength(1);
        for (const cookie of setCookies) {
            expect(cookie).toContain("; HttpOnly");
            expect(cookie).toContain("; Path=/app;");
            expect(cookie).toContain("; SameSite=Lax");
            expect(cookie).not.toContain("Secure");
        }
    });

    test("is sent over HTTPS only where browsers use HTTPS", async () => {
        const https = newProcess("https://dictastorm.example.org");
        const { setCookies, cookies } = await logIn(newAddress(), https);
        for (const cookie of [...setCookies, ...(await https.logOut(cookies)).unwrap()]) {
            expect(cookie).toContain("; Secure");
            expect(cookie).toContain("; HttpOnly");
        }
    });
});

describe("a login code", () => {
    test("works once, in any process, also for many requests at the same moment", async () => {
        const email = newAddress();
        const code = await codeFor(email, one);
        const tries = await Promise.all(Array.from({ length: 12 }, (_, i) => (i % 2 ? one : two).logIn(email, code)));
        expect(tries.filter((t) => t.isOk())).toHaveLength(1);
        expect((await two.logIn(email, code)).unwrapErr()).toEqual(REFUSED);
    });

    test("works only for the address it was mailed to", async () => {
        const [email, other] = [newAddress(), newAddress()];
        const code = await codeFor(email);
        await codeFor(other);
        expect((await one.logIn(other, code)).unwrapErr()).toEqual(REFUSED);
    });

    test("works only for a limited time", async () => {
        const email = newAddress();
        const code = await codeFor(email);
        setSystemTime(new Date(Date.now() + CODE_MINUTES * 60 * 1000 + 1000));
        expect((await two.logIn(email, code)).unwrapErr()).toEqual(REFUSED);
    });

    test("still works after fewer wrong tries than allowed", async () => {
        const email = newAddress();
        const code = await codeFor(email);
        for (let i = 1; i < CODE_TRIES; i++) await (i % 2 ? one : two).logIn(email, otherThan(code));
        expect((await two.logIn(email, code)).isOk()).toBe(true);
    });

    test("is worth nothing after the allowed wrong tries, counted across processes", async () => {
        const email = newAddress();
        const code = await codeFor(email);
        for (let i = 0; i < CODE_TRIES; i++) await (i % 2 ? one : two).logIn(email, otherThan(code));
        expect((await one.logIn(email, code)).unwrapErr()).toEqual(REFUSED);
        expect((await two.logIn(email, code)).unwrapErr()).toEqual(REFUSED);
    });

    test("can't be guessed with many requests at the same moment", async () => {
        const email = newAddress();
        const code = await codeFor(email);
        // Each try that compares a code counts, so rounds of parallel ones use it up as well.
        for (let round = 0; round < CODE_TRIES; round++) {
            await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? one : two).logIn(email, otherThan(code))));
        }
        expect((await one.logIn(email, code)).unwrapErr()).toEqual(REFUSED);
    });

    test("ends when a new one is made", async () => {
        const email = newAddress();
        const first = await codeFor(email, one);
        const second = await codeFor(email, two);
        expect((await one.logIn(email, first)).unwrapErr()).toEqual(REFUSED);
        expect((await one.logIn(email, second)).isOk()).toBe(true);
    });

    test("is worth nothing and doesn't count when it is withdrawn", async () => {
        const email = newAddress();
        for (let i = 0; i <= CODES_PER_ADDRESS; i++) {
            const issued = (await one.issueCode(email)).unwrap();
            await two.withdrawCode(issued);
            expect((await one.logIn(email, issued.code)).unwrapErr()).toEqual(REFUSED);
        }
    });

    test("stays valid when another one for the same address, made just before, is withdrawn", async () => {
        const email = newAddress();
        const notMailed = (await one.issueCode(email)).unwrap();
        const mailed = (await two.issueCode(email)).unwrap();
        // A wrong try is noted with the code, and it stays the same code.
        await one.logIn(email, otherThan(mailed.code));
        await one.withdrawCode(notMailed);
        expect((await one.logIn(email, mailed.code)).isOk()).toBe(true);
    });

    test("and the address are not readable in the database", async () => {
        const email = newAddress();
        const code = await codeFor(email);
        expect(await databaseHas(email)).toBe(false);
        expect(await databaseHas(code)).toBe(false);
    });
});

describe("the limit on login codes", () => {
    test("holds for one address across processes, also at the same moment", async () => {
        const email = newAddress();
        const issued = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? one : two).issueCode(email)));
        expect(issued.filter((i) => i.isOk())).toHaveLength(CODES_PER_ADDRESS);
        expect((await two.issueCode(email)).unwrapErr()).toEqual({ kind: "tooManyCodes" });
        expect((await two.issueCode(newAddress())).isOk()).toBe(true);
    });

    test("lets no request fail that asks for the same address at the same moment, and one code works", async () => {
        for (let round = 0; round < 10; round++) {
            const email = newAddress();
            const issued = await Promise.all([one, two, one].map((logins) => logins.issueCode(email)));
            const works = [];
            for (const { code } of issued.map((i) => i.unwrap())) works.push((await one.logIn(email, code)).isOk());
            expect(works.filter(Boolean)).toHaveLength(1);
        }
    });

    test("leaves the last code valid when it refuses another one", async () => {
        const email = newAddress();
        let code = "";
        for (let i = 0; i < CODES_PER_ADDRESS; i++) code = await codeFor(email);
        expect((await one.issueCode(email)).isErr()).toBe(true);
        expect((await one.logIn(email, code)).isOk()).toBe(true);
    });

    test("is over after an hour", async () => {
        const email = newAddress();
        for (let i = 0; i < CODES_PER_ADDRESS; i++) await codeFor(email);
        setSystemTime(new Date(Date.now() + 60 * 60 * 1000 + 1000));
        expect((await two.issueCode(email)).isOk()).toBe(true);
    });

    test("holds for the whole installation too", async () => {
        await sql`INSERT INTO login_code_mails (address, mailed_at)
            SELECT 'other' || n, now() FROM generate_series(1, ${CODES_PER_INSTALLATION - 1}) AS n`;
        expect((await one.issueCode(newAddress())).isOk()).toBe(true);
        expect((await two.issueCode(newAddress())).unwrapErr()).toEqual({ kind: "tooManyCodes" });
    });
});

describe("the name of a login", () => {
    test("is the same on every device, at once", async () => {
        const here = await logIn();
        const there = await logIn(here.modeler.email, two);
        await one.rename(here.modeler.id, "Ann");
        expect((await whoIs(there.cookies, two)).unwrap().name).toEqual(Some("Ann"));
        await two.rename(here.modeler.id, "Annie");
        expect((await whoIs(here.cookies, one)).unwrap().name).toEqual(Some("Annie"));
    });
});

describe("deleting a login", () => {
    test("erases address and name from the database and logs out every device", async () => {
        const email = newAddress();
        const here = await logIn(email, one);
        const there = await logIn(email, two);
        await one.rename(here.modeler.id, "Zacharias Quill");
        expect(await databaseHas(email)).toBe(true);
        const pending = await codeFor(email);

        await one.erase((await whoIs(here.cookies, one)).unwrap());

        for (const text of [email, "Zacharias Quill", here.modeler.id]) expect(await databaseHas(text)).toBe(false);
        for (const { cookies } of [here, there]) {
            expect(await whoIs(cookies, one)).toEqual(None);
            expect(await whoIs(cookies, two)).toEqual(None);
        }
        expect((await two.logIn(email, pending)).unwrapErr()).toEqual(REFUSED);
    });

    test("erases what refers to it, and leaves other logins alone", async () => {
        const [ann, ben] = [await logIn(), await logIn()];
        await sql`CREATE TABLE belongs (login text NOT NULL REFERENCES logins (id) ON DELETE CASCADE)`;
        await sql`INSERT INTO belongs VALUES (${ann.modeler.id}), (${ben.modeler.id})`;
        await two.erase(ann.modeler);
        expect([...(await sql`SELECT login FROM belongs`)]).toEqual([{ login: ben.modeler.id }]);
        expect((await whoIs(ben.cookies)).isSome()).toBe(true);
    });

    test("erases which Rooms the Modeler visited and is invited to, and nothing of anybody else", async () => {
        const [ann, ben] = [await logIn(), await logIn()];
        const { room, walls, boundedContexts } = newRoom("AbCdEfGhIjKlMnOpQr-_09", "Pizza Shop");
        await roomRepository(sql).create(room, walls, boundedContexts);
        const visits = visitRepository(sql);
        const invitations = invitationRepository(sql);
        for (const { modeler } of [ann, ben]) {
            await visits.record(room, modeler.id, new Date());
            expect((await invitations.invite(room.id, modeler.id, new Date())).unwrap()).toBe(true);
        }
        await two.erase(ann.modeler);
        expect((await visits.ofLogin(ann.modeler.id)).unwrap()).toEqual([]);
        expect((await visits.ofLogin(ben.modeler.id)).unwrap()).toHaveLength(1);
        expect((await invitations.invited(room.id)).unwrap().map((i) => i.login)).toEqual([ben.modeler.id]);
        expect(await databaseHas(ann.modeler.id)).toBe(false);
    });

    test("lets the Modeler start again with a new login", async () => {
        const { modeler } = await logIn();
        await one.erase(modeler);
        expect((await logIn(modeler.email)).modeler.id).not.toBe(modeler.id);
    });
});

test("nothing of all this is in the server log", () => {
    expect(logged).toEqual([]);
});

test("a broken database throws, so that nobody is told that they are logged out", async () => {
    const { cookies } = await logIn();
    const broken = betterAuthLogins({
        databaseUrl: "postgres://nobody:wrong@localhost:1/none",
        secret: SECRET,
        publicUrl: "http://localhost:3000",
        path: "/app",
        connectPath: "/app/connect",
    });
    stores.push(broken);
    await expect((async () => await broken.logins.find(cookies))()).rejects.toThrow();
    await expect((async () => await broken.logins.logOut(cookies))()).rejects.toThrow();
    await expect((async () => await broken.logins.issueCode("ann@example.org"))()).rejects.toThrow();
});
