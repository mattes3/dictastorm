import { describe, expect, test } from "bun:test";
import { summaryProblem, withNotes } from "./summary";

describe("summary", () => {
    test("accepts a one-line description of the changes", () => {
        expect(summaryProblem("Renamed the policy to Payment Policy")).toBeNull();
        expect(summaryProblem("Policy umbenannt")).toBeNull();
    });

    test("rejects an empty or placeholder summary", () => {
        for (const s of ["", "   ", "x", "ok", "Added"]) expect(summaryProblem(s)).toMatch(/summary/);
    });
});

describe("what the backend adds to the summary", () => {
    test("follows Claude's words", () => {
        expect(withNotes("Added Cook", [], false, "en")).toBe("Added Cook");
        expect(
            withNotes(
                "Removed Order Placed",
                [{ kind: "stillReferredTo", element: "Order Placed", models: ["Kitchen"] }],
                false,
                "en",
            ),
        ).toBe("Removed Order Placed. Still referring to “Order Placed”: “Kitchen”.");
        expect(
            withNotes(
                "Order Placed comes from Order.",
                [
                    {
                        kind: "droppedForReference",
                        element: "Order Placed",
                        model: "Order",
                        fields: ["size"],
                        links: ["Shop"],
                    },
                ],
                false,
                "en",
            ),
        ).toBe(
            "Order Placed comes from Order. “Order Placed” is now described in “Order”, so here it lost its fields “size” and the Links to “Shop”.",
        );
    });

    test("stands alone when no change did anything, in the dictation language", () => {
        const note = { kind: "changedAtOriginal", element: "Order Placed", model: "Order" } as const;
        expect(withNotes("Renamed Order Placed", [note], true, "fr")).toBe(
            "“Order Placed” stays as it is here: dictate changes to its name or fields in “Order”.",
        );
        expect(withNotes("Umbenannt", [note], true, "de")).toBe(
            "„Order Placed“ bleibt hier, wie es ist: Name und Felder bitte in „Order“ ändern.",
        );
    });
});
