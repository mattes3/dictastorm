import { describe, expect, test } from "bun:test";
import { None } from "ts-results-es";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { applyChanges, type Change } from "./model";
import type { ModelWithStatements } from "./repositories";
import { scriptOf } from "./script";
import { askIn, complete, emptyState, fail, type State, startProcessing, submit } from "./state";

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
    { model, statements, agentQuestions }: State,
    more: Partial<ModelWithStatements> = {},
): ModelWithStatements => ({
    number,
    boundedContext: DEFAULT_CONTEXT,
    takenOff: false,
    model,
    statements,
    agentQuestions,
    ...more,
});

const textOf = (numbers: number[], room: ModelWithStatements[]): string => scriptOf(numbers, room).unwrap().text;

const script = (...states: State[]): string => {
    const room = states.map((state, i) => inRoom(i + 1, state));
    return textOf(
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
        const text = textOf([2, 1], room);
        expect(text).toStartWith("# Model of 1, Model of 2\n");
        expect(textOf([1, 2, 2], room.toReversed())).toBe(text);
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

    test("has each Agent Question in its place, marked, with the agent's name, and says what the mark means", () => {
        const ask = (state: State, text: string) =>
            askIn(state, { agent: { id: "a1", name: "Ada's *Claude*" }, text, attachedTo: null });
        const without = after([{ text: "first" }]);
        expect(script(without)).not.toContain("Agent Question");
        const text = script(after([{ text: "second" }], ask(without, "Who\npays?")), ask(emptyState(), "Alone?"));
        expect(text).toEndWith(
            "## Model 1\n\n1. first (Ada)\n   → Did it\n2. Agent Question: Who pays? (Ada's \\*Claude\\*)\n" +
                "3. second (Ada)\n   → Did it\n",
        );
        expect(text).toContain("was asked by a coding agent");
        // A Model with only a question has no processed Statement, so it isn't in the Script.
        expect(text).not.toContain("Alone?");
        // Nobody spoke the agent's name.
        expect(text).toContain("- **Modelers:** Ada\n");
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
        expect(scriptOf([3, 2, 1], room).unwrap().name).toBe("kuhle-kuche.script.md");
    });
});

describe("there is no Script", () => {
    const said = after([{ changes: [title("Order")] }]);

    test("without a processed Statement", () => {
        const room = [inRoom(1, emptyState()), inRoom(2, said)];
        expect(scriptOf([1], room)).toEqual(None);
        expect(scriptOf([], room)).toEqual(None);
        expect(scriptOf([1, 2], room).isSome()).toBe(true);
    });

    test("with a Model that is taken off or not in the Room, so that nobody gets less than they ticked", () => {
        const room = [inRoom(1, said), inRoom(2, said, { takenOff: true })];
        expect(scriptOf([1, 2], room)).toEqual(None);
        expect(scriptOf([1, 3], room)).toEqual(None);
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

    test("have what an ID identified and a choice offered before", () => {
        const text = script(
            after([
                {
                    changes: [
                        add("command", "c", "Order"),
                        { op: "add_field", id: "f1", of: "c", name: "who", type: "id", identifies: "Courier" },
                        {
                            op: "add_field",
                            id: "f2",
                            of: "c",
                            name: "size",
                            type: "choice",
                            allowedValues: ["Piccolo"],
                        },
                    ],
                },
                {
                    changes: [
                        { op: "change_field", id: "f1", name: "who", type: "id", identifies: "Driver" },
                        { op: "change_field", id: "f2", name: "size", type: "choice", allowedValues: ["Grande"] },
                    ],
                },
            ]),
        );
        expect(names(text, "Identified by an ID")).toEqual(["Courier", "Driver"]);
        expect(names(text, "Values of a choice")).toEqual(["Grande", "Piccolo"]);
    });

    test("have the Modules and the Bounded Context as they are called now", () => {
        const boundedContext = { number: 1, name: "Sales", modules: [{ number: 4, name: "Storage" }] };
        const model = after([{ changes: [add("component", "k", "Cart")] }]);
        const before = { ...model.model, elements: model.model.elements.map((e) => ({ ...e, module: 4 })) };
        // Only the earlier state has the Module.
        const state = after([{ changes: [rename("k", "Basket")] }], { ...model, model: before });
        const now = { ...state.model, elements: state.model.elements.map(({ module: _, ...e }) => e) };
        const text = textOf([1], [inRoom(1, { ...state, model: now }, { boundedContext })]);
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
        expect(names(textOf([2], room), "Commands")).toEqual(["Hold"]);
        expect(names(textOf([1, 2], room), "Commands")).toEqual(["Hold", "Reserve"]);
    });
});
