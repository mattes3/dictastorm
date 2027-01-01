import { describe, expect, test } from "bun:test";
import { type Failure, failureForReader, failureMessage, isKeyFailure } from "./failure";

describe("what the status line says about a failure", () => {
    test("no API Key", () => {
        expect(failureMessage({ kind: "noApiKey", deletedAt: null })).toBe(
            "This Room has no API Key. Paste one, and this Model goes on by itself.",
        );
    });

    test("no API Key, because it went unused for 30 days", () => {
        expect(failureMessage({ kind: "noApiKey", deletedAt: new Date(Date.UTC(2026, 11, 8, 3)) })).toBe(
            "This Room's API Key went unused for 30 days and was deleted on December 8, 2026. " +
                "Paste one again, and this Model goes on by itself.",
        );
    });

    test("the API Key refused", () => {
        expect(failureMessage({ kind: "apiKeyRefused", hint: "sk-ant-api03-R2D…igAA" })).toBe(
            "Claude refused the API Key sk-ant-api03-R2D…igAA. Paste a new one, and this Model goes on by itself.",
        );
    });

    test("out of credit", () => {
        expect(failureMessage({ kind: "outOfCredit", tierSpendCap: false })).toBe(
            "The organization behind the API Key can't pay for Claude right now: it reached a spend limit or " +
                "ran out of credit. Raise the limit in the Claude Console and click Retry, or paste another API Key.",
        );
    });

    test("out of credit at the tier's spend cap says when it resumes", () => {
        expect(failureMessage({ kind: "outOfCredit", tierSpendCap: true })).toEndWith(
            "or paste another API Key. Without a change, it resumes on the 1st of the month.",
        );
    });

    test("Claude busy", () => {
        expect(failureMessage({ kind: "claudeBusy" })).toBe("Claude is busy. Try again in a minute.");
    });

    test("the Room closed meanwhile", () => {
        expect(failureMessage({ kind: "roomClosed" })).toBe(
            "The Admin closed this Room while Claude was working on it. Retry or remove it.",
        );
    });

    test("the Statement's own failure gives its reason", () => {
        expect(failureMessage({ kind: "statement", reason: "Claude's answer was cut off" })).toBe(
            "Claude's answer was cut off",
        );
    });
});

describe("a failure a new API Key may cure", () => {
    test("is one of the API Key's own", () => {
        expect(isKeyFailure("noApiKey")).toBe(true);
        expect(isKeyFailure("apiKeyRefused")).toBe(true);
        expect(isKeyFailure("outOfCredit")).toBe(true);
    });

    test("is not Claude being busy, the Room closed meanwhile or the Statement's own", () => {
        expect(isKeyFailure("roomClosed")).toBe(false);
        expect(isKeyFailure("claudeBusy")).toBe(false);
        expect(isKeyFailure("statement")).toBe(false);
    });
});

describe("what a reader is told of a failure", () => {
    test("is what happened, without what to do about it or the hint of the API Key", () => {
        const failures: Failure[] = [
            { kind: "noApiKey", deletedAt: null },
            { kind: "apiKeyRefused", hint: "sk-ant-…igAA" },
            { kind: "outOfCredit", tierSpendCap: true },
            { kind: "claudeBusy" },
            { kind: "roomClosed" },
            { kind: "statement", reason: "There is no such Element." },
        ];
        expect(failures.map((f) => failureForReader(f.kind, failureMessage(f)))).toEqual([
            "This Room has no API Key.",
            "Claude refused the Room's API Key.",
            "The organization behind the API Key can't pay for Claude right now.",
            "Claude is busy.",
            "The Admin closed this Room while Claude was working on it.",
            "There is no such Element.",
        ]);
    });
});
