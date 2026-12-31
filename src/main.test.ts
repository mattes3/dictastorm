import { afterEach, describe, expect, test } from "bun:test";
import { main } from "./main";

const NAMES = ["DATABASE_URL", "ADMIN_SECRET", "LOGIN_SECRET", "SMTP_URL", "MAIL_FROM"] as const;
const before = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
afterEach(() => {
    for (const name of NAMES) {
        if (before[name] === undefined) delete process.env[name];
        else process.env[name] = before[name];
    }
});

/** Starts Dictastorm with these settings, and a database that isn't there, so it never gets far. */
const start = (settings: Partial<Record<(typeof NAMES)[number], string>>) => {
    for (const name of NAMES) process.env[name] = settings[name] ?? "";
    process.env.DATABASE_URL = "postgres://nobody:wrong@localhost:1/none";
    return main();
};

describe("starting with login switched on", () => {
    const LOGIN_SECRET = "correct-horse-battery-staple-0004";

    test("but without a mail service stops with a clear message", async () => {
        await expect(start({ LOGIN_SECRET })).rejects.toThrow(
            /LOGIN_SECRET switches login on.*mail service: set SMTP_URL/,
        );
    });

    test("but without a sender stops with a clear message", async () => {
        await expect(start({ LOGIN_SECRET, SMTP_URL: "smtp://localhost" })).rejects.toThrow(/set MAIL_FROM/);
    });

    test("but with a short secret stops with a clear message", async () => {
        await expect(start({ LOGIN_SECRET: "short" })).rejects.toThrow(/LOGIN_SECRET needs at least 32 characters/);
    });
});
