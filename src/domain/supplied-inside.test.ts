import { describe, expect, test } from "bun:test";
import { Ajv2020 } from "ajv/dist/2020";
import { suppliedBy, suppliedByActors, suppliedName } from "./actors";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { choose } from "./chosen-models";
import { gapsOf } from "./gaps";
import { generatePuml } from "./generator";
import { applyChanges, type Change, type ElementKind, emptyModel, type Model } from "./model";
import { type Adapter, crossingsOf, platformOf } from "./platform";
import { modelsShownDifferently, type RoomModel, resolveReferences } from "./references";
import SCHEMA from "./schemas/blueprint/6.json";
import { explainGap, sentenceText } from "./sentences";
import { undecidedInExport, undecidedPlaces } from "./undecided";

const add = (kind: ElementKind, id: string, label: string): Change => ({ op: "add_element", id, kind, label });
const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });
type AddField = Extract<Change, { op: "add_field" }>;
const field = (id: string, of: string, name: string, more: Partial<AddField> = {}): Change => ({
    op: "add_field",
    id,
    of,
    name,
    type: "text",
    ...more,
});
const ID = { type: "id", identifies: "Customer" } as const;
type Said = Extract<Change, { op: "set_actor_origin" }>;
const said = (actor: string, of: string, field: string, origin: Said["origin"], fromField?: string): Change => ({
    op: "set_actor_origin",
    actor,
    of,
    field,
    origin,
    fromField,
});
const build = (...changes: Change[]): Model => applyChanges(emptyModel(), changes);

/** The Customer is known by customer ID and name, and issues a Command that a Component handles. */
const SHOP: Change[] = [
    add("actor", "customer", "Customer"),
    field("known", "customer", "customer ID", ID),
    add("command", "place", "Place Order"),
    add("component", "order", "Order"),
    link("customer", "place"),
    link("place", "order"),
];
const group = (id: string, name: string, more: Partial<AddField> = {}): Change[] => [
    field(id, "place", name, { type: "group", ...more }),
    field(`${id}-id`, "place", "customer ID", { ...ID, ...more, list: false, parent: id }),
    field(`${id}-name`, "place", "name", { ...more, list: false, parent: id }),
];
const DATA = group("data", "customer data");

const supplied = (model: Model, of = "place"): Record<string, string[]> =>
    Object.fromEntries(
        suppliedByActors(model, model.elements.find((e) => e.id === of)!).map(({ actor, fields }) => [
            actor.label,
            fields.map((f) => `${suppliedName(f)}: ${f.origin}${f.fromField ? ` ${f.fromField.name}` : ""}`),
        ]),
    );
const supplyGaps = (model: Model) => gapsOf(model).filter((g) => g.element.includes("/supplied-by/"));
const asked = (model: Model): string[] => supplyGaps(model).map((g) => explainGap(model, g).what);
const isIt = (name: string, command = "Place Order") =>
    `${command}: is the ${name} that of the Customer, or does the Customer enter it?`;

describe("a field inside a group of a Command", () => {
    const model = build(...SHOP, ...DATA);

    test("is asked about if the Actor has one of this name and type, and never taken without a question", () => {
        expect(asked(model)).toEqual([isIt("customer ID in the customer data")]);
        expect(supplied(model)).toEqual({
            Customer: ["customer data: entered", "customer ID in the customer data: unknown"],
        });
        expect(undecidedPlaces(model, { gaps: supplyGaps(model), hotSpots: [] })).toEqual([
            {
                kind: "gap",
                where: "Command “Place Order” issued by Actor “Customer”, field “customer data › customer ID”",
                reason: "origin unknown",
            },
        ]);
    });

    test.each([
        ["entered", []],
        ["from_actor", []],
        ["left_out", ["required"]],
    ] as const)("is decided on its own as %s", (origin, open) => {
        const decided = applyChanges(model, [said("customer", "place", "data-id", origin)]);
        const from = origin === "from_actor" ? " customer ID" : "";
        expect(supplied(decided).Customer).toEqual([
            "customer data: entered",
            `customer ID in the customer data: ${origin}${from}`,
        ]);
        expect(supplyGaps(decided).map((g) => g.reason)).toEqual(open.map(() => "required, but left out" as const));
        const optional = applyChanges(decided, [
            { op: "change_field", id: "data-id", name: "customer ID", ...ID, optional: true },
        ]);
        expect(asked(optional)).toEqual([]);
    });

    test("is no question if it matches nothing at the Actor, and one if it is no ID but matches", () => {
        expect(asked(build(...SHOP, field("data", "place", "data", { type: "group" })))).toEqual([]);
        const named = applyChanges(model, [
            said("customer", "place", "data-id", "entered"),
            field("its-name", "customer", "name"),
        ]);
        expect(asked(named)).toEqual([isIt("name in the customer data")]);
    });

    test("is asked about in a list too, at any depth, and one answer counts for all entries", () => {
        const deep = build(
            ...SHOP,
            ...group("lines", "lines", { list: true }),
            field("buyer", "place", "buyer", { type: "group", parent: "lines" }),
            field("buyer-id", "place", "customer ID", { ...ID, parent: "buyer" }),
        );
        expect(asked(deep)).toEqual([isIt("customer ID in the lines"), isIt("customer ID in the buyer in the lines")]);
        const decided = applyChanges(deep, [
            said("customer", "place", "lines-id", "entered"),
            said("customer", "place", "buyer-id", "from_actor"),
        ]);
        expect(asked(decided)).toEqual([]);
        // A list of IDs that is an outermost field is no question.
        expect(asked(build(...SHOP, field("ids", "place", "customer ID", { ...ID, list: true })))).toEqual([]);
    });

    test("is asked about if another ID of the same sort may be that of the Actor", () => {
        const other = build(
            ...SHOP,
            field("to", "place", "recipient", { type: "group" }),
            field("to-id", "place", "recipient ID", { ...ID, parent: "to" }),
        );
        expect(asked(other)).toEqual([
            "Place Order: is the recipient ID in the recipient the customer ID of the Customer, or does the Customer enter it?",
        ]);
    });

    test("is told apart from one of the same name in another group", () => {
        const two = build(...SHOP, ...group("from", "sender"), ...group("to", "recipient"));
        expect(asked(two)).toEqual([isIt("customer ID in the sender"), isIt("customer ID in the recipient")]);
        const decided = applyChanges(two, [said("customer", "place", "sender > customer ID", "from_actor")]);
        expect(asked(decided)).toEqual([isIt("customer ID in the recipient")]);
        expect(decided.ddd?.actorOrigins).toEqual([
            {
                actor: "customer",
                of: "place",
                field: "from-id",
                inside: ["from"],
                origin: "from_actor",
                fromField: "known",
            },
        ]);
    });

    test("is asked about for another Actor too once it comes from the first one", () => {
        const both = applyChanges(model, [add("actor", "agent", "Support Agent"), link("agent", "place")]);
        expect(asked(both)).toEqual([isIt("customer ID in the customer data")]);
        expect(supplied(both)["Support Agent"]).toEqual([
            "customer data: entered",
            "customer ID in the customer data: unknown",
        ]);
        const own = applyChanges(both, [said("customer", "place", "data-id", "from_actor")]);
        expect(asked(own)).toEqual([
            "Place Order: does the Support Agent enter the customer ID in the customer data, or leave it out?",
        ]);
        expect(asked(applyChanges(own, [said("agent", "place", "data", "entered")]))).toEqual([]);
        expect(asked(applyChanges(both, [said("customer", "place", "data-id", "entered")]))).toEqual([]);
    });

    test("loses what was said about it with the field or its group, and if it is taken back", () => {
        const decided = applyChanges(model, [said("customer", "place", "data-id", "entered")]);
        for (const id of ["data-id", "data"]) {
            expect(applyChanges(decided, [{ op: "remove_field", id }]).ddd).not.toHaveProperty("actorOrigins");
        }
        const back = applyChanges(decided, [said("customer", "place", "data-id", null)]);
        expect(asked(back)).toHaveLength(1);
    });
});

describe("a decision about the whole group", () => {
    const whole = (origin: Said["origin"], ...more: Change[]) =>
        build(...SHOP, ...DATA, said("customer", "place", "data", origin, undefined), ...more);

    test("answers for every field inside", () => {
        expect(asked(whole("entered"))).toEqual([]);
        expect(supplied(whole("entered"))).toEqual({ Customer: ["customer data: entered"] });
    });

    test("loses against one about a field inside, in whatever order they are said", () => {
        const single = said("customer", "place", "data-id", "from_actor");
        const expected = ["customer data: entered", "customer ID in the customer data: from_actor customer ID"];
        expect(supplied(whole("entered", single)).Customer).toEqual(expected);
        const other = applyChanges(build(...SHOP, ...DATA, single), [said("customer", "place", "data", "entered")]);
        expect(supplied(other).Customer).toEqual(expected);
    });

    test("is the only contradiction if both are left out", () => {
        const both = whole("left_out", said("customer", "place", "data-id", "left_out"));
        expect(supplyGaps(both)).toHaveLength(1);
        expect(asked(both)[0]).toContain("leaves out the customer data,");
    });
});

describe("a field inside a Value Object", () => {
    const PARTY: Change[] = [
        { op: "add_ddd_element", id: "party", belongsTo: "order", kind: "value_object", name: "Party" },
        field("party-id", "party", "customer ID", ID),
        field("from", "place", "sender", { type: "ddd_element", holds: "party" }),
        field("to", "place", "recipient", { type: "ddd_element", holds: "party" }),
    ];
    const model = build(...SHOP, ...PARTY);

    test("counts like one in a group, and apart for each field that holds the Value Object", () => {
        expect(asked(model)).toEqual([isIt("customer ID in the sender"), isIt("customer ID in the recipient")]);
        const [first, second] = supplyGaps(model);
        expect(first!.element).not.toBe(second!.element);
        const decided = applyChanges(model, [said("customer", "place", "from > party-id", "from_actor")]);
        expect(asked(decided)).toEqual([isIt("customer ID in the recipient")]);
    });

    test("needs the field that holds it if several do", () => {
        expect(() => applyChanges(model, [said("customer", "place", "party-id", "entered")])).toThrow(
            /"sender > customer ID" or "recipient > customer ID"/,
        );
    });
});

describe("an input of a Lookup inside a group", () => {
    const LOOKUP: Change[] = [
        ...SHOP,
        add("read_model", "orders", "Orders"),
        link("orders", "customer"),
        field("by", "orders", "buyer", { type: "group", part: "inputs" }),
        field("by-id", "orders", "customer ID", { ...ID, part: "inputs", parent: "by" }),
    ];

    test("is asked about, and decided like a field of a Command", () => {
        const model = build(...LOOKUP);
        expect(asked(model)).toEqual([isIt("customer ID in the buyer", "Orders")]);
        for (const origin of ["entered", "from_actor"] as const) {
            expect(asked(applyChanges(model, [said("customer", "orders", "by-id", origin)]))).toEqual([]);
        }
        expect(asked(applyChanges(model, [said("customer", "orders", "by", "entered")]))).toEqual([]);
        expect(asked(applyChanges(model, [said("customer", "orders", "by-id", "left_out")]))[0]).toContain(
            "the Lookup requires it",
        );
    });
});

test("an input of a Lookup inside a Value Object is asked about, and decided like one in a group", () => {
    const model = build(
        ...SHOP,
        add("read_model", "orders", "Orders"),
        link("orders", "customer"),
        { op: "add_ddd_element", id: "party", belongsTo: "order", kind: "value_object", name: "Party" },
        field("party-id", "party", "customer ID", ID),
        field("by", "orders", "buyer", { type: "ddd_element", holds: "party", part: "inputs" }),
    );
    expect(asked(model)).toEqual([isIt("customer ID in the buyer", "Orders")]);
    expect(asked(applyChanges(model, [said("customer", "orders", "party-id", "from_actor")]))).toEqual([]);
});

describe("the sentences for a field inside a group", () => {
    const sentences = (dictationLanguage: string) => {
        const model = { ...build(...SHOP, ...DATA), dictationLanguage };
        return explainGap(model, supplyGaps(model)[0]!).sentences.map(sentenceText);
    };
    test("name the group in English and German", () => {
        expect(sentences("en")).toEqual([
            "In the command Place Order, the field “customer ID” inside “customer data” is that of the actor Customer.",
            "In the command Place Order, the actor Customer enters the field “customer ID” inside “customer data”.",
        ]);
        expect(sentences("de")).toEqual([
            "Im Command Place Order ist das Feld „customer ID“ in „customer data“ das des Akteurs Customer.",
            "Im Command Place Order gibt der Akteur Customer das Feld „customer ID“ in „customer data“ ein.",
        ]);
    });
});

// ---------- Different Models ----------

const SALES = DEFAULT_CONTEXT;
const LOGISTICS = { number: 2, name: "Logistics" };
const roomModel = (number: number, model: Model, more: Partial<RoomModel> = {}): RoomModel => ({
    number,
    boundedContext: SALES,
    model,
    ...more,
});
const ORDER_ID = field("whose", "place", "customer ID", ID);
/** Place Order, or another Element, of the Model 1, in another Model with the Actor who uses it there. */
const usedIn = (
    there: RoomModel[],
    number: number,
    actor: string,
    { kind = "command", original = "place" }: { kind?: "command" | "read_model"; original?: string } = {},
    ...more: Change[]
): RoomModel[] => {
    const changes: Change[] = [
        { op: "set_title", title: `Model of the ${actor}` },
        add("component", "own", "Something Else"),
        add("actor", "a", actor),
        add(kind, "c", "Used"),
        kind === "command" ? link("a", "c") : link("c", "a"),
        { op: "set_reference", id: "c", model: 1, original },
        ...more,
    ];
    const own = roomModel(number, emptyModel(), { boundedContext: LOGISTICS });
    const room = [...there, own];
    return [...there, { ...own, model: applyChanges(own.model, changes, { room: { number, models: room } }) }];
};
const change = (room: RoomModel[], number: number, ...changes: Change[]): RoomModel[] =>
    room.map((m) =>
        m.number === number ? { ...m, model: applyChanges(m.model, changes, { room: { number, models: room } }) } : m,
    );
const off = (room: RoomModel[], number: number) =>
    room.map((m) => (m.number === number ? { ...m, takenOff: true } : m));
const shownIn = (room: RoomModel[], number: number) =>
    resolveReferences(room.find((m) => m.number === number)!.model, room, number);
const askedIn = (room: RoomModel[], number: number) => asked(shownIn(room, number));
const AGENT_ASKED = "Place Order: does the Support Agent enter the customer ID, or leave it out?";

describe("Actors who issue the same Command in different Models", () => {
    const room = usedIn([roomModel(1, build(...SHOP, ORDER_ID))], 2, "Support Agent");

    test("are compared, across Bounded Contexts, and a decision counts in its own Model only", () => {
        expect(askedIn(room, 1)).toEqual([]);
        expect(askedIn(room, 2)).toEqual([AGENT_ASKED]);
        expect(supplied(shownIn(room, 2), "c")).toEqual({ "Support Agent": ["customer ID: unknown"] });
        for (const origin of ["entered", "from_actor"] as const) {
            const more = origin === "from_actor" ? [field("agent-id", "a", "customer ID", ID)] : [];
            const decided = change(room, 2, ...more, said("a", "c", "customer ID", origin));
            expect(askedIn(decided, 2)).toEqual([]);
        }
        const three = usedIn(change(room, 2, said("a", "c", "customer ID", "entered")), 3, "Support Agent");
        expect(askedIn(three, 2)).toEqual([]);
        expect(askedIn(three, 3)).toEqual([AGENT_ASKED]);
    });

    test("are compared in the Model with the original too", () => {
        const agentOnly = build(
            ...SHOP.map((c) => (c.op === "add_element" && c.kind === "actor" ? { ...c, label: "Support Agent" } : c)),
            { op: "remove_field", id: "known" },
            ORDER_ID,
        );
        const there = usedIn([roomModel(1, agentOnly)], 2, "Customer", {}, field("known", "a", "customer ID", ID));
        expect(askedIn(there, 1)).toEqual([AGENT_ASKED]);
        expect(askedIn(there, 2)).toEqual([]);
        // The Model with the original may have no Actor of its own.
        const between = usedIn(
            usedIn(
                [roomModel(1, build(...SHOP.slice(2, 4), ORDER_ID))],
                2,
                "Customer",
                {},
                field("known", "a", "customer ID", ID),
            ),
            3,
            "Support Agent",
        );
        expect(askedIn(between, 3)).toEqual([AGENT_ASKED]);
    });

    test("have a Gap at once while the other Model asks, which goes away if nothing comes from the Actor there", () => {
        const changing = usedIn(
            [
                roomModel(
                    1,
                    build(
                        ...SHOP.map((c) =>
                            c.op === "add_element" && c.id === "order" ? { ...c, label: "Customer" } : c,
                        ),
                        ORDER_ID,
                    ),
                ),
            ],
            2,
            "Support Agent",
        );
        expect(askedIn(changing, 1)).toEqual([isIt("customer ID")]);
        expect(askedIn(changing, 2)).toEqual([AGENT_ASKED]);
        expect(askedIn(change(changing, 1, said("customer", "place", "whose", "entered")), 2)).toEqual([]);
        expect(askedIn(change(changing, 1, said("customer", "place", "whose", "from_actor")), 2)).toEqual([
            AGENT_ASKED,
        ]);
    });

    test("count only from a Model on a Wall, and from the open one", () => {
        expect(askedIn(off(room, 1), 2)).toEqual([]);
        expect(askedIn(off(room, 2), 2)).toEqual([AGENT_ASKED]);
        expect(modelsShownDifferently(room, off(room, 1))).toEqual([2]);
        const decided = change(room, 1, said("customer", "place", "whose", "entered"));
        expect(modelsShownDifferently(room, decided)).toContain(2);
        const agents = change(room, 2, said("a", "c", "customer ID", "entered"));
        expect(modelsShownDifferently(room, agents)).toEqual([2]);
    });

    test("are compared for a field inside a group as well", () => {
        const there = usedIn([roomModel(1, build(...SHOP, ...DATA))], 2, "Support Agent");
        const question = AGENT_ASKED.replace("customer ID", "customer ID in the customer data");
        expect(askedIn(there, 2)).toEqual([question]);
        expect(askedIn(change(there, 1, said("customer", "place", "data-id", "entered")), 2)).toEqual([]);
        for (const name of ["customer data > customer ID", "customer ID", "data-id"]) {
            expect(askedIn(change(there, 2, said("a", "c", name, "entered")), 2)).toEqual([]);
        }
    });

    test("are compared for the inputs of a Lookup", () => {
        const model = build(
            ...SHOP,
            add("read_model", "orders", "Orders"),
            link("orders", "customer"),
            field("by", "orders", "customer ID", { ...ID, part: "inputs" }),
        );
        const there = usedIn([roomModel(1, model)], 2, "Support Agent", { kind: "read_model", original: "orders" });
        expect(askedIn(there, 2)).toEqual([AGENT_ASKED.replace("Place Order", "Orders")]);
        expect(askedIn(change(there, 2, said("a", "c", "customer ID", "entered")), 2)).toEqual([]);
        expect(askedIn(off(there, 1), 2)).toEqual([]);
    });

    test("ask with sentences in English and German, and mark the Blueprint of one Model alone", () => {
        const model = { ...shownIn(room, 2), dictationLanguage: "de" };
        expect(explainGap(model, supplyGaps(model)[0]!).sentences.map(sentenceText)).toEqual([
            "Im Command Place Order gibt der Akteur Support Agent das Feld „customer ID“ ein.",
            "Im Command Place Order lässt der Akteur Support Agent das Feld „customer ID“ weg.",
        ]);
        const gaps = undecidedInExport(choose([2], room)).flatMap((m) => m.undecided.gaps);
        expect(gaps.filter((g) => g.element.includes("/supplied-by/"))).toHaveLength(1);
    });

    test("change nothing while no Actor of the Room has fields", () => {
        const without = (r: RoomModel[]) => change(r, 1, { op: "remove_field", id: "known" });
        const shown = shownIn(without(room), 2);
        expect(JSON.stringify(shown)).not.toContain("suppliedElsewhere");
        expect(supplied(shown, "c")).toEqual({});
        expect(asked(shown)).toEqual([]);
    });

    test("never change the diagram", () => {
        const shown = shownIn(room, 2);
        const { elements } = shown;
        const plain = { ...shown, elements: elements.map(({ suppliedElsewhere: _, ...e }) => e) };
        expect(elements.some((e) => e.suppliedElsewhere)).toBe(true);
        expect(generatePuml(shown, [])).toBe(generatePuml(plain, []));
    });
});

describe("the same Actor in two Models", () => {
    const COMPANY: Change[] = [
        ...SHOP,
        field("company", "customer", "company name"),
        field("payer", "place", "payer name"),
    ];
    const room = usedIn([roomModel(1, build(...COMPANY))], 2, "Customer");
    const decided = change(room, 1, said("customer", "place", "payer", "from_actor", "company name"));

    test("is asked about in the one where nobody said what comes from them, with the field of the other one", () => {
        expect(askedIn(room, 2)).toEqual([]);
        expect(askedIn(decided, 1)).toEqual([]);
        expect(askedIn(decided, 2)).toEqual([
            "Place Order: is the payer name the company name of the Customer, or does the Customer enter it?",
        ]);
        const shown = shownIn(decided, 2);
        expect(explainGap(shown, supplyGaps(shown)[0]!).sentences.map(sentenceText)).toEqual([
            "In the command Place Order, the field “payer name” is the field “company name” of the actor Customer.",
            "In the command Place Order, the actor Customer enters the field “payer name”.",
        ]);
    });

    test("is asked about with the field that was said there, also if this Model would ask about another one", () => {
        const PARENT: Change[] = [
            ...SHOP,
            field("parent", "customer", "parent ID", ID),
            field("payer", "place", "payer ID", ID),
        ];
        const there = usedIn([roomModel(1, build(...PARENT))], 2, "Customer");
        expect(askedIn(there, 2)).toEqual([
            "Place Order: is the payer ID the customer ID of the Customer, or does the Customer enter it?",
        ]);
        const said1 = change(there, 1, said("customer", "place", "payer", "from_actor", "parent ID"));
        expect(askedIn(said1, 2)).toEqual([
            "Place Order: is the payer ID the parent ID of the Customer, or does the Customer enter it?",
        ]);
    });

    test("is asked about for an input of a Lookup too", () => {
        const LOOKUP: Change[] = [
            ...SHOP,
            field("company", "customer", "company name"),
            add("read_model", "orders", "Orders"),
            link("orders", "customer"),
            field("by", "orders", "payer name", { part: "inputs" }),
            said("customer", "orders", "by", "from_actor", "company name"),
        ];
        const there = usedIn([roomModel(1, build(...LOOKUP))], 2, "Customer", {
            kind: "read_model",
            original: "orders",
        });
        expect(askedIn(there, 2)).toEqual([
            "Orders: is the payer name the company name of the Customer, or does the Customer enter it?",
        ]);
        expect(askedIn(change(there, 2, said("a", "c", "payer name", "entered")), 2)).toEqual([]);
    });

    test("is no question once it is said in both", () => {
        for (const origin of ["entered", "from_actor"] as const) {
            const both = change(
                decided,
                2,
                said("a", "c", "payer name", origin, origin === "from_actor" ? "company name" : undefined),
            );
            expect(askedIn(both, 2)).toEqual([]);
        }
    });
});

describe("a Command that gets a reference, or loses it", () => {
    test("keeps what is said about a field inside a group, by the names", () => {
        const original = roomModel(1, build(...SHOP, ...group("from", "sender"), ...group("to", "recipient")));
        const own = build(
            add("component", "own", "Something Else"),
            add("actor", "a", "Customer"),
            add("command", "c", "Order Again"),
            link("a", "c"),
            field("r", "c", "recipient", { type: "group" }),
            field("r-id", "c", "customer ID", { ...ID, parent: "r" }),
            said("a", "c", "r-id", "entered"),
        );
        const room = [original, roomModel(2, own)];
        const referring = change(room, 2, { op: "set_reference", id: "c", model: 1, original: "place" });
        const origins = (r: RoomModel[]) => r[1]!.model.ddd?.actorOrigins;
        expect(origins(referring)).toEqual([
            { actor: "a", of: "c", field: "to-id", inside: ["to"], origin: "entered" },
        ]);
        expect(askedIn(referring, 2)).toEqual([isIt("customer ID in the sender")]);
        const ended = change(referring, 2, { op: "end_reference", id: "c" });
        expect(origins(ended)).toEqual([
            { actor: "a", of: "c", field: "c.to-id", inside: ["c.to"], origin: "entered" },
        ]);
        expect(supplied(shownIn(ended, 2), "c").Customer).toContain("customer ID in the recipient: entered");
    });
});

// ---------- In the Blueprint ----------

describe("the adapter for a field inside a group", () => {
    const validate = new Ajv2020({ allErrors: true }).compile(SCHEMA);
    const adapterIn = (room: RoomModel[], numbers: number[], actor = "m1/customer") => {
        const chosen = choose(numbers, room);
        const isValid = validate(blueprintOf(chosen));
        expect(validate.errors).toBeNull();
        expect(isValid).toBe(true);
        const found = platformOf(crossingsOf(chosen), "web application").adapters.find(
            (a) => "actor" in a && a.actor === actor && "parses" in a,
        ) as Extract<Adapter, { parses: string }> & Record<string, unknown>;
        const { origins, leavesOut, leavesOutInside } = found;
        return JSON.parse(JSON.stringify({ origins, leavesOut, leavesOutInside }));
    };
    const alone = (...more: Change[]) => adapterIn([roomModel(1, build(...SHOP, ...DATA, ...more))], [1]);
    const gap = (reason: string) => ({ marks: [{ mark: "gap", reason }] });
    const INSIDE = { field: "customer ID", inside: ["customer data"] };
    const FROM = { from: "m1/customer", fromField: "customer ID" };

    test("names the group, and marks it while nobody has decided it", () => {
        expect(alone()).toEqual({ origins: [{ ...INSIDE, ...gap("origin unknown") }] });
        expect(alone(said("customer", "place", "data-id", "from_actor"))).toEqual({
            origins: [{ ...INSIDE, ...FROM }],
        });
        expect(alone(said("customer", "place", "data-id", "entered"))).toEqual({});
        expect(alone(said("customer", "place", "data-id", "left_out"))).toEqual({
            origins: [{ ...INSIDE, ...gap("required, but left out") }],
            leavesOutInside: [INSIDE],
        });
    });

    test("lists the other fields one by one if only one of them is entered, because what isn't listed is entered", () => {
        const KNOWN: Change[] = [
            field("profile", "customer", "profile", { type: "group" }),
            field("profile-name", "customer", "name", { parent: "profile" }),
        ];
        const whole = said("customer", "place", "data", "from_actor", "profile");
        expect(alone(...KNOWN, whole)).toEqual({
            origins: [{ field: "customer data", from: "m1/customer", fromField: "profile" }],
        });
        expect(alone(...KNOWN, whole, said("customer", "place", "data-id", "entered"))).toEqual({
            origins: [{ field: "name", inside: ["customer data"], from: "m1/customer", fromField: "name" }],
        });
        const optional: Change = {
            op: "change_field",
            id: "data",
            name: "customer data",
            type: "group",
            optional: true,
        };
        const left = said("customer", "place", "data", "left_out");
        expect(alone(optional, left)).toEqual({ leavesOut: ["customer data"] });
        expect(alone(optional, left, said("customer", "place", "data-id", "from_actor"))).toEqual({
            origins: [{ ...INSIDE, ...FROM }],
            leavesOutInside: [{ field: "name", inside: ["customer data"] }],
        });
    });

    test("tells two groups apart, and puts together what two Models say about each", () => {
        const one = roomModel(1, build(...SHOP, ...group("from", "sender"), ...group("to", "recipient")));
        const room = change(
            usedIn([one], 2, "Customer"),
            1,
            said("customer", "place", "from-id", "from_actor"),
            said("customer", "place", "to", "entered"),
        );
        const sender = { field: "customer ID", inside: ["sender"] };
        const recipient = { field: "customer ID", inside: ["recipient"] };
        expect(adapterIn(room, [1, 2])).toEqual({
            origins: [
                { ...sender, ...gap("origin unknown") },
                { ...recipient, ...gap("origin unknown") },
            ],
        });
        const inTwo = (origin: Said["origin"]) =>
            change(
                room,
                2,
                said("a", "c", "sender > customer ID", "from_actor"),
                said("a", "c", "recipient > customer ID", origin),
            );
        expect(adapterIn(inTwo("entered"), [1, 2])).toEqual({ origins: [{ ...sender, ...FROM }] });
        // The one says it about the whole group, and the other one about a field inside.
        expect(adapterIn(inTwo("from_actor"), [1, 2])).toEqual({
            origins: [
                { ...sender, ...FROM },
                { ...recipient, ...gap("origin unknown") },
            ],
        });
        const places = undecidedInExport(choose([1, 2], inTwo("from_actor"))).map((m) =>
            undecidedPlaces(m.model, {
                gaps: m.undecided.gaps.filter((g) => g.element.includes("/supplied-by/")),
                hotSpots: [],
            }).map((p) => p.where),
        );
        expect(places).toEqual([
            ["Command “Place Order” issued by Actor “Customer”, field “recipient”"],
            ["Command “Place Order” from “Model 1” issued by Actor “Customer”, field “recipient › customer ID”"],
        ]);
    });
});

test("what an Actor supplies is the same whether a field of the Command stands first or last", () => {
    const one = build(...SHOP, ORDER_ID, ...DATA);
    const place = one.elements.find((e) => e.id === "place")!;
    const names = suppliedBy(one, one.elements[0]!, place).map((s) => `${suppliedName(s)}: ${s.origin}`);
    // The customer ID of the order is that of the Customer, but the one in the group may be somebody else's.
    expect(names).toEqual([
        "customer ID: from_actor",
        "customer data: entered",
        "customer ID in the customer data: unknown",
    ]);
});
