import { describe, expect, test } from "bun:test";
import { suppliedByActors } from "./actors";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { gapsHere, gapsInPanel, gapsOf, isOfEventStorming } from "./gaps";
import { applyChanges, type Change, type ElementKind, emptyModel, type Model } from "./model";
import { type RoomModel, resolveReferences } from "./references";
import { explainGap, sentenceText } from "./sentences";
import { changedElements, type State } from "./state";
import { undecidedIn, undecidedPlaces } from "./undecided";

const add = (kind: ElementKind, id: string, label: string): Change => ({ op: "add_element", id, kind, label });
const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });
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
const input = (field: string, name: string, identifies: string, more: Partial<AddField> = {}): Change =>
    id(field, "view", name, identifies, { part: "inputs", ...more });
type Origin = Extract<Change, { op: "set_actor_origin" }>["origin"];
const said = (actor: string, field: string, origin: Origin, fromField?: string): Change => ({
    op: "set_actor_origin",
    actor,
    of: "view",
    field,
    origin,
    fromField,
});

/** An Actor sees a Read Model that a Component keeps up to date. */
const seen = (actor: string, readModel: string, component: string): Change[] => [
    add("actor", "actor", actor),
    add("command", "command", "Do Something"),
    add("component", "component", component),
    add("domain_event", "event", "Something Done"),
    add("read_model", "view", readModel),
    link("command", "component"),
    link("component", "event", "command"),
    link("event", "view"),
    link("view", "actor"),
];
const MY_ORDERS: Change[] = [
    ...seen("Customer", "My Orders", "Order"),
    id("known", "actor", "customer ID", "Customer"),
    input("whose", "customer ID", "Customer"),
];
const EMPLOYEE_FILE: Change[] = [
    ...seen("Manager", "Employee File", "Employee"),
    id("known", "actor", "employee ID", "Employee"),
    input("whose", "employee ID", "Employee"),
];
const TRANSFERS: Change[] = [
    ...seen("Customer", "Transfers", "Points Account"),
    id("known", "actor", "customer ID", "Customer"),
    input("sender", "sender ID", "Customer"),
    input("recipient", "recipient ID", "Customer"),
];
const alsoSeenBy = (actor: string, name: string): Change[] => [add("actor", actor, name), link("view", actor)];
const AGENT = [...alsoSeenBy("agent", "Support Agent"), id("agent-id", "agent", "agent ID", "Agent")];
const VISITOR = alsoSeenBy("visitor", "Visitor");

const build = (...changes: Change[]): Model => applyChanges(emptyModel(), changes);
const viewOf = (model: Model) => model.elements.find((e) => e.kind === "read_model")!;
/** For each Actor who sees the Read Model, where the inputs of its Lookup come from. */
const supplied = (model: Model): Record<string, string[]> =>
    Object.fromEntries(
        suppliedByActors(model, viewOf(model)).map(({ actor, fields }) => [
            actor.label,
            fields.map(({ field, origin }) => `${field.name}: ${origin}`),
        ]),
    );
const isAsked = (g: { element: string }) => g.element.includes("/supplied-by/");
/** What Dictastorm asks about these inputs, as the box shows it. */
const asked = (model: Model): string[] =>
    gapsOf(model)
        .filter(isAsked)
        .map((g) => explainGap(model, g).what);

describe("an input by which an Actor finds a Read Model", () => {
    test("comes from the Actor in My Orders, because it isn't the ID of an Order", () => {
        const model = build(...MY_ORDERS);
        expect(supplied(model)).toEqual({ Customer: ["customer ID: from_actor"] });
        expect(asked(model)).toEqual([]);
    });

    test("is asked about for a Support Agent who doesn't have it, and then entered", () => {
        const model = build(...MY_ORDERS, ...AGENT);
        expect(supplied(model)).toEqual({
            Customer: ["customer ID: from_actor"],
            "Support Agent": ["customer ID: unknown"],
        });
        expect(asked(model)).toEqual(["My Orders: does the Support Agent enter the customer ID, or leave it out?"]);
        const decided = applyChanges(model, [said("agent", "whose", "entered")]);
        expect(asked(decided)).toEqual([]);
        expect(supplied(decided)["Support Agent"]).toEqual(["customer ID: entered"]);
    });

    test("is asked about if it is the ID of the aggregate that the Read Model shows, as in Employee File", () => {
        const model = build(...EMPLOYEE_FILE);
        expect(supplied(model)).toEqual({ Manager: ["employee ID: unknown"] });
        expect(asked(model)).toEqual([
            "Employee File: is the employee ID that of the Manager, or does the Manager enter it?",
        ]);
        for (const origin of ["entered", "from_actor"] as const) {
            const decided = applyChanges(model, [said("actor", "whose", origin)]);
            expect(asked(decided)).toEqual([]);
            expect(supplied(decided)).toEqual({ Manager: [`employee ID: ${origin}`] });
        }
    });

    test("is asked about if it has another name but refers to the same thing", () => {
        const model = build(...TRANSFERS);
        expect(asked(model)).toEqual([
            "Transfers: is the sender ID the customer ID of the Customer, or does the Customer enter it?",
            "Transfers: is the recipient ID the customer ID of the Customer, or does the Customer enter it?",
        ]);
        const decided = applyChanges(model, [said("actor", "sender", "from_actor", "customer ID")]);
        expect(asked(decided)).toEqual([]);
        expect(supplied(decided)).toEqual({ Customer: ["sender ID: from_actor", "recipient ID: entered"] });
    });

    test("is a contradiction if the Actor leaves it out but the Lookup requires it", () => {
        const model = build(...MY_ORDERS, ...VISITOR, said("visitor", "whose", "left_out"));
        expect(asked(model)).toEqual([
            "My Orders: the Visitor leaves out the customer ID, but the Lookup requires it. Is it optional, or does the Visitor enter it?",
        ]);
        const optional: Change = {
            op: "change_field",
            id: "whose",
            name: "customer ID",
            type: "id",
            identifies: "Customer",
            optional: true,
        };
        expect(asked(applyChanges(model, [optional]))).toEqual([]);
        expect(asked(applyChanges(model, [said("visitor", "whose", "entered")]))).toEqual([]);
    });

    test("has nothing to say without a Lookup, if there is only one, or while no Actor has fields", () => {
        const without = (field: string) => MY_ORDERS.filter((c) => !("id" in c && c.id === field));
        for (const model of [
            build(...without("whose"), ...VISITOR),
            build(...without("whose"), ...VISITOR, { op: "set_only_one", id: "view", onlyOne: true }),
            build(...without("known"), ...VISITOR),
        ]) {
            expect(supplied(model)).toEqual({});
            expect(gapsHere(model).filter(isAsked)).toEqual([]);
        }
    });

    test("is no question in a process-level Model, which never says that it is entered", () => {
        const model = build(
            add("actor", "actor", "Customer"),
            add("read_model", "view", "My Orders"),
            link("view", "actor"),
            ...MY_ORDERS.slice(-2),
            ...VISITOR,
        );
        expect(gapsHere(model).filter(isAsked)).toEqual([]);
        expect(supplied(model).Visitor).toEqual(["customer ID: unknown"]);
    });
});

describe("a Read Model whose original is in another Model", () => {
    const room = (own: Model, there: Model): RoomModel[] => [
        { number: 1, boundedContext: DEFAULT_CONTEXT, model: there },
        { number: 2, boundedContext: DEFAULT_CONTEXT, model: own },
    ];
    const change = (own: Model, changes: Change[], there: Model) =>
        applyChanges(own, changes, { room: { number: 2, models: room(own, there) } });
    const referring = (there: Model, actor: string, ...more: Change[]) =>
        change(
            emptyModel(),
            [
                add("component", "other", "Something Else"),
                add("actor", "a", actor),
                add("read_model", "r", viewOf(there).label),
                link("r", "a"),
                { op: "set_reference", id: "r", model: 1, original: "view" },
                ...more,
            ],
            there,
        );
    const shown = (own: Model, there: Model) => resolveReferences(own, room(own, there), 2);
    const decide = (field: string, origin: Origin): Change => ({
        op: "set_actor_origin",
        actor: "a",
        of: "r",
        field,
        origin,
    });

    test("is matched by the Lookup of the original", () => {
        const there = build(...MY_ORDERS);
        expect(supplied(shown(referring(there, "Customer"), there))).toEqual({ Customer: ["customer ID: from_actor"] });
    });

    test("is asked about here if the input is the ID of the aggregate there, and decided here by name", () => {
        const there = build(...EMPLOYEE_FILE);
        const own = referring(there, "Manager");
        const model = shown(own, there);
        expect(supplied(model)).toEqual({ Manager: ["employee ID: unknown"] });
        const mine = undecidedIn(model).gaps.filter(isAsked);
        expect(mine).toHaveLength(1);
        expect(explainGap(model, mine[0]!)).not.toHaveProperty("elsewhere");
        const decided = change(own, [decide("employee ID", "entered")], there);
        expect(supplied(shown(decided, there))).toEqual({ Manager: ["employee ID: entered"] });
        // An Undo in the other Model may bring the input back.
        const without = applyChanges(there, [{ op: "remove_field", id: "whose" }]);
        const later = change(decided, [{ op: "set_title", title: "Staff" }], without);
        expect(supplied(shown(later, there))).toEqual({ Manager: ["employee ID: entered"] });
    });

    test("keeps a decision by the name of the input when the reference is given", () => {
        const there = build(...EMPLOYEE_FILE);
        const own = change(
            emptyModel(),
            [
                add("actor", "a", "Manager"),
                add("read_model", "r", "Employee File"),
                link("r", "a"),
                id("mine", "r", "Employee ID", "Employee", { part: "inputs" }),
                id("gone", "r", "year", "Year", { part: "inputs" }),
                decide("mine", "entered"),
                decide("gone", "left_out"),
            ],
            there,
        );
        const given = change(own, [{ op: "set_reference", id: "r", model: 1, original: "view" }], there);
        expect(supplied(shown(given, there))).toEqual({ Manager: ["employee ID: entered"] });
        expect(given.ddd?.actorOrigins).toHaveLength(1);
    });
});

describe("what a Modeler dictates about an input and an Actor", () => {
    const model = build(...EMPLOYEE_FILE, said("actor", "whose", "entered"));

    test.each<[string, Change]>([
        ["the Actor", { op: "remove_element", id: "actor" }],
        ["the Read Model", { op: "remove_element", id: "view" }],
        ["the input", { op: "remove_field", id: "whose" }],
        ["the Lookup", { op: "set_only_one", id: "view", onlyOne: true }],
        ["the Link", { op: "remove_link", from: "view", to: "actor" }],
    ])("goes away with %s", (_, change) => {
        expect(model.ddd?.actorOrigins).toHaveLength(1);
        expect(applyChanges(model, [change]).ddd ?? {}).not.toHaveProperty("actorOrigins");
    });

    test("doesn't come back with a new Link in the same Statement", () => {
        const again = applyChanges(model, [{ op: "remove_link", from: "view", to: "actor" }, link("view", "actor")]);
        expect(again.ddd ?? {}).not.toHaveProperty("actorOrigins");
    });

    test("stays while another Link still leads to the Actor", () => {
        const both = applyChanges(model, [
            add("command", "other", "Do Something Else"),
            link("actor", "command"),
            link("actor", "other"),
            link("view", "actor", "command"),
            link("view", "actor", "other"),
        ]);
        const one = applyChanges(both, [{ op: "remove_link", from: "view", to: "actor", command: "command" }]);
        expect(one.ddd?.actorOrigins).toHaveLength(1);
    });

    test("shows the Read Model as changed", () => {
        const before = build(...EMPLOYEE_FILE);
        const state = { model, statements: [{ status: "done", modelBefore: before }] } as unknown as State;
        expect(changedElements(state)).toEqual(["view"]);
    });

    test("is refused for what isn't an input of its Lookup, and for an Actor who doesn't see it", () => {
        const carried = id("shown", "view", "boss ID", "Employee", { part: "fields" });
        expect(() => build(...EMPLOYEE_FILE, carried, said("actor", "shown", "entered"))).toThrow(
            /Lookup of the Read Model "view" has no input "shown"/,
        );
        expect(() =>
            build(...EMPLOYEE_FILE, add("actor", "agent", "Agent"), said("agent", "whose", "entered")),
        ).toThrow(/"agent" doesn't see the Read Model "view"; add the Link first/);
        const ofEvent = { ...said("actor", "whose", "entered"), of: "event" } as Change;
        expect(() => build(...EMPLOYEE_FILE, ofEvent)).toThrow(/"event" is no Command and no Read Model/);
    });
});

describe("the questions about the inputs of a Lookup", () => {
    test("belong to the design in a View, and are listed with the Read Model and the Actor", () => {
        const model = build(...EMPLOYEE_FILE);
        const mine = gapsInPanel(model, viewOf(model)).filter(isAsked);
        expect(mine).toHaveLength(1);
        expect(mine.some(isOfEventStorming)).toBe(false);
        expect(undecidedPlaces(model, { gaps: mine, hotSpots: [] })).toEqual([
            {
                kind: "gap",
                where: "Lookup of Read Model “Employee File” seen by Actor “Manager”, field “employee ID”",
                reason: "origin unknown",
            },
        ]);
    });

    test("offer sentences that close them, in English and German", () => {
        const sentences = (dictationLanguage: string, ...changes: Change[]) => {
            const model = { ...build(...changes), dictationLanguage };
            return explainGap(model, gapsOf(model).find(isAsked)!).sentences.map(sentenceText);
        };
        expect(sentences("en", ...EMPLOYEE_FILE)).toEqual([
            "In the lookup of the read model Employee File, the field “employee ID” is that of the actor Manager.",
            "In the lookup of the read model Employee File, the actor Manager enters the field “employee ID”.",
        ]);
        expect(sentences("de", ...EMPLOYEE_FILE)).toEqual([
            "Im Lookup des Read Models Employee File ist das Feld „employee ID“ das des Akteurs Manager.",
            "Im Lookup des Read Models Employee File gibt der Akteur Manager das Feld „employee ID“ ein.",
        ]);
        expect(sentences("en", ...MY_ORDERS, ...VISITOR)[1]).toBe(
            "In the lookup of the read model My Orders, the field “customer ID” is optional, and the actor Visitor leaves it out.",
        );
        const leftOut = said("visitor", "whose", "left_out");
        expect(sentences("en", ...MY_ORDERS, ...VISITOR, leftOut)[0]).toBe(
            "In the lookup of the read model My Orders, the field “customer ID” is optional.",
        );
        expect(sentences("de", ...MY_ORDERS, ...VISITOR, leftOut)[0]).toBe(
            "Im Lookup des Read Models My Orders ist das Feld „customer ID“ optional.",
        );
    });
});
