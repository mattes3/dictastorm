import { describe, expect, test } from "bun:test";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { GAP_EXAMPLES } from "./gap-examples";
import { applyChanges, type Change, type Model } from "./model";
import { OFFER_EXAMPLES } from "./offer-examples";
import { pizzaRoomWithDelivery } from "./pizza-models";
import { type RoomModel, resolveReferences } from "./references";
import type { ModelWithStatements } from "./repositories";
import { scriptFileName, scriptOf } from "./script";
import { complete, emptyState, fail, type State, startProcessing, submit } from "./state";
import { AUDIT, SUPPLY, threeModels, withChanges } from "./stock-item-models";
import { diagramPuml, diagramsOf } from "./views";

/** A Statement as dictated, and what Claude made of it. */
interface Said {
    text?: string;
    modeler?: string;
    summary?: string;
    changes?: Change[];
}

/** The State after these Statements were processed one after the other. */
const after = (said: Said[], from: State = emptyState()): State =>
    said.reduce((state, { text = "something", modeler = "Ada", summary = "Did it", changes = [] }) => {
        const id = `s${state.statements.length + 1}`;
        const queued = startProcessing(submit(state, { id, text, modeler }), id);
        return complete(queued, id, applyChanges(state.model, changes), summary);
    }, from);

const inRoom = (
    number: number,
    { model, statements }: State,
    more: Partial<ModelWithStatements> = {},
): ModelWithStatements => ({ number, boundedContext: DEFAULT_CONTEXT, takenOff: false, model, statements, ...more });

const script = (...states: State[]): string => {
    const room = states.map((state, i) => inRoom(i + 1, state));
    return scriptOf(
        room.map((m) => m.number),
        room,
    );
};

/** The names in the line of this kind; none without such a line. */
const names = (text: string, kind: string): string[] =>
    text
        .split("\n")
        .find((line) => line.startsWith(`- **${kind}:** `))
        ?.slice(`- **${kind}:** `.length)
        .split(", ") ?? [];

const add = (kind: Extract<Change, { op: "add_element" }>["kind"], id: string, label: string): Change => ({
    op: "add_element",
    id,
    kind,
    label,
});
const rename = (id: string, label: string): Change => ({ op: "rename_element", id, label });
const title = (title: string): Change => ({ op: "set_title", title });
const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });

describe("a Script", () => {
    test("has the Titles, what it is for, the names and then each Model with its Statements", () => {
        const text = script(
            after([
                {
                    text: "the customer books a ticket",
                    summary: "Added Customer, Book Ticket and Ticket Booked.",
                    changes: [
                        title("Ticket Booking"),
                        add("actor", "a", "Customer"),
                        add("command", "c", "Book Ticket"),
                        add("domain_event", "e", "Ticket Booked"),
                        link("a", "c"),
                    ],
                },
                {
                    text: "call it Seat Booked",
                    modeler: "Ben",
                    summary: "Renamed it.",
                    changes: [rename("e", "Seat Booked")],
                },
            ]),
            after([{ text: "pay", summary: "Added Pay.", changes: [title("Payment"), add("command", "c", "Pay")] }]),
        );
        const [, paragraph] = text.split("\n\n");
        expect(paragraph).toMatch(/^This file .*spell/);
        expect(text.replace(`${paragraph}\n\n`, "")).toBe(`# Ticket Booking, Payment

## Names

- **Titles:** Payment, Ticket Booking
- **Modelers:** Ada, Ben
- **Actors:** Customer
- **Commands:** Book Ticket, Pay
- **Domain Events:** Seat Booked, Ticket Booked
- **Systems:** System under Design
- **Bounded Contexts:** Default context

## Ticket Booking

1. the customer books a ticket (Ada)
   → Added Customer, Book Ticket and Ticket Booked.
2. call it Seat Booked (Ben)
   → Renamed it.

## Payment

1. pay (Ada)
   → Added Pay.
`);
    });

    test("goes from the oldest Model to the newest, whatever was ticked first, and is the same every time", () => {
        const room = [2, 1].map((n) => inRoom(n, after([{ changes: [title(`Model of ${n}`)] }])));
        const text = scriptOf([2, 1], room);
        expect(text).toStartWith("# Model of 1, Model of 2\n");
        expect(scriptOf([1, 2, 2], room.toReversed())).toBe(text);
    });

    test("leaves out what isn't processed, and a Model without any processed Statement", () => {
        const done = after([{ text: "first" }]);
        const failed = fail(submit(done, { id: "f", text: "failing", modeler: "Eve" }), "f", {
            kind: "statement",
            reason: "no",
        });
        const waiting = submit(failed, { id: "w", text: "waiting", modeler: "Eve" });
        const text = script(waiting, submit(emptyState(), { id: "w", text: "waiting", modeler: "Eve" }));
        expect(text).toContain("1. first (Ada)");
        for (const left of ["failing", "waiting", "Eve", "Model 2"]) expect(text).not.toContain(left);
        expect(text).toStartWith("# Model 1\n");
    });

    test("has nothing in it that the dictated text could break", () => {
        const item = (text: string) => script(after([{ text }])).match(/^1\. (.*) \(Ada\)$/m)?.[1];
        expect(item("# not a heading")).toBe("\\# not a heading");
        expect(item("- no list")).toBe("\\- no list");
        expect(item("> no quote")).toBe("\\> no quote");
        expect(item("2. no number")).toBe("2\\. no number");
        expect(item("one\n\n# two")).toBe("one # two");
        expect(item("*a* _b_ `c` [d](e) <b> &amp; ~~f~~ \\")).toBe(
            "\\*a\\* \\_b\\_ \\`c\\` \\[d](e) \\<b> \\&amp; \\~\\~f\\~\\~ \\\\",
        );
        // What breaks nothing stays as it was spoken.
        expect(item("the e-mail of customer_id 3.5 < 4 & more (soon)")).toBe(
            "the e-mail of customer_id 3.5 < 4 & more (soon)",
        );
        const text = script(
            after([
                {
                    modeler: "*Ada*",
                    summary: "Added\n# X",
                    changes: [title("Learn C #"), add("command", "c", "Go\n# *")],
                },
            ]),
        );
        expect(text).toStartWith("# Learn C \\#\n");
        expect(text).toContain("(\\*Ada\\*)\n   → Added # X\n");
        expect(names(text, "Commands")).toEqual(["Go # \\*"]);
    });

    test("is called after its oldest Model", () => {
        const room = [
            inRoom(1, emptyState()),
            inRoom(2, after([{ changes: [title("Kühle Küche")] }])),
            inRoom(3, after([{}])),
        ];
        expect(scriptFileName([3, 2, 1], room)).toBe("kuhle-kuche.script.md");
    });
});

describe("the names in a Script", () => {
    test("are those after any of the Statements, also of what was renamed or removed", () => {
        const text = script(
            after([
                {
                    changes: [
                        title("Booking"),
                        add("domain_event", "e", "Seat Reserved"),
                        add("policy", "p", "Tell Them"),
                    ],
                },
                { changes: [title("Tickets"), rename("e", "Seat Held"), { op: "remove_element", id: "p" }] },
            ]),
        );
        expect(names(text, "Domain Events")).toEqual(["Seat Held", "Seat Reserved"]);
        expect(names(text, "Policies")).toEqual(["Tell Them"]);
        expect(names(text, "Titles")).toEqual(["Booking", "Tickets"]);
    });

    test("are also those computed from an earlier name of a Component", () => {
        const text = script(
            after([{ changes: [add("component", "k", "Shopping Cart")] }, { changes: [rename("k", "Basket")] }]),
        );
        expect(names(text, "Components")).toEqual(["Basket", "Shopping Cart"]);
        expect(names(text, "Application Services")).toEqual(["Basket Service", "Shopping Cart Service"]);
        expect(names(text, "Repositories")).toEqual(["Basket Repository", "Shopping Cart Repository"]);
    });

    test("are listed once for all Models that share them, and once per kind", () => {
        const paying = [add("command", "c", "Pay"), add("policy", "p", "Pay")];
        const text = script(after([{ changes: paying }]), after([{ changes: paying }]));
        expect(names(text, "Commands")).toEqual(["Pay"]);
        expect(names(text, "Policies")).toEqual(["Pay"]);
    });

    test("leave out what is a sentence: Hot Spots, Business Rules and steps", () => {
        const text = script(
            after([
                {
                    changes: [
                        add("hot_spot", "h", "Who pays?"),
                        add("component", "k", "Cart"),
                        { op: "add_rule", id: "r", of: "k", text: "Never empty.", rejection: "Cart Empty" },
                        add("command", "c", "Fill"),
                        link("c", "k"),
                        { op: "add_step", id: "s", of: "c", text: "Puts it in." },
                    ],
                },
            ]),
        );
        for (const sentence of ["Who pays?", "Never empty", "Puts it in"]) expect(text).not.toContain(sentence);
        expect(names(text, "Rejections")).toEqual(["Cart Empty"]);
    });

    test("have the fields of a group and of an Actor, and what they were called before", () => {
        const text = script(
            after([
                {
                    changes: [
                        add("actor", "a", "Customer"),
                        { op: "add_field", id: "a1", of: "a", name: "customer number", type: "text" },
                        add("command", "c", "Order"),
                        { op: "add_field", id: "g", of: "c", name: "lines", type: "group", list: true },
                        { op: "add_field", id: "g1", of: "c", parent: "g", name: "quantity", type: "whole_number" },
                    ],
                },
                {
                    changes: [
                        { op: "change_field", id: "a1", name: "customer ID", type: "text" },
                        { op: "change_field", id: "g1", name: "amount", type: "whole_number" },
                    ],
                },
            ]),
        );
        expect(names(text, "Fields")).toEqual(["amount", "customer ID", "customer number", "lines", "quantity"]);
    });

    test("have everything dictated inside a Component, with inputs and results", () => {
        const text = script(
            after([
                {
                    changes: [
                        add("component", "k", "Cart"),
                        { op: "add_ddd_element", id: "en", kind: "entity", name: "Line", belongsTo: "k" },
                        { op: "add_field", id: "en1", of: "en", name: "position", type: "whole_number" },
                        { op: "add_ddd_element", id: "vo", kind: "value_object", name: "Money", belongsTo: "k" },
                        {
                            op: "add_ddd_element",
                            id: "f",
                            kind: "factory",
                            name: "Line Factory",
                            belongsTo: "k",
                            creates: "en",
                        },
                        { op: "add_ddd_element", id: "ds", kind: "domain_service", name: "Pricing", belongsTo: "k" },
                        { op: "add_ddd_element", id: "us", kind: "undecided_service", name: "Checker", belongsTo: "k" },
                        { op: "add_operation", id: "o", of: "ds", name: "Work Out Price" },
                        {
                            op: "add_field",
                            id: "o1",
                            of: "o",
                            part: "inputs",
                            name: "discount",
                            type: "decimal_number",
                        },
                        { op: "add_field", id: "o2", of: "o", part: "result", name: "price", type: "amount_of_money" },
                        { op: "add_operation", id: "fi", of: "k", name: "Find Full Carts", finder: true },
                        { op: "add_rejection", of: "o", name: "No Price" },
                    ],
                },
            ]),
        );
        expect(names(text, "Entities")).toEqual(["Line"]);
        expect(names(text, "Value Objects")).toEqual(["Money"]);
        expect(names(text, "Factories")).toEqual(["Line Factory"]);
        expect(names(text, "Domain Services")).toEqual(["Pricing"]);
        expect(names(text, "Services")).toEqual(["Checker"]);
        expect(names(text, "Operations")).toEqual(["Work Out Price"]);
        expect(names(text, "Finders")).toEqual(["Find Full Carts"]);
        expect(names(text, "Rejections")).toEqual(["No Price"]);
        expect(names(text, "Fields")).toEqual(["discount", "position", "price"]);
    });

    test("have the Modules and the Bounded Context as they are called now", () => {
        const boundedContext = { number: 1, name: "Sales", modules: [{ number: 4, name: "Storage" }] };
        const model = after([{ changes: [add("component", "k", "Cart")] }]);
        const before = { ...model.model, elements: model.model.elements.map((e) => ({ ...e, module: 4 })) };
        // Only the earlier state has the Module.
        const state = after([{ changes: [rename("k", "Basket")] }], { ...model, model: before });
        const now = { ...state.model, elements: state.model.elements.map(({ module: _, ...e }) => e) };
        const text = scriptOf([1], [inRoom(1, { ...state, model: now }, { boundedContext })]);
        expect(names(text, "Modules")).toEqual(["Storage"]);
        expect(names(text, "Bounded Contexts")).toEqual(["Sales"]);
    });

    test("of an original in another Model are the current ones, unless that Model is ticked too", () => {
        const original = after([{ changes: [add("command", "c", "Reserve")] }, { changes: [rename("c", "Hold")] }]);
        const others = [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: original.model }];
        const model = applyChanges(
            emptyState().model,
            [add("command", "x", "Hold"), { op: "set_reference", id: "x", model: 1, original: "c" }],
            { room: { number: 2, models: others } },
        );
        const queued = submit(emptyState(), { id: "s1", text: "hold", modeler: "Ada" });
        const room = [inRoom(1, original), inRoom(2, complete(queued, "s1", model, "Did it"))];
        expect(names(scriptOf([2], room), "Commands")).toEqual(["Hold"]);
        expect(names(scriptOf([1, 2], room), "Commands")).toEqual(["Hold", "Reserve"]);
    });
});

describe("no name that the page shows is missing", () => {
    /** The Models as if each came from a single Statement. */
    const asRoom = (models: RoomModel[]) =>
        models.map((m) =>
            inRoom(
                m.number,
                complete(submit(emptyState(), { id: "s", text: "all", modeler: "Ada" }), "s", m.model, "Did it"),
                { boundedContext: m.boundedContext, takenOff: m.takenOff ?? false },
            ),
        );
    /** Every Model of these Rooms with what its sentences would add, where they can be said. */
    const examples: RoomModel[][] = [
        pizzaRoomWithDelivery(),
        threeModels(),
        ...GAP_EXAMPLES.map((e) => e.models),
        ...OFFER_EXAMPLES.flatMap(({ models, number, means }) => [
            models,
            ...Object.values(means).map((changes) =>
                models.map((m) =>
                    m.number === number
                        ? { ...m, model: applyChanges(m.model, changes, { room: { number, models } }) }
                        : m,
                ),
            ),
        ]),
    ];
    const listedIn = (room: ModelWithStatements[], number: number): Set<string> =>
        new Set(
            scriptOf([number], room)
                .split("\n\n## ")[1]!
                .split("\n")
                .flatMap((line) => line.replace(/^- \*\*.*?:\*\* /, "").split(", ")),
        );
    /** Each Model with its references resolved, as its page shows it, and the names that `shown` finds there and the Script lacks. */
    const missing = (shown: (model: Model) => string[]) =>
        examples.map(asRoom).flatMap((room) =>
            room.flatMap((m) => {
                const names = shown(resolveReferences(m.model, room, m.number));
                const listed = listedIn(room, m.number);
                return names.filter((name) => !listed.has(name));
            }),
        );
    const plain = (text: string) =>
        text.replace(/<U\+([0-9A-F]+)>|&#(\d+);/g, (_, hex, decimal) =>
            String.fromCodePoint(hex ? Number.parseInt(hex, 16) : Number(decimal)),
        );

    test("in a diagram: boxes, operations, fields, Rejections and what a field comes from", () => {
        let count = 0;
        const drawn = (model: Model) =>
            diagramsOf(model).flatMap((diagram) => {
                const lines = diagramPuml({ model, statements: [] }, diagram).split("\n");
                const found = lines.flatMap((line) => {
                    const text = plain(line.replace(/<\/?color[^>]*>/g, "")).trim();
                    const [, ...names] =
                        /^class "(.*?)" as/.exec(text) ??
                        /^<b>(.*)<\/b>$/.exec(text) ??
                        /^(?:rejects with|otherwise|reads) ([^,]*)$/.exec(text) ??
                        /^takes ([^,]*) from (?:([^,]*) of )?([^,]*)$/.exec(text) ??
                        /^([^§:".]+?)(?: \(optional\))?: (?!origin unknown)\S/.exec(text) ??
                        [];
                    const isName = !/^(point in time|\d|.* implies |.* to find )/.test(names[0] ?? "1");
                    return isName ? names.filter(Boolean).map((n) => n.replaceAll("\\n", " ")) : [];
                });
                count += found.length;
                return found;
            });
        expect([...new Set(missing(drawn))]).toEqual([]);
        expect(count).toBeGreaterThan(1000);
    });

    test("in the inside of a Component, also what is from other Models", () => {
        const text = scriptOf([AUDIT], asRoom(threeModels()));
        expect(names(text, "Commands")).toEqual(["Add Stock", "Correct Stock", "Drop Stock", "Reserve Stock"]);
        expect(names(text, "Read Models")).toEqual(["Reserved Items"]);
        expect(names(text, "Operations")).toEqual(["On Stock Reserved"]);
        expect(names(text, "Entities")).toEqual(["Batch"]);
        expect(names(text, "Titles")).toEqual([
            "Customer order is fulfilled",
            "Stock is taken",
            "Supplier delivers goods",
        ]);
    });

    test("where a Command of another Model takes its data from, and which Model says what an Actor is known by", () => {
        const audited = withChanges(threeModels(), AUDIT, [
            add("read_model", "list", "Price List"),
            { op: "add_read", of: "count", readModel: "list" },
            add("actor", "a", "Auditor"),
            { op: "add_field", id: "a1", of: "a", name: "badge", type: "text" },
        ]);
        const supplied = withChanges(audited, SUPPLY, [add("actor", "x", "Auditor")]);
        const text = scriptOf([SUPPLY], asRoom(supplied));
        expect(names(text, "Read Models")).toEqual(["Price List", "Reserved Items"]);
        expect(names(text, "Fields")).toContain("badge");
        const alone = supplied.map((m) =>
            m.number === AUDIT ? { ...m, boundedContext: { number: 2, name: "B" } } : m,
        );
        expect(names(scriptOf([SUPPLY], asRoom(alone)), "Titles")).toContain("Stock is taken");
    });
});
