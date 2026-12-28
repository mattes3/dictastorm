import { describe, expect, test } from "bun:test";
import { None, Some } from "ts-results-es";
import { adminSecret, isLoggedIn, isSecret, newLogin } from "./admin-login";

const SECRET = "correct-horse-battery-staple-0001";
const AT = new Date(Date.UTC(2026, 11, 8, 10));
const later = (hours: number, ms = 0) => new Date(AT.getTime() + hours * 3_600_000 + ms);

describe("the Admin's secret", () => {
    test("is none when it is unset or empty", () => {
        expect(adminSecret(undefined).unwrap()).toBe(None);
        expect(adminSecret("").unwrap()).toBe(None);
    });

    test("has at least 32 characters", () => {
        expect(adminSecret("x".repeat(31)).unwrapErr()).toEqual({ kind: "adminSecretTooShort" });
        expect(adminSecret("x".repeat(32)).unwrap()).toEqual(Some("x".repeat(32)));
    });

    test("is recognized only as a whole", () => {
        expect(isSecret(SECRET, SECRET)).toBe(true);
        for (const given of ["", SECRET.slice(0, -1), `${SECRET}x`, SECRET.toUpperCase()]) {
            expect(isSecret(SECRET, given)).toBe(false);
        }
    });
});

describe("a login", () => {
    const login = newLogin(SECRET, AT);

    test("lasts 12 hours", () => {
        expect(isLoggedIn(SECRET, login, AT)).toBe(true);
        expect(isLoggedIn(SECRET, login, later(12, -1))).toBe(true);
        expect(isLoggedIn(SECRET, login, later(12))).toBe(false);
    });

    test("ends when the secret changes", () => {
        expect(isLoggedIn(`${SECRET}-new`, login, AT)).toBe(false);
    });

    test("does not contain the secret", () => {
        expect(login).not.toContain(SECRET);
        expect(login).not.toContain(Buffer.from(SECRET).toString("base64url"));
    });

    test("can't be made up, or made longer", () => {
        const signature = login.split(".")[1];
        for (const forged of [
            "",
            ".",
            "x",
            `${AT.getTime()}`,
            `${AT.getTime()}.`,
            `${later(1).getTime()}.${signature}`,
        ]) {
            expect(isLoggedIn(SECRET, forged, later(1))).toBe(false);
        }
    });
});
