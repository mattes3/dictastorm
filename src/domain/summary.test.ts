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
        const fields = [{ name: "pizza ID", of: "Add Pizza" }];
        const own = { kind: "stillReferredTo" as const, element: "Pizza", fields, models: ["Kitchen"] };
        expect(withNotes("Removed Pizza", [own], false, "en")).toBe(
            "Removed Pizza. Still referring to “Pizza”: “pizza ID” of “Add Pizza”, “Kitchen”.",
        );
        expect(withNotes("Pizza entfernt", [own], false, "de")).toBe(
            "Pizza entfernt. Darauf verweisen noch („Pizza“): „pizza ID“ von „Add Pizza“, „Kitchen“.",
        );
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

    test("says when an operation creates something new each time", () => {
        const note = { kind: "createsEachTime", command: "Add Pizza", aggregate: "Shopping Cart" } as const;
        expect(withNotes("Added fields", [note], false, "en")).toBe(
            "Added fields. “Add Pizza” creates a new “Shopping Cart” each time.",
        );
        expect(withNotes("Felder ergänzt", [note], false, "de")).toBe(
            "Felder ergänzt. „Add Pizza“ legt jedes Mal neu an: „Shopping Cart“.",
        );
    });

    test("says what a Command lost when it moved", () => {
        const note = { kind: "tiesLost" as const, element: "Place Order", to: ["Checkout", "Reserve"] };
        expect(withNotes("Moved it", [note], false, "en")).toBe(
            "Moved it. “Place Order” moved, so it no longer belongs to “Checkout”, “Reserve”.",
        );
        expect(withNotes("Verschoben", [note], false, "de")).toBe(
            "Verschoben. „Place Order“ ist umgezogen und gehört nicht mehr zu „Checkout“, „Reserve“.",
        );
    });

    test("says of which fields nobody knows the origin any more", () => {
        const note = { kind: "originLost", fields: [{ name: "cost", of: "Order" }] } as const;
        expect(withNotes("Menu comes from Menu Care", [{ ...note, fields: [...note.fields] }], false, "en")).toBe(
            "Menu comes from Menu Care. It is open again where these come from: “cost” of “Order”.",
        );
        expect(withNotes("Verweis", [{ ...note, fields: [...note.fields] }], false, "de")).toBe(
            "Verweis. Wieder offen ist, woher das kommt: „cost“ von „Order“.",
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
