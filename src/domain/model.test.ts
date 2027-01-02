import { describe, expect, test } from "bun:test";
import {
    applyChanges,
    type Change,
    emptyModel,
    type Model,
    SYSTEM_UNDER_DESIGN_LABEL,
    typeTitle,
    ValidationError,
    withHotSpot,
    withHotSpotsKept,
    withoutHotSpots,
} from "./model";

const apply = (model: Model, changes: Change[], language = "en") => applyChanges(model, changes, { language });

const el = (model: Model, id: string) => model.elements.find((e) => e.id === id);

/** Customer → Book Ticket → Booking Portal → Ticket Booked */
function bookingModel(): Model {
    return apply(emptyModel(), [
        { op: "add_element", id: "customer", kind: "actor", label: "Customer" },
        { op: "add_element", id: "book", kind: "command", label: "Book Ticket" },
        { op: "add_element", id: "portal", kind: "system", label: "Booking Portal" },
        { op: "add_element", id: "booked", kind: "domain_event", label: "Ticket Booked" },
        { op: "add_link", from: "customer", to: "book" },
        { op: "add_link", from: "book", to: "portal" },
        { op: "add_link", from: "portal", to: "booked", command: "book" },
    ]);
}

describe("add element", () => {
    test("adds an Element with its kind, label and no role", () => {
        const m = apply(emptyModel(), [
            { op: "add_element", id: "booked", kind: "domain_event", label: "Ticket Booked" },
        ]);
        expect(m.elements).toEqual([{ id: "booked", kind: "domain_event", label: "Ticket Booked", role: null }]);
    });

    test("can set a role when adding", () => {
        const m = apply(emptyModel(), [
            { op: "add_element", id: "eom", kind: "domain_event", label: "End of Month Reached", role: "trigger" },
        ]);
        expect(el(m, "eom")?.role).toBe("trigger");
    });

    test("rejects a duplicate ID within one change list", () => {
        expect(() =>
            apply(emptyModel(), [
                { op: "add_element", id: "x", kind: "actor", label: "Customer" },
                { op: "add_element", id: "x", kind: "policy", label: "Refund Policy" },
            ]),
        ).toThrow(ValidationError);
    });

    test("rejects an ID that already exists in the Model", () => {
        const m = bookingModel();
        expect(() => apply(m, [{ op: "add_element", id: "book", kind: "actor", label: "Clerk" }])).toThrow(
            /already exists/,
        );
    });

    test("rejects an empty label and an unknown kind", () => {
        expect(() => apply(emptyModel(), [{ op: "add_element", id: "a", kind: "actor", label: "  " }])).toThrow(
            ValidationError,
        );
        expect(() =>
            apply(emptyModel(), [{ op: "add_element", id: "a", kind: "aggregate" as never, label: "Order" }]),
        ).toThrow(ValidationError);
    });

    test("later changes in the same list can refer to new IDs", () => {
        const m = bookingModel();
        expect(m.links).toEqual([{ from: "customer", to: "book" }]);
        expect(el(m, "book")?.handledBy).toBe("portal");
        expect(el(m, "booked")?.resultsFrom).toBe("book");
    });

    test("a Hot Spot can be attached to an Element or free-floating", () => {
        const m = apply(bookingModel(), [
            { op: "add_element", id: "hs1", kind: "hot_spot", label: "Who can cancel?", attachedTo: "booked" },
            { op: "add_element", id: "hs2", kind: "hot_spot", label: "Is this one process?" },
        ]);
        expect(el(m, "hs1")?.attachedTo).toBe("booked");
        expect(el(m, "hs2")?.attachedTo ?? null).toBeNull();
    });

    test("only a Hot Spot can be attached, and only to an existing non-Hot-Spot Element", () => {
        expect(() =>
            apply(bookingModel(), [{ op: "add_element", id: "x", kind: "policy", label: "P", attachedTo: "booked" }]),
        ).toThrow(ValidationError);
        expect(() =>
            apply(bookingModel(), [{ op: "add_element", id: "x", kind: "hot_spot", label: "?", attachedTo: "nope" }]),
        ).toThrow(ValidationError);
        expect(() =>
            apply(bookingModel(), [
                { op: "add_element", id: "h1", kind: "hot_spot", label: "?" },
                { op: "add_element", id: "h2", kind: "hot_spot", label: "??", attachedTo: "h1" },
            ]),
        ).toThrow(ValidationError);
    });
});

describe("rename element", () => {
    test("changes the label", () => {
        const m = apply(bookingModel(), [{ op: "rename_element", id: "booked", label: "Ticket Reserved" }]);
        expect(el(m, "booked")?.label).toBe("Ticket Reserved");
    });

    test("rejects an unknown ID", () => {
        expect(() => apply(bookingModel(), [{ op: "rename_element", id: "nope", label: "X" }])).toThrow(
            ValidationError,
        );
    });
});

describe("remove element", () => {
    test("removes the Element, its Links and the Hot Spots attached to it", () => {
        const m = apply(bookingModel(), [
            { op: "add_element", id: "hs", kind: "hot_spot", label: "Which customer?", attachedTo: "customer" },
            { op: "add_element", id: "free", kind: "hot_spot", label: "Scope?" },
            { op: "remove_element", id: "customer" },
        ]);
        expect(el(m, "customer")).toBeUndefined();
        expect(el(m, "hs")).toBeUndefined();
        expect(el(m, "free")).toBeDefined();
        expect(m.links).toEqual([]);
    });

    test("removing a Command clears the Domain Events' reference to it", () => {
        const m = apply(bookingModel(), [{ op: "remove_element", id: "book" }]);
        expect(el(m, "booked")?.resultsFrom ?? null).toBeNull();
    });

    test("removing a System sends its Commands to the System under Design", () => {
        const m = apply(bookingModel(), [{ op: "remove_element", id: "portal" }]);
        const sud = m.elements.find((e) => e.systemUnderDesign);
        expect(sud?.label).toBe(SYSTEM_UNDER_DESIGN_LABEL);
        expect(el(m, "book")?.handledBy).toBe(sud!.id);
    });

    test("rejects an unknown ID", () => {
        expect(() => apply(bookingModel(), [{ op: "remove_element", id: "nope" }])).toThrow(ValidationError);
    });
});

describe("Link grammar", () => {
    const all = (): Model =>
        apply(emptyModel(), [
            { op: "add_element", id: "a", kind: "actor", label: "Customer" },
            { op: "add_element", id: "c", kind: "command", label: "Book Ticket" },
            { op: "add_element", id: "c2", kind: "command", label: "Send Confirmation" },
            { op: "add_element", id: "s", kind: "system", label: "Booking Portal" },
            { op: "add_element", id: "e", kind: "domain_event", label: "Ticket Booked" },
            { op: "add_element", id: "p", kind: "policy", label: "Confirm Booking" },
            { op: "add_element", id: "r", kind: "read_model", label: "Booking Overview" },
            { op: "add_element", id: "h", kind: "hot_spot", label: "?" },
            { op: "add_link", from: "c", to: "s" },
        ]);

    test.each([
        ["a", "c"],
        ["e", "p"],
        ["p", "c2"],
        ["e", "r"],
        ["r", "a"],
    ])("allows %s → %s", (from, to) => {
        const m = apply(all(), [{ op: "add_link", from, to }]);
        expect(m.links).toContainEqual({ from, to });
    });

    test.each([
        ["c", "e"],
        ["a", "s"],
        ["e", "c"],
        ["p", "e"],
        ["r", "c"],
        ["a", "r"],
        ["h", "e"],
        ["e", "h"],
        ["s", "c"],
    ])("rejects %s → %s", (from, to) => {
        expect(() => apply(all(), [{ op: "add_link", from, to }])).toThrow(ValidationError);
    });

    test("rejects a Link to an unknown Element and a duplicate Link", () => {
        expect(() => apply(all(), [{ op: "add_link", from: "a", to: "nope" }])).toThrow(ValidationError);
        expect(() =>
            apply(all(), [
                { op: "add_link", from: "a", to: "c" },
                { op: "add_link", from: "a", to: "c" },
            ]),
        ).toThrow(ValidationError);
    });

    test("System → Domain Event names the Command the System handled", () => {
        expect(() => apply(all(), [{ op: "add_link", from: "s", to: "e" }])).toThrow(/command/i);
        const m = apply(all(), [{ op: "add_link", from: "s", to: "e", command: "c" }]);
        expect(el(m, "e")?.resultsFrom).toBe("c");
    });

    test("System → Domain Event rejects a Command that goes to another System", () => {
        expect(() =>
            apply(all(), [
                { op: "add_element", id: "s2", kind: "system", label: "Payment Provider" },
                { op: "add_link", from: "s2", to: "e", command: "c" },
            ]),
        ).toThrow(ValidationError);
    });

    test("remove link removes a plain Link", () => {
        const m = apply(all(), [
            { op: "add_link", from: "a", to: "c" },
            { op: "remove_link", from: "a", to: "c" },
        ]);
        expect(m.links).toEqual([]);
        expect(() => apply(all(), [{ op: "remove_link", from: "a", to: "c" }])).toThrow(ValidationError);
    });

    test("remove link System → Domain Event clears where the Domain Event comes from", () => {
        const m = apply(bookingModel(), [{ op: "remove_link", from: "portal", to: "booked" }]);
        expect(el(m, "booked")?.resultsFrom ?? null).toBeNull();
    });
});

describe("one Element per thing", () => {
    test("rejects adding an Element with the label of an existing Element of the same kind", () => {
        expect(() =>
            apply(bookingModel(), [{ op: "add_element", id: "customer-2", kind: "actor", label: " customer " }]),
        ).toThrow(/reuse/);
        expect(() =>
            apply(bookingModel(), [{ op: "add_element", id: "portal-2", kind: "system", label: "Booking Portal" }]),
        ).toThrow(/reuse/);
    });

    test("rejects renaming an Element to the label of another Element of the same kind", () => {
        const m = apply(bookingModel(), [{ op: "add_element", id: "clerk", kind: "actor", label: "Clerk" }]);
        expect(() => apply(m, [{ op: "rename_element", id: "clerk", label: "Customer" }])).toThrow(/reuse/);
        expect(
            apply(m, [{ op: "rename_element", id: "clerk", label: "clerk" }]).elements.find((e) => e.id === "clerk")
                ?.label,
        ).toBe("clerk");
    });

    test("allows the same label for different kinds, and for Hot Spots", () => {
        const m = apply(bookingModel(), [
            { op: "add_element", id: "booked-rm", kind: "read_model", label: "Ticket Booked" },
            { op: "add_element", id: "h1", kind: "hot_spot", label: "Who pays?" },
            { op: "add_element", id: "h2", kind: "hot_spot", label: "Who pays?" },
        ]);
        expect(m.elements).toHaveLength(7);
    });
});

describe("Read Model → Actor names the Command the Actor decides on", () => {
    /** Customer issues Book Ticket and Cancel Ticket; Booking Overview informs them. */
    const decisions = (): Model =>
        apply(bookingModel(), [
            { op: "add_element", id: "cancel", kind: "command", label: "Cancel Ticket" },
            { op: "add_element", id: "overview", kind: "read_model", label: "Booking Overview" },
            { op: "add_link", from: "customer", to: "cancel" },
        ]);

    test("stores the Command with the Link", () => {
        const m = apply(decisions(), [{ op: "add_link", from: "overview", to: "customer", command: "cancel" }]);
        expect(m.links).toContainEqual({ from: "overview", to: "customer", command: "cancel" });
    });

    test("the Command is optional", () => {
        const m = apply(decisions(), [{ op: "add_link", from: "overview", to: "customer", command: null }]);
        expect(m.links).toContainEqual({ from: "overview", to: "customer" });
        expect(m.links.find((l) => l.from === "overview")).not.toHaveProperty("command");
    });

    test("one Read Model can inform several Commands of the same Actor", () => {
        const m = apply(decisions(), [
            { op: "add_link", from: "overview", to: "customer", command: "book" },
            { op: "add_link", from: "overview", to: "customer", command: "cancel" },
        ]);
        expect(m.links.filter((l) => l.from === "overview")).toHaveLength(2);
    });

    test("naming a Command replaces the Link that named none", () => {
        const m = apply(decisions(), [{ op: "add_link", from: "overview", to: "customer", command: null }]);
        const named = apply(m, [{ op: "add_link", from: "overview", to: "customer", command: "cancel" }]);
        expect(named.links.filter((l) => l.from === "overview")).toEqual([
            { from: "overview", to: "customer", command: "cancel" },
        ]);
    });

    test("rejects a Link naming no Command when one naming a Command exists", () => {
        const m = apply(decisions(), [{ op: "add_link", from: "overview", to: "customer", command: "cancel" }]);
        expect(() => apply(m, [{ op: "add_link", from: "overview", to: "customer", command: null }])).toThrow(
            /already informs/,
        );
    });

    test("rejects the same Link with the same Command twice", () => {
        expect(() =>
            apply(decisions(), [
                { op: "add_link", from: "overview", to: "customer", command: "book" },
                { op: "add_link", from: "overview", to: "customer", command: "book" },
            ]),
        ).toThrow(/already exists/);
    });

    test("the Command must be one the Actor issues, possibly linked later in the same list", () => {
        expect(() =>
            apply(decisions(), [
                { op: "add_element", id: "clerk", kind: "actor", label: "Clerk" },
                { op: "add_link", from: "overview", to: "clerk", command: "book" },
            ]),
        ).toThrow(/does not issue/);
        expect(() =>
            apply(decisions(), [{ op: "add_link", from: "overview", to: "customer", command: "booked" }]),
        ).toThrow(/not a Command/);
        const m = apply(decisions(), [
            { op: "add_element", id: "clerk", kind: "actor", label: "Clerk" },
            { op: "add_link", from: "overview", to: "clerk", command: "book" },
            { op: "add_link", from: "clerk", to: "book" },
        ]);
        expect(m.links).toContainEqual({ from: "overview", to: "clerk", command: "book" });
    });

    test("other Links reject a Command", () => {
        expect(() => apply(decisions(), [{ op: "add_link", from: "booked", to: "overview", command: "book" }])).toThrow(
            ValidationError,
        );
    });

    test("remove link with a Command removes only that Link; without one, all of them", () => {
        const both = apply(decisions(), [
            { op: "add_link", from: "overview", to: "customer", command: "book" },
            { op: "add_link", from: "overview", to: "customer", command: "cancel" },
        ]);
        const one = apply(both, [{ op: "remove_link", from: "overview", to: "customer", command: "book" }]);
        expect(one.links.filter((l) => l.from === "overview")).toEqual([
            { from: "overview", to: "customer", command: "cancel" },
        ]);
        const none = apply(both, [{ op: "remove_link", from: "overview", to: "customer" }]);
        expect(none.links.filter((l) => l.from === "overview")).toEqual([]);
    });

    test("removing the Command, or the Actor → Command Link, removes the Links naming it", () => {
        const m = apply(decisions(), [{ op: "add_link", from: "overview", to: "customer", command: "cancel" }]);
        expect(apply(m, [{ op: "remove_element", id: "cancel" }]).links.filter((l) => l.from === "overview")).toEqual(
            [],
        );
        expect(
            apply(m, [{ op: "remove_link", from: "customer", to: "cancel" }]).links.filter(
                (l) => l.from === "overview",
            ),
        ).toEqual([]);
    });
});

describe("a single System per Command", () => {
    test("rejects a second System for a Command", () => {
        expect(() =>
            apply(bookingModel(), [
                { op: "add_element", id: "pay", kind: "system", label: "Payment Provider" },
                { op: "add_link", from: "book", to: "pay" },
            ]),
        ).toThrow(/already goes to/);
    });

    test("allows moving a Command to another System after removing the old Link", () => {
        const m = apply(bookingModel(), [
            { op: "add_element", id: "pay", kind: "system", label: "Payment Provider" },
            { op: "remove_link", from: "book", to: "portal" },
            { op: "add_link", from: "book", to: "pay" },
        ]);
        expect(el(m, "book")?.handledBy).toBe("pay");
    });
});

describe("System under Design", () => {
    test("is not created up front", () => {
        const m = apply(emptyModel(), [{ op: "add_element", id: "a", kind: "actor", label: "Customer" }]);
        expect(m.elements.some((e) => e.kind === "system")).toBe(false);
    });

    test("a Command without a System goes to a placeholder with a Hot Spot asking its name", () => {
        const m = apply(emptyModel(), [{ op: "add_element", id: "c", kind: "command", label: "Book Ticket" }]);
        const sud = m.elements.find((e) => e.systemUnderDesign)!;
        expect(sud.kind).toBe("system");
        expect(sud.label).toBe("System under Design");
        expect(el(m, "c")?.handledBy).toBe(sud.id);
        const question = m.elements.find((e) => e.kind === "hot_spot")!;
        expect(question.attachedTo).toBe(sud.id);
        expect(question.label).toMatch(/called/);
    });

    test("the placeholder's Hot Spot follows the dictation language", () => {
        const m = apply(emptyModel(), [{ op: "add_element", id: "c", kind: "command", label: "Ticket buchen" }], "de");
        expect(m.elements.find((e) => e.kind === "hot_spot")!.label).toMatch(/heißt/);
    });

    test("a second Command goes to the same placeholder", () => {
        const m = apply(emptyModel(), [
            { op: "add_element", id: "c1", kind: "command", label: "Book Ticket" },
            { op: "add_element", id: "c2", kind: "command", label: "Cancel Ticket" },
        ]);
        expect(m.elements.filter((e) => e.kind === "system")).toHaveLength(1);
        expect(el(m, "c1")?.handledBy).toBe(el(m, "c2")!.handledBy!);
    });

    test("Domain Events can result from a Command going to the placeholder", () => {
        const first = apply(emptyModel(), [{ op: "add_element", id: "c", kind: "command", label: "Book Ticket" }]);
        const sudId = first.elements.find((e) => e.systemUnderDesign)!.id;
        const m = apply(first, [
            { op: "add_element", id: "e", kind: "domain_event", label: "Ticket Booked" },
            { op: "add_link", from: sudId, to: "e", command: "c" },
        ]);
        expect(el(m, "e")?.resultsFrom).toBe("c");
    });

    test("renaming it removes the Hot Spot asking its name", () => {
        const first = apply(emptyModel(), [{ op: "add_element", id: "c", kind: "command", label: "Book Ticket" }]);
        const sudId = first.elements.find((e) => e.systemUnderDesign)!.id;
        const m = apply(first, [{ op: "rename_element", id: sudId, label: "Booking Portal" }]);
        expect(el(m, sudId)?.label).toBe("Booking Portal");
        expect(el(m, sudId)?.systemUnderDesign).toBe(true);
        expect(m.elements.some((e) => e.kind === "hot_spot")).toBe(false);
    });

    test("renaming it tolerates Claude removing the Hot Spot itself", () => {
        const first = apply(emptyModel(), [{ op: "add_element", id: "c", kind: "command", label: "Book Ticket" }]);
        const sudId = first.elements.find((e) => e.systemUnderDesign)!.id;
        const hsId = first.elements.find((e) => e.kind === "hot_spot")!.id;
        const m = apply(first, [
            { op: "rename_element", id: sudId, label: "Booking Portal" },
            { op: "remove_element", id: hsId },
        ]);
        expect(m.elements.some((e) => e.kind === "hot_spot")).toBe(false);
    });

    test("can be named before any Command, and then takes Commands without a System", () => {
        const m = apply(emptyModel(), [
            { op: "add_element", id: "bp", kind: "system", label: "Booking Portal", systemUnderDesign: true },
            { op: "add_element", id: "c", kind: "command", label: "Book Ticket" },
        ]);
        expect(el(m, "c")?.handledBy).toBe("bp");
        expect(m.elements.some((e) => e.kind === "hot_spot")).toBe(false);
    });

    test("the placeholder added by Claude also gets the Hot Spot asking its name", () => {
        const m = apply(emptyModel(), [
            { op: "add_element", id: "sud", kind: "system", label: "System under Design", systemUnderDesign: true },
            { op: "add_element", id: "c", kind: "command", label: "Book Ticket" },
            { op: "add_element", id: "e", kind: "domain_event", label: "Ticket Booked" },
            { op: "add_link", from: "sud", to: "e", command: "c" },
        ]);
        expect(el(m, "c")?.handledBy).toBe("sud");
        expect(m.elements.filter((e) => e.kind === "hot_spot").map((e) => e.attachedTo)).toEqual(["sud"]);
    });

    test("there is only one System under Design", () => {
        const first = apply(emptyModel(), [{ op: "add_element", id: "c", kind: "command", label: "Book Ticket" }]);
        expect(() =>
            apply(first, [
                { op: "add_element", id: "bp", kind: "system", label: "Booking Portal", systemUnderDesign: true },
            ]),
        ).toThrow(ValidationError);
    });

    test("only a System can be the System under Design", () => {
        expect(() =>
            apply(emptyModel(), [
                { op: "add_element", id: "a", kind: "actor", label: "Customer", systemUnderDesign: true },
            ]),
        ).toThrow(ValidationError);
    });
});

describe("roles", () => {
    test("set role sets and clears Trigger and Outcome", () => {
        let m = apply(bookingModel(), [{ op: "set_role", id: "booked", role: "outcome" }]);
        expect(el(m, "booked")?.role).toBe("outcome");
        m = apply(m, [{ op: "set_role", id: "booked", role: null }]);
        expect(el(m, "booked")?.role).toBeNull();
    });

    test.each(["domain_event", "read_model"] as const)("a %s can be an Outcome", (kind) => {
        const m = apply(emptyModel(), [{ op: "add_element", id: "x", kind, label: "X", role: "outcome" }]);
        expect(el(m, "x")?.role).toBe("outcome");
    });

    test("a Command sent to a System outside the System under Design can be an Outcome", () => {
        const m = apply(emptyModel(), [
            { op: "add_element", id: "sud", kind: "system", label: "Booking Portal", systemUnderDesign: true },
            { op: "add_element", id: "mailer", kind: "system", label: "Mail Service" },
            { op: "add_element", id: "send", kind: "command", label: "Send Confirmation", role: "outcome" },
            { op: "add_link", from: "send", to: "mailer" },
        ]);
        expect(el(m, "send")?.role).toBe("outcome");
    });

    test("a Command with a Domain Event coming back from it cannot be an Outcome", () => {
        const external = (): Change[] => [
            { op: "add_element", id: "sud", kind: "system", label: "Pizza Online 24", systemUnderDesign: true },
            { op: "add_element", id: "psp", kind: "system", label: "Payment Service Provider" },
            { op: "add_element", id: "pay", kind: "command", label: "Send Payment Request", role: "outcome" },
            { op: "add_link", from: "pay", to: "psp" },
        ];
        const paid: Change[] = [
            { op: "add_element", id: "paid", kind: "domain_event", label: "Invoice Paid" },
            { op: "add_link", from: "psp", to: "paid", command: "pay" },
        ];
        expect(() => apply(emptyModel(), [...external(), ...paid])).toThrow(/comes back/);
        // Also when the Domain Event is added by a later Statement.
        const m = apply(emptyModel(), external());
        expect(() => apply(m, paid)).toThrow(/comes back/);
        // Clearing the role in the same change list resolves it.
        const fixed = apply(m, [...paid, { op: "set_role", id: "pay", role: null }]);
        expect(el(fixed, "pay")?.role).toBeNull();
    });

    test("names every broken Outcome Command at once", () => {
        const m = apply(emptyModel(), [
            { op: "add_element", id: "psp", kind: "system", label: "Payment Service Provider" },
            { op: "add_element", id: "pay", kind: "command", label: "Send Payment Request" },
            { op: "add_element", id: "paid", kind: "domain_event", label: "Invoice Paid" },
            { op: "add_element", id: "download", kind: "command", label: "Download Invoice" },
            { op: "add_link", from: "pay", to: "psp" },
            { op: "add_link", from: "psp", to: "paid", command: "pay" },
        ]);
        // A stored Model may break the rule; the next change list must fix all of it.
        const broken = {
            ...m,
            elements: m.elements.map((e) => (e.kind === "command" ? { ...e, role: "outcome" as const } : e)),
        };
        let error = "";
        try {
            apply(broken, []);
        } catch (e) {
            error = (e as Error).message;
        }
        expect(error).toContain('"pay"');
        expect(error).toContain('"download"');
    });

    test("a Command that stays with the System under Design cannot be an Outcome", () => {
        // Named explicitly …
        expect(() =>
            apply(bookingModel(), [
                { op: "add_element", id: "sud", kind: "system", label: "Ticket Shop", systemUnderDesign: true },
                { op: "remove_link", from: "book", to: "portal" },
                { op: "add_link", from: "book", to: "sud" },
                { op: "set_role", id: "book", role: "outcome" },
            ]),
        ).toThrow(/leave/);
        // … or by default, when no System is named.
        expect(() =>
            apply(emptyModel(), [
                { op: "add_element", id: "x", kind: "command", label: "Download Invoice", role: "outcome" },
            ]),
        ).toThrow(/leave/);
    });

    test("a Domain Event leading only to Outcome Read Models must be an Outcome too", () => {
        // Ticket Booked ends the process: other Systems need it, the Customer needs the Ticket.
        const withTicket = (role: "outcome" | null): Change[] => [
            { op: "add_element", id: "ticket", kind: "read_model", label: "Ticket", role: "outcome" },
            { op: "add_link", from: "booked", to: "ticket" },
            { op: "set_role", id: "booked", role },
        ];
        expect(() => apply(bookingModel(), withTicket(null))).toThrow(/"booked".*Outcome/);
        expect(el(apply(bookingModel(), withTicket("outcome")), "booked")?.role).toBe("outcome");
    });

    test("a Domain Event that also leads into the process need not be an Outcome", () => {
        const m = apply(bookingModel(), [
            { op: "add_element", id: "ticket", kind: "read_model", label: "Ticket", role: "outcome" },
            { op: "add_element", id: "seats", kind: "read_model", label: "Free Seats" },
            { op: "add_link", from: "booked", to: "ticket" },
            { op: "add_link", from: "booked", to: "seats" },
        ]);
        expect(el(m, "booked")?.role).toBeNull();
    });

    test.each(["actor", "policy", "system", "hot_spot"] as const)("a %s cannot be an Outcome", (kind) => {
        expect(() => apply(emptyModel(), [{ op: "add_element", id: "x", kind, label: "X", role: "outcome" }])).toThrow(
            ValidationError,
        );
    });

    test("a Domain Event can be a Trigger", () => {
        const m = apply(emptyModel(), [
            { op: "add_element", id: "x", kind: "domain_event", label: "End of Month Reached", role: "trigger" },
        ]);
        expect(el(m, "x")?.role).toBe("trigger");
    });

    test.each(["policy", "read_model", "system", "hot_spot"] as const)("a %s cannot be a Trigger", (kind) => {
        expect(() => apply(emptyModel(), [{ op: "add_element", id: "x", kind, label: "X", role: "trigger" }])).toThrow(
            ValidationError,
        );
    });

    test("an Actor and the Command they issue are a Trigger together", () => {
        const m = apply(bookingModel(), [
            { op: "set_role", id: "customer", role: "trigger" },
            { op: "set_role", id: "book", role: "trigger" },
        ]);
        expect(el(m, "customer")?.role).toBe("trigger");
        expect(el(m, "book")?.role).toBe("trigger");
    });

    test("a Trigger Command needs a Trigger Actor, and the other way round", () => {
        expect(() => apply(bookingModel(), [{ op: "set_role", id: "book", role: "trigger" }])).toThrow(/Actor/);
        expect(() => apply(bookingModel(), [{ op: "set_role", id: "customer", role: "trigger" }])).toThrow(/Command/);
    });
});

describe("set title", () => {
    test("sets and clears the Title", () => {
        let m = apply(emptyModel(), [{ op: "set_title", title: "Ticket Booking" }]);
        expect(m.title).toBe("Ticket Booking");
        m = apply(m, [{ op: "set_title", title: "  " }]);
        expect(m.title).toBeNull();
    });
});

describe("the Hot Spot of an Agent Question", () => {
    const model = applyChanges(emptyModel(), [{ op: "add_element", id: "e", kind: "domain_event", label: "Ordered" }]);
    const asked = withHotSpot(model, { id: "q", label: " Who?\n", attachedTo: "e" });
    const hotSpot = { id: "q", kind: "hot_spot" as const, label: " Who?\n", role: null, attachedTo: "e" };

    test("is added with the text exactly as the agent wrote it", () => {
        expect(asked.elements).toEqual([...model.elements, hotSpot]);
        expect(withHotSpot(model, { id: "q", label: "Who?", attachedTo: null }).elements[1]).not.toHaveProperty(
            "attachedTo",
        );
    });

    test("is taken out by its ID, and nothing but a Hot Spot is", () => {
        expect(withoutHotSpots(asked, new Set(["q"]))).toEqual(model);
        expect(withoutHotSpots(asked, new Set(["e", "x"]))).toBe(asked);
    });

    test("is kept in another state of the Model that has its Element and not itself", () => {
        expect(withHotSpotsKept(model, [hotSpot])).toEqual(asked);
        expect(withHotSpotsKept(asked, [{ ...hotSpot, label: "other" }])).toBe(asked);
        expect(withHotSpotsKept(emptyModel(), [hotSpot])).toEqual(emptyModel());
    });
});

describe("typing a Title", () => {
    test("sets it, trimmed, and marks it as typed", () => {
        expect(typeTitle(emptyModel(), "  Ticket Booking ")).toEqual({
            ...emptyModel(),
            title: "Ticket Booking",
            titleTyped: true,
        });
    });

    test("clearing it makes it null and removes the mark", () => {
        const typed = typeTitle(emptyModel(), "Ticket Booking");
        expect(typeTitle(typed, "  ")).toStrictEqual(emptyModel());
    });

    test("the same Title again changes nothing, and is not marked as typed", () => {
        const dictated = apply(emptyModel(), [{ op: "set_title", title: "Ticket Booking" }]);
        expect(typeTitle(dictated, " Ticket Booking ")).toBe(dictated);
        expect(dictated.titleTyped).toBeUndefined();
        const untitled = emptyModel();
        expect(typeTitle(untitled, " ")).toBe(untitled);
    });

    test("a Statement that sets the Title removes the mark, and any other keeps it", () => {
        const typed = typeTitle(emptyModel(), "Ticket Booking");
        const other = apply(typed, [{ op: "add_element", id: "b", kind: "domain_event", label: "Ticket Booked" }]);
        expect(other).toMatchObject({ title: "Ticket Booking", titleTyped: true });
        const dictated = apply(typed, [{ op: "set_title", title: "Booking" }]);
        expect(dictated.title).toBe("Booking");
        expect(dictated).not.toHaveProperty("titleTyped");
    });
});

describe("fields", () => {
    const CART = apply(emptyModel(), [
        { op: "add_element", id: "add", kind: "command", label: "Add Pizza to Shopping Cart" },
        { op: "add_field", id: "p", of: "add", name: "pizza ID", type: "id", identifies: "Pizza" },
        { op: "add_field", id: "q", of: "add", name: "quantity", type: "whole_number" },
        { op: "add_element", id: "order", kind: "command", label: "Place Order" },
    ]);
    const names = (m: Model, id = "add") => el(m, id)!.fields?.map((f) => f.name);

    test("are added together with their Command, in the order dictated", () => {
        expect(el(CART, "add")!.fields).toEqual([
            { id: "p", name: "pizza ID", type: "id", identifies: "Pizza" },
            { id: "q", name: "quantity", type: "whole_number" },
        ]);
        expect(el(CART, "order")!).not.toHaveProperty("fields");
    });

    test("are changed and removed by their ID", () => {
        const m = apply(CART, [
            { op: "change_field", id: "q", name: "amount", type: null },
            { op: "remove_field", id: "p" },
        ]);
        expect(el(m, "add")!.fields).toEqual([{ id: "q", name: "amount", type: null }]);
    });

    test("belong to one Command each, so two Commands may have fields of the same name", () => {
        const m = apply(CART, [{ op: "add_field", id: "q2", of: "order", name: "quantity" }]);
        expect(names(m, "order")).toEqual(["quantity"]);
        expect(() => apply(CART, [{ op: "add_field", id: "q2", of: "add", name: "Quantity" }])).toThrow(
            /already is a field "quantity"/,
        );
    });

    test("have IDs that are unique in the Model", () => {
        expect(() => apply(CART, [{ op: "add_field", id: "q", of: "order", name: "tip" }])).toThrow(
            /field with ID "q" already exists, in "add"/,
        );
        expect(() => apply(CART, [{ op: "add_field", id: " ", of: "order", name: "tip" }])).toThrow(/needs an ID/);
        expect(() => apply(CART, [{ op: "remove_field", id: "x" }])).toThrow(/no field with ID "x"/);
    });

    test.each(["domain_event", "read_model"] as const)("belong to a %s as they do to a Command", (kind) => {
        const m = apply(CART, [
            { op: "add_element", id: "x", kind, label: "Pizza Added" },
            { op: "add_field", id: "q2", of: "x", name: "quantity", type: "whole_number" },
        ]);
        expect(names(m, "x")).toEqual(["quantity"]);
        expect(el(apply(m, [{ op: "set_carries_no_data", id: "x", carriesNoData: true }]), "x")!.fields).toEqual([]);
    });

    test("are for Commands, Domain Events, Read Models and Actors only", () => {
        const m = apply(CART, [{ op: "add_element", id: "p", kind: "policy", label: "Bake Every Pizza" }]);
        const message = /a Policy cannot have fields; allowed: Command, Domain Event, Read Model/;
        expect(() => apply(m, [{ op: "add_field", id: "x", of: "p", name: "x" }])).toThrow(message);
        expect(() => apply(m, [{ op: "set_carries_no_data", id: "p", carriesNoData: true }])).toThrow(message);
        expect(() => apply(m, [{ op: "copy_fields", from: "add", to: "p" }])).toThrow(message);
    });

    describe("of an Actor", () => {
        const KNOWN = apply(CART, [
            { op: "add_element", id: "a", kind: "actor", label: "Customer" },
            { op: "add_field", id: "cid", of: "a", name: "customer ID", type: "id", identifies: "Customer" },
        ]);
        const customerId = { id: "cid", name: "customer ID", type: "id" as const, identifies: "Customer" };

        test("can be described, changed and removed", () => {
            expect(el(KNOWN, "a")!.fields).toEqual([customerId]);
            const renamed = apply(KNOWN, [{ op: "change_field", id: "cid", name: "customer number", type: "text" }]);
            expect(el(renamed, "a")!.fields).toEqual([{ id: "cid", name: "customer number", type: "text" }]);
            expect(el(apply(KNOWN, [{ op: "remove_field", id: "cid" }]), "a")).not.toHaveProperty("fields");
        });

        test("can be groups and lists", () => {
            const m = apply(KNOWN, [
                { op: "add_field", id: "n", of: "a", name: "name", type: "group" },
                { op: "add_field", id: "first", of: "a", parent: "n", name: "first name", type: "text" },
                { op: "add_field", id: "shops", of: "a", name: "shop IDs", type: "id", identifies: "Shop", list: true },
            ]);
            expect(el(m, "a")!.fields!.slice(1)).toEqual([
                { id: "n", name: "name", type: "group", fields: [{ id: "first", name: "first name", type: "text" }] },
                { id: "shops", name: "shop IDs", type: "id", identifies: "Shop", list: true },
            ]);
        });

        test("are never optional, also inside a group, however they got so", () => {
            const message = /of the Actor "Customer" can't be optional.*isn't logged in is an Actor of their own/;
            const optional = { name: "email", type: "text", optional: true } as const;
            expect(() => apply(KNOWN, [{ op: "add_field", id: "x", of: "a", ...optional }])).toThrow(message);
            expect(() => apply(KNOWN, [{ op: "change_field", id: "cid", ...optional }])).toThrow(message);
            expect(() =>
                apply(KNOWN, [
                    { op: "add_field", id: "g", of: "a", name: "contact", type: "group" },
                    { op: "add_field", id: "x", of: "a", parent: "g", ...optional },
                ]),
            ).toThrow(message);
            expect(() =>
                apply(KNOWN, [
                    { op: "add_field", id: "x", of: "add", ...optional },
                    { op: "copy_fields", from: "add", to: "a" },
                ]),
            ).toThrow(message);
        });

        test("needn't be there, so nobody has to say that there are none", () => {
            const message = /an Actor without fields is normal/;
            expect(() => apply(KNOWN, [{ op: "set_carries_no_data", id: "a", carriesNoData: true }])).toThrow(message);
        });
    });

    test("may be groups, each field inside naming its group", () => {
        const m = apply(CART, [
            { op: "add_element", id: "cart", kind: "read_model", label: "Shopping Cart" },
            { op: "add_field", id: "l", of: "cart", name: "lines", type: "group", list: true },
            { op: "add_field", id: "ln", of: "cart", parent: "l", name: "pizza name", type: "text" },
            { op: "add_field", id: "lp", of: "cart", parent: "l", name: "price", type: "text" },
            { op: "change_field", id: "lp", name: "price", type: "amount_of_money" },
        ]);
        expect(el(m, "cart")!.fields).toEqual([
            {
                id: "l",
                name: "lines",
                type: "group",
                list: true,
                fields: [
                    { id: "ln", name: "pizza name", type: "text" },
                    { id: "lp", name: "price", type: "amount_of_money" },
                ],
            },
        ]);
        expect(() => apply(m, [{ op: "add_field", id: "lp", of: "add", name: "price" }])).toThrow(
            /field with ID "lp" already exists, in "cart"/,
        );
        expect(() => apply(m, [{ op: "add_field", id: "x", of: "add", parent: "l", name: "x" }])).toThrow(
            /no field with ID "l"/,
        );
        expect(() => apply(m, [{ op: "add_field", id: "g", of: "cart", parent: "g", name: "g" }])).toThrow(
            /no field with ID "g"/,
        );
        const without = apply(m, [{ op: "remove_field", id: "l" }]);
        expect(el(without, "cart")!).not.toHaveProperty("fields");
        expect(() => apply(without, [{ op: "remove_field", id: "ln" }])).toThrow(/no field with ID "ln"/);
    });

    describe("copied from one Element to another", () => {
        const COPIED = apply(CART, [
            { op: "add_element", id: "added", kind: "domain_event", label: "Pizza Added" },
            { op: "copy_fields", from: "add", to: "added" },
        ]);

        test("are independent of each other", () => {
            expect(el(COPIED, "added")!.fields).toEqual([
                { id: "added.p", name: "pizza ID", type: "id", identifies: "Pizza" },
                { id: "added.q", name: "quantity", type: "whole_number" },
            ]);
            const m = apply(COPIED, [
                { op: "change_field", id: "q", name: "amount", type: "text" },
                { op: "remove_field", id: "p" },
            ]);
            expect(names(m)).toEqual(["amount"]);
            expect(el(m, "added")!.fields).toEqual(el(COPIED, "added")!.fields);
        });

        test("get IDs that no other field has", () => {
            const m = apply(COPIED, [
                { op: "change_field", id: "added.q", name: "number of pizzas", type: "whole_number" },
                { op: "copy_fields", from: "add", to: "added" },
            ]);
            expect(el(m, "added")!.fields!.map((f) => f.id)).toEqual(["added.p", "added.q", "added.q-2"]);
            const both = apply(m, [
                { op: "change_field", id: "added.q-2", name: "amount", type: "whole_number" },
                { op: "change_field", id: "added.p", name: "pizza", type: "text" },
                { op: "add_field", id: "p-2", of: "add", name: "special wishes", type: "text" },
                { op: "copy_fields", from: "add", to: "added" },
            ]);
            const ids = el(both, "added")!.fields!.map((f) => f.id);
            expect(ids).toHaveLength(6);
            expect(new Set(ids).size).toBe(6);
        });

        test("have to be there", () => {
            const copy: Change = { op: "copy_fields", from: "order", to: "add" };
            expect(() => apply(CART, [copy])).toThrow(/"order" has no fields to copy/);
            const noData: Change = { op: "set_carries_no_data", id: "order", carriesNoData: true };
            expect(() => apply(CART, [noData, copy])).toThrow(/"order" has no fields to copy/);
        });
    });

    test("are gone with their Command", () => {
        const m = apply(CART, [
            { op: "remove_element", id: "add" },
            { op: "add_field", id: "q", of: "order", name: "quantity" },
        ]);
        expect(names(m, "order")).toEqual(["quantity"]);
    });

    test("carrying no data differs from having no fields described", () => {
        const none = apply(CART, [{ op: "set_carries_no_data", id: "add", carriesNoData: true }]);
        expect(el(none, "add")!.fields).toEqual([]);
        const unknown = apply(none, [{ op: "set_carries_no_data", id: "add", carriesNoData: false }]);
        expect(el(unknown, "add")!).not.toHaveProperty("fields");
        const removed = apply(CART, [
            { op: "remove_field", id: "p" },
            { op: "remove_field", id: "q" },
        ]);
        expect(el(removed, "add")!).not.toHaveProperty("fields");
    });

    test("that are described stay when the data is said to be unknown", () => {
        const m = apply(CART, [{ op: "set_carries_no_data", id: "add", carriesNoData: false }]);
        expect(names(m)).toEqual(["pizza ID", "quantity"]);
    });

    test("keep the dictation language they were last changed in", () => {
        const renamed = apply(CART, [{ op: "rename_element", id: "order", label: "Bestellen" }], "de");
        expect(renamed.fieldsLanguage).toBe("en");
        expect(apply(renamed, [{ op: "remove_field", id: "q" }], "de").fieldsLanguage).toBe("de");
        expect(apply(renamed, [{ op: "copy_fields", from: "add", to: "order" }], "de").fieldsLanguage).toBe("de");
        expect(apply(emptyModel(), [])).not.toHaveProperty("fieldsLanguage");
    });
});

describe("applying changes", () => {
    test("keeps the dictation language of the last Statement, whatever it changed", () => {
        const started = applyChanges(emptyModel(), [{ op: "set_title", title: "Pizza" }], { language: "de" });
        expect(started.dictationLanguage).toBe("de");
        expect(applyChanges(started, [], { language: "en" }).dictationLanguage).toBe("en");
        expect(applyChanges(started, []).dictationLanguage).toBe("de");
    });

    test("never mutates the Model it was given, so it can serve as an Undo snapshot", () => {
        const before = bookingModel();
        const snapshot = structuredClone(before);
        apply(before, [
            { op: "rename_element", id: "booked", label: "Ticket Reserved" },
            { op: "remove_element", id: "customer" },
            { op: "set_title", title: "Ticket Booking" },
        ]);
        expect(before).toEqual(snapshot);
    });

    test("a failing change list leaves the Model unchanged", () => {
        const before = bookingModel();
        const snapshot = structuredClone(before);
        expect(() =>
            apply(before, [
                { op: "rename_element", id: "booked", label: "Ticket Reserved" },
                { op: "remove_element", id: "nope" },
            ]),
        ).toThrow(ValidationError);
        expect(before).toEqual(snapshot);
    });

    test("the error names the failing change", () => {
        expect(() => apply(bookingModel(), [{ op: "remove_element", id: "nope" }])).toThrow(/change 1/);
    });
});

describe("Components", () => {
    test("a Command can go to a Component, and Domain Events result from it", () => {
        const m = apply(emptyModel(), [
            { op: "add_element", id: "book", kind: "command", label: "Book Ticket" },
            { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
            { op: "add_element", id: "booked", kind: "domain_event", label: "Ticket Booked" },
            { op: "add_link", from: "book", to: "ticket" },
            { op: "add_link", from: "ticket", to: "booked", command: "book" },
        ]);
        expect(el(m, "book")?.handledBy).toBe("ticket");
        expect(el(m, "booked")?.resultsFrom).toBe("book");
        // A Command going to a Component needs no System under Design.
        expect(m.elements.some((e) => e.systemUnderDesign)).toBe(false);
    });

    test("Commands to Systems and Commands to Components live side by side", () => {
        const m = apply(bookingModel(), [
            { op: "add_element", id: "cancel", kind: "command", label: "Cancel Ticket" },
            { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
            { op: "add_link", from: "cancel", to: "ticket" },
        ]);
        expect(el(m, "book")?.handledBy).toBe("portal");
        expect(el(m, "cancel")?.handledBy).toBe("ticket");
    });

    test("a Command goes to exactly one System or Component", () => {
        expect(() =>
            apply(bookingModel(), [
                { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
                { op: "add_link", from: "book", to: "ticket" },
            ]),
        ).toThrow(/already goes to/);
    });

    test("a Component → Domain Event Link names a Command that goes to that Component", () => {
        expect(() =>
            apply(bookingModel(), [
                { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
                { op: "add_element", id: "seat", kind: "component", label: "Seat" },
                { op: "add_link", from: "ticket", to: "booked", command: "book" },
            ]),
        ).toThrow(/goes to/);
    });

    test("the System under Design can be replaced by an unnamed Component", () => {
        const m0 = apply(emptyModel(), [
            { op: "add_element", id: "book", kind: "command", label: "Book Ticket" },
            { op: "add_element", id: "cancel", kind: "command", label: "Cancel Ticket" },
        ]);
        const sud = m0.elements.find((e) => e.systemUnderDesign)!;
        const m = apply(m0, [
            { op: "remove_element", id: sud.id },
            { op: "add_element", id: "comp", kind: "component", label: "Component" },
            { op: "add_link", from: "book", to: "comp" },
            { op: "add_link", from: "cancel", to: "comp" },
        ]);
        expect(m.elements.some((e) => e.systemUnderDesign)).toBe(false);
        expect(m.elements.some((e) => e.asksSystemUnderDesignName)).toBe(false);
        expect(el(m, "book")?.handledBy).toBe("comp");
        expect(el(m, "cancel")?.handledBy).toBe("comp");
    });

    test("removing a Component sends its Commands to the System under Design", () => {
        const m = apply(emptyModel(), [
            { op: "add_element", id: "book", kind: "command", label: "Book Ticket" },
            { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
            { op: "add_link", from: "book", to: "ticket" },
        ]);
        const after = apply(m, [{ op: "remove_element", id: "ticket" }]);
        expect(after.elements.find((e) => e.id === el(after, "book")?.handledBy)?.systemUnderDesign).toBe(true);
    });

    test("remove link Command → Component", () => {
        const m = apply(emptyModel(), [
            { op: "add_element", id: "book", kind: "command", label: "Book Ticket" },
            { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
            { op: "add_link", from: "book", to: "ticket" },
            { op: "remove_link", from: "book", to: "ticket" },
        ]);
        expect(el(m, "book")?.handledBy).not.toBe("ticket");
    });

    test("a Component is part of the System under Design, so a Command to it is never an Outcome", () => {
        expect(() =>
            apply(emptyModel(), [
                { op: "add_element", id: "book", kind: "command", label: "Book Ticket", role: "outcome" },
                { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
                { op: "add_link", from: "book", to: "ticket" },
            ]),
        ).toThrow(/Component/);
    });

    test("a Component cannot have a role or be the System under Design", () => {
        expect(() =>
            apply(emptyModel(), [{ op: "add_element", id: "t", kind: "component", label: "Ticket", role: "trigger" }]),
        ).toThrow(ValidationError);
        expect(() =>
            apply(emptyModel(), [
                { op: "add_element", id: "t", kind: "component", label: "Ticket", systemUnderDesign: true },
            ]),
        ).toThrow(/only a System/);
    });
});
