import { describe, expect, test } from "bun:test";
import { suppliedByActors } from "./actors";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { gapsHere, gapsInPanel, gapsOf, isOfEventStorming } from "./gaps";
import { applyChanges, type Change, type ElementKind, emptyModel, type Model } from "./model";
import { type RoomModel, resolveReferences } from "./references";
import { explainGap, sentenceText } from "./sentences";
import { undecidedIn, undecidedPlaces } from "./undecided";

const add = (kind: ElementKind, id: string, label: string): Change => ({ op: "add_element", id, kind, label });
const link = (from: string, to: string): Change => ({ op: "add_link", from, to });
type AddField = Extract<Change, { op: "add_field" }>;
const id = (id: string, of: string, name: string, identifies: string, more: Partial<AddField> = {}): Change => ({
    op: "add_field",
    id,
    of,
    name,
    type: "id",
    identifies,
    ...more,
});
type Origin = Extract<Change, { op: "set_actor_origin" }>["origin"];
const said = (actor: string, of: string, field: string, origin: Origin, fromField?: string): Change => ({
    op: "set_actor_origin",
    actor,
    of,
    field,
    origin,
    fromField,
});
const optional = (field: string, name: string, identifies: string): Change => ({
    op: "change_field",
    id: field,
    name,
    type: "id",
    identifies,
    optional: true,
});

/** An Actor who issues a Command that a Component handles. */
const issued = (actor: string, command: string, component: string): Change[] => [
    add("actor", "actor", actor),
    add("command", "command", command),
    add("component", "component", component),
    link("actor", "command"),
    link("command", "component"),
];
const CHANGE_ADDRESS: Change[] = [
    ...issued("Customer", "Change Address", "Customer"),
    id("known", "actor", "customer ID", "Customer"),
    id("whose", "command", "customer ID", "Customer"),
];
const PROMOTE: Change[] = [
    ...issued("Manager", "Promote Employee", "Employee"),
    id("known", "actor", "employee ID", "Employee"),
    id("whose", "command", "employee ID", "Employee"),
];
const TRANSFER: Change[] = [
    ...issued("Customer", "Transfer Points", "Points Account"),
    id("known", "actor", "customer ID", "Customer"),
    id("sender", "command", "sender ID", "Customer"),
    id("recipient", "command", "recipient ID", "Customer"),
];
const PLACE_ORDER: Change[] = [
    ...issued("Customer", "Place Order", "Order"),
    id("known", "actor", "customer ID", "Customer"),
    id("whose", "command", "customer ID", "Customer"),
    { op: "add_field", id: "lines", of: "command", name: "lines", type: "text", list: true },
];
const alsoIssuedBy = (actor: string, name: string): Change[] => [add("actor", actor, name), link(actor, "command")];
const VISITOR = alsoIssuedBy("visitor", "Visitor");
const AGENT = [...alsoIssuedBy("agent", "Support Agent"), id("agent-id", "agent", "agent ID", "Agent")];

const build = (...changes: Change[]): Model => applyChanges(emptyModel(), changes);
const commandOf = (model: Model) => model.elements.find((e) => e.kind === "command")!;
const supplied = (model: Model): Record<string, string[]> =>
    Object.fromEntries(
        suppliedByActors(model, commandOf(model)).map(({ actor, fields }) => [
            actor.label,
            fields.map(({ field, origin }) => `${field.name}: ${origin}`),
        ]),
    );
/** The Gaps of this ticket, as the box shows them. */
const asked = (model: Model): string[] =>
    gapsOf(model)
        .filter((g) => g.element.includes("/supplied-by/"))
        .map((g) => explainGap(model, g).what);

describe("a field that is the ID of the aggregate that the Command works on", () => {
    const MANAGER = "Promote Employee: is the employee ID that of the Manager, or does the Manager enter it?";

    test.each([
        ["Change Address", CHANGE_ADDRESS, "whose"],
        ["Promote Employee", PROMOTE, "whose"],
    ])("is asked about in %s, and unknown until a Modeler decides it", (_, changes, field) => {
        const model = build(...changes);
        expect(Object.values(supplied(model))[0]![0]).toEndWith(": unknown");
        expect(asked(model)).toHaveLength(1);
        for (const origin of ["entered", "from_actor"] as const) {
            const decided = applyChanges(model, [said("actor", "command", field, origin)]);
            expect(asked(decided)).toEqual([]);
            expect(Object.values(supplied(decided))[0]![0]).toEndWith(`: ${origin}`);
        }
    });

    test("is a question with the names from the Model", () => {
        expect(asked(build(...PROMOTE))).toEqual([MANAGER]);
    });

    test("isn't asked about if the Command creates its aggregate", () => {
        const register = build(...CHANGE_ADDRESS, { op: "set_creation", command: "command", creation: "creates" });
        expect(asked(register)).toEqual([]);
        expect(supplied(register)).toEqual({ Customer: ["customer ID: from_actor"] });
        expect(asked(build(...PLACE_ORDER))).toEqual([]);
    });

    test("is asked about too if the original of the Command is in another Model", () => {
        const room = (own: Model): RoomModel[] => [
            { number: 1, boundedContext: DEFAULT_CONTEXT, model: build(...PROMOTE) },
            { number: 2, boundedContext: DEFAULT_CONTEXT, model: own },
        ];
        const own = applyChanges(
            emptyModel(),
            [
                add("component", "other", "Something Else"),
                add("actor", "boss", "Manager"),
                add("command", "c", "Promote Employee"),
                link("boss", "c"),
                { op: "set_reference", id: "c", model: 1, original: "command" },
            ],
            { room: { number: 2, models: room(emptyModel()) } },
        );
        const shown = resolveReferences(own, room(own), 2);
        expect(supplied(shown)).toEqual({ Manager: ["employee ID: unknown"] });
        expect(asked(shown)).toEqual([MANAGER]);
        const mine = undecidedIn(shown).gaps.filter((g) => g.reason === "origin unknown");
        expect(mine).toHaveLength(1);
        // It is said here, and not where the original is.
        expect(explainGap(shown, mine[0]!)).not.toHaveProperty("elsewhere");
    });
});

describe("a field that another Actor of the Command supplies", () => {
    test("is asked about for a Support Agent and a Visitor, but not for the Customer", () => {
        const model = build(...PLACE_ORDER, ...AGENT, ...VISITOR);
        expect(asked(model)).toEqual([
            "Place Order: does the Support Agent enter the customer ID, or leave it out?",
            "Place Order: does the Visitor enter the customer ID, or leave it out?",
        ]);
        expect(supplied(model)).toEqual({
            Customer: ["customer ID: from_actor", "lines: entered"],
            "Support Agent": ["customer ID: unknown", "lines: entered"],
            Visitor: ["customer ID: unknown", "lines: entered"],
        });
    });

    test("is decided for each Actor on their own", () => {
        const model = build(
            ...PLACE_ORDER,
            ...AGENT,
            ...VISITOR,
            optional("whose", "customer ID", "Customer"),
            said("agent", "command", "whose", "entered"),
        );
        expect(asked(model)).toEqual(["Place Order: does the Visitor enter the customer ID, or leave it out?"]);
        const decided = applyChanges(model, [said("visitor", "command", "whose", "left_out")]);
        expect(asked(decided)).toEqual([]);
        expect(supplied(decided)).toMatchObject({
            "Support Agent": ["customer ID: entered", "lines: entered"],
            Visitor: ["customer ID: left_out", "lines: entered"],
        });
    });

    test("isn't asked about once the first Actor enters it as well", () => {
        const model = build(...PLACE_ORDER, ...VISITOR, said("actor", "command", "whose", "entered"));
        expect(asked(model)).toEqual([]);
        expect(supplied(model).Visitor).toEqual(["customer ID: entered", "lines: entered"]);
    });

    test("waits for the question about the first Actor, and is never said to be entered until then", () => {
        const model = build(...CHANGE_ADDRESS, ...AGENT);
        expect(asked(model)).toEqual([
            "Change Address: is the customer ID that of the Customer, or does the Customer enter it?",
        ]);
        expect(supplied(model)["Support Agent"]).toEqual(["customer ID: unknown"]);
        const own = applyChanges(model, [said("actor", "command", "whose", "from_actor")]);
        expect(asked(own)).toEqual(["Change Address: does the Support Agent enter the customer ID, or leave it out?"]);
        const other = applyChanges(model, [said("actor", "command", "whose", "entered")]);
        expect(asked(other)).toEqual([]);
        expect(supplied(other)["Support Agent"]).toEqual(["customer ID: entered"]);
    });
});

describe("IDs with other names that refer to the same thing as a field of the Actor", () => {
    const SENDER = "Transfer Points: is the sender ID the customer ID of the Customer, or does the Customer enter it?";
    const RECIPIENT = SENDER.replace("sender", "recipient");

    test("are asked about, each on its own", () => {
        const model = build(...TRANSFER);
        expect(asked(model)).toEqual([SENDER, RECIPIENT]);
        expect(supplied(model)).toEqual({ Customer: ["sender ID: unknown", "recipient ID: unknown"] });
        const entered = applyChanges(model, [said("actor", "command", "recipient", "entered")]);
        expect(asked(entered)).toEqual([SENDER]);
        expect(asked(applyChanges(entered, [said("actor", "command", "sender", "entered")]))).toEqual([]);
    });

    test("are entered without a question once one of them comes from the Actor", () => {
        const model = build(...TRANSFER, said("actor", "command", "sender", "from_actor", "customer ID"));
        expect(asked(model)).toEqual([]);
        expect(supplied(model)).toEqual({ Customer: ["sender ID: from_actor", "recipient ID: entered"] });
        const byName = build(...TRANSFER, id("whose", "command", "customer ID", "Customer"));
        expect(asked(byName)).toEqual([]);
        expect(supplied(byName).Customer!.slice(0, 2)).toEqual(["sender ID: entered", "recipient ID: entered"]);
    });

    test("are entered if nobody has said that they refer to it, or if they are lists", () => {
        const change = (field: string, name: string, more: object): Change =>
            ({ op: "change_field", id: field, name, type: "id", identifies: "Customer", ...more }) as Change;
        const model = build(
            ...TRANSFER,
            change("sender", "sender ID", { identifies: "Sender" }),
            change("recipient", "recipient IDs", { list: true }),
        );
        expect(asked(model)).toEqual([]);
        expect(supplied(model)).toEqual({ Customer: ["sender ID: entered", "recipient IDs: entered"] });
    });

    test("count also if only one of the two refers to the aggregate itself", () => {
        const model = build(
            ...TRANSFER.filter((c) => !("id" in c && c.id === "sender")),
            add("component", "customer", "Customer"),
            id("sender", "command", "sender ID", "Sender", { refersTo: "customer" }),
        );
        expect(asked(model)).toEqual([RECIPIENT, SENDER]);
    });
});

describe("an ID with the same name as a field of the Actor that identifies something else", () => {
    const changes: Change[] = [
        ...issued("Customer", "Place Order", "Order"),
        id("known", "actor", "customer ID", "User"),
        id("whose", "command", "customer ID", "Customer"),
    ];
    const QUESTION = "Place Order: is the customer ID that of the Customer, or does the Customer enter it?";

    test("is asked about and never said to be entered, until a Modeler decides it", () => {
        const model = build(...changes);
        expect(supplied(model)).toEqual({ Customer: ["customer ID: unknown"] });
        expect(asked(model)).toEqual([QUESTION]);
        for (const origin of ["entered", "from_actor"] as const) {
            const decided = applyChanges(model, [said("actor", "command", "whose", origin)]);
            expect(asked(decided)).toEqual([]);
            expect(supplied(decided)).toEqual({ Customer: [`customer ID: ${origin}`] });
        }
    });

    test("is asked about too if both refer to an aggregate, but to different ones", () => {
        const model = build(
            ...issued("Customer", "Place Order", "Order"),
            add("component", "buyer", "Customer"),
            add("component", "account", "Account"),
            id("known", "actor", "customer ID", "Customer", { refersTo: "account" }),
            id("whose", "command", "customer ID", "Customer", { refersTo: "buyer" }),
        );
        expect(asked(model)).toEqual([QUESTION]);
    });

    test("stays a question when another ID comes from the Actor", () => {
        const model = build(...changes, id("user", "command", "user ID", "User"));
        const decided = applyChanges(model, [said("actor", "command", "user", "from_actor", "customer ID")]);
        expect(asked(decided)).toEqual([QUESTION]);
    });

    test("is a question for an input of a Lookup as well", () => {
        const model = build(
            ...changes,
            said("actor", "command", "whose", "entered"),
            add("read_model", "orders", "My Orders"),
            link("orders", "actor"),
            id("by", "orders", "customer ID", "Customer", { part: "inputs" }),
        );
        expect(asked(model)).toEqual([QUESTION.replace("Place Order", "My Orders")]);
    });

    test("has an unknown origin without a Gap in a process-level Model", () => {
        const model = build(
            add("actor", "actor", "Customer"),
            add("command", "command", "Place Order"),
            link("actor", "command"),
            ...changes.slice(-2),
        );
        expect(asked(model)).toEqual([]);
        expect(supplied(model)).toEqual({ Customer: ["customer ID: unknown"] });
    });
});

describe("a required field that an Actor leaves out", () => {
    const model = build(...PLACE_ORDER, ...VISITOR, said("visitor", "command", "whose", "left_out"));

    test("is a contradiction", () => {
        expect(asked(model)).toEqual([
            "Place Order: the Visitor leaves out the customer ID, but the Command requires it. Is it optional, or does the Visitor enter it?",
        ]);
        expect(gapsOf(model).map((g) => g.reason)).toContain("required, but left out");
        expect(supplied(model).Visitor).toEqual(["customer ID: left_out", "lines: entered"]);
    });

    test("is none any more once the field is optional, or with another decision", () => {
        expect(asked(applyChanges(model, [optional("whose", "customer ID", "Customer")]))).toEqual([]);
        expect(asked(applyChanges(model, [said("visitor", "command", "whose", "entered")]))).toEqual([]);
    });
});

describe("a dictated field of the Actor that no Model says any more", () => {
    const crm = (takenOff: boolean): RoomModel => ({
        number: 2,
        boundedContext: DEFAULT_CONTEXT,
        model: build(add("actor", "c", "Customer"), id("k", "c", "login", "Login")),
        ...(takenOff && { takenOff: true as const }),
    });
    const own = applyChanges(
        build(...TRANSFER.filter((c) => !("id" in c && c.id === "known"))),
        [said("actor", "command", "sender", "from_actor", "m2/k")],
        { room: { number: 1, models: [crm(false)] } },
    );
    const shown = (model: Model, takenOff: boolean) => resolveReferences(model, [crm(takenOff)], 1);

    test("leaves the origin unknown, never entered, until it is said again or decided", () => {
        expect(supplied(shown(own, false)).Customer![0]).toBe("sender ID: from_actor");
        const rests = shown(own, true);
        expect(supplied(rests).Customer).toEqual(["sender ID: unknown", "recipient ID: entered"]);
        expect(asked(rests)).toEqual([
            "Transfer Points: the sender ID comes from the Customer, but no Model on a Wall says any more that the Customer is known by it. Does the Customer enter it, or leave it out?",
        ]);
        const decided = applyChanges(own, [said("actor", "command", "sender", "entered")]);
        expect(asked(shown(decided, true))).toEqual([]);
    });

    test("rests without a question while the computed rule finds a match", () => {
        const matched = shown(applyChanges(own, [id("same", "actor", "sender ID", "Customer")]), true);
        expect(asked(matched)).toEqual([]);
        expect(supplied(matched).Customer![0]).toBe("sender ID: from_actor");
    });
});

describe("the questions about what an Actor supplies", () => {
    const withoutComponent = (changes: Change[]) => [
        ...changes.filter((c) => !("id" in c && c.id === "component") && !("to" in c && c.to === "component")),
    ];

    test("aren't there in a process-level Model, which never says that such a field is entered", () => {
        const model = build(...withoutComponent(PLACE_ORDER), ...VISITOR);
        expect(asked(model)).toEqual([]);
        expect(gapsHere(model).filter((g) => g.element.includes("/supplied-by/"))).toEqual([]);
        expect(supplied(model).Visitor).toEqual(["customer ID: unknown", "lines: entered"]);
    });

    test("aren't there while no Actor has fields", () => {
        const model = build(...PLACE_ORDER.filter((c) => !("id" in c && c.id === "known")), ...VISITOR);
        expect(asked(model)).toEqual([]);
    });

    test("belong to the design in a View, and are listed with the Command and the Actor", () => {
        const model = build(...PLACE_ORDER, ...VISITOR);
        const mine = gapsInPanel(model, commandOf(model)).filter((g) => g.element.includes("/supplied-by/"));
        expect(mine).toHaveLength(1);
        expect(mine.some(isOfEventStorming)).toBe(false);
        expect(undecidedPlaces(model, { gaps: mine, hotSpots: [] })).toEqual([
            {
                kind: "gap",
                where: "Command “Place Order” issued by Actor “Visitor”, field “customer ID”",
                reason: "origin unknown",
            },
        ]);
    });

    test("offer sentences that close them, in English and German", () => {
        const sentences = (dictationLanguage: string, ...changes: Change[]) => {
            const model = { ...build(...changes), dictationLanguage };
            const gap = gapsOf(model).find((g) => g.element.includes("/supplied-by/"))!;
            return explainGap(model, gap).sentences.map(sentenceText);
        };
        expect(sentences("en", ...PROMOTE)).toEqual([
            "In the command Promote Employee, the field “employee ID” is that of the actor Manager.",
            "In the command Promote Employee, the actor Manager enters the field “employee ID”.",
        ]);
        expect(sentences("de", ...PROMOTE)).toEqual([
            "Im Command Promote Employee ist das Feld „employee ID“ das des Akteurs Manager.",
            "Im Command Promote Employee gibt der Akteur Manager das Feld „employee ID“ ein.",
        ]);
        expect(sentences("en", ...TRANSFER)[0]).toBe(
            "In the command Transfer Points, the field “sender ID” is the field “customer ID” of the actor Customer.",
        );
        expect(sentences("de", ...TRANSFER)[0]).toBe(
            "Im Command Transfer Points ist das Feld „sender ID“ das Feld „customer ID“ des Akteurs Customer.",
        );
        // Without "optional", the answer would only lead to the next question.
        expect(sentences("en", ...PLACE_ORDER, ...VISITOR)).toEqual([
            "In the command Place Order, the actor Visitor enters the field “customer ID”.",
            "In the command Place Order, the field “customer ID” is optional, and the actor Visitor leaves it out.",
        ]);
        const isOptional = optional("whose", "customer ID", "Customer");
        expect(sentences("de", ...PLACE_ORDER, ...VISITOR, isOptional)[1]).toBe(
            "Im Command Place Order lässt der Akteur Visitor das Feld „customer ID“ weg.",
        );
        expect(sentences("en", ...PLACE_ORDER, ...VISITOR, said("visitor", "command", "whose", "left_out"))).toEqual([
            "The field “customer ID” of the command Place Order is optional.",
            "In the command Place Order, the actor Visitor enters the field “customer ID”.",
        ]);
    });
});
