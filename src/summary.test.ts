import { describe, expect, test } from "bun:test";
import { summaryProblem } from "./summary";

describe("summary", () => {
    test("accepts a one-line description of the changes", () => {
        expect(summaryProblem("Renamed the policy to Payment Policy")).toBeNull();
        expect(summaryProblem("Policy umbenannt")).toBeNull();
    });

    test("rejects an empty or placeholder summary", () => {
        for (const s of ["", "   ", "x", "ok", "Added"]) expect(summaryProblem(s)).toMatch(/summary/);
    });
});
