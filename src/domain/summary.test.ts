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

    test("says what making a Domain Event private does", () => {
        const lost = { kind: "noLongerOutcome", element: "Key Generated" } as const;
        const referred = { kind: "privateButReferredTo" as const, element: "Key Generated", models: ["Audit", "Log"] };
        expect(withNotes("Marked it", [lost, referred], false, "en")).toBe(
            "Marked it. “Key Generated” is private now, so it is no longer an Outcome. " +
                "“Key Generated” is private now, but still referred to in “Audit”, “Log”.",
        );
        expect(withNotes("Markiert", [lost, referred], false, "de")).toBe(
            "Markiert. „Key Generated“ ist jetzt privat und damit kein Outcome mehr. " +
                "„Key Generated“ ist jetzt privat, aber darauf verweisen noch: „Audit“, „Log“.",
        );
    });

    test("says that a Command that moved no longer ends its aggregate", () => {
        const note = { kind: "noLongerEnds", command: "Unregister Agent", aggregate: "Agent" } as const;
        expect(withNotes("Moved it", [note], false, "en")).toBe(
            "Moved it. “Unregister Agent” moved, so it no longer ends “Agent”.",
        );
        expect(withNotes("Verschoben", [note], false, "de")).toBe(
            "Verschoben. „Unregister Agent“ ist umgezogen und beendet nicht mehr: „Agent“.",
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
