import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { type Blueprint, blueprintFileName, blueprintOf, blueprintText } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { choose } from "./chosen-models";
import { FIELD_TYPES } from "./fields";
import { applyChanges, type Change, emptyModel, type Model, typeTitle } from "./model";
import { DELIVERY, MENU, ORDER, pizzaRoomWithDelivery } from "./pizza-models";
import { resolveReferences } from "./references";
import SCHEMA from "./schemas/blueprint/5.json";

/** The Blueprint of one Model that knows no other. */
const alone = (number: number, model: Model) =>
    blueprintOf({ chosen: [{ number, boundedContext: DEFAULT_CONTEXT, model }], outside: [] });
const build = (...changes: Change[]): Model => applyChanges(emptyModel(), changes);

/** Every kind of Element and of Link, with a Trigger, Outcomes, a Hot Spot on a Command and one on its own. */
const ORDERING = build(
    { op: "set_title", title: "Order" },
    { op: "add_element", id: "a1", kind: "actor", label: "Customer", role: "trigger" },
    { op: "add_element", id: "c1", kind: "command", label: "Place Order", role: "trigger" },
    { op: "add_element", id: "c2", kind: "command", label: "Bake Pizza" },
    { op: "add_element", id: "e1", kind: "domain_event", label: "Order Placed" },
    { op: "add_element", id: "e2", kind: "domain_event", label: "Pizza Baked", role: "outcome" },
    { op: "add_element", id: "p1", kind: "policy", label: "Bake Every Ordered Pizza" },
    { op: "add_element", id: "r1", kind: "read_model", label: "Menu" },
    { op: "add_element", id: "r2", kind: "read_model", label: "Order Status", role: "outcome" },
    { op: "add_element", id: "k1", kind: "component", label: "Order" },
    { op: "add_element", id: "s1", kind: "system", label: "Kitchen" },
    { op: "add_element", id: "h1", kind: "hot_spot", label: "What if it is sold out?", attachedTo: "c1" },
    { op: "add_element", id: "h2", kind: "hot_spot", label: "Who pays?" },
    { op: "add_link", from: "a1", to: "c1" },
    { op: "add_link", from: "c1", to: "k1" },
    { op: "add_link", from: "k1", to: "e1", command: "c1" },
    { op: "add_link", from: "e1", to: "p1" },
    { op: "add_link", from: "p1", to: "c2" },
    { op: "add_link", from: "c2", to: "s1" },
    { op: "add_link", from: "s1", to: "e2", command: "c2" },
    { op: "add_link", from: "e1", to: "r2" },
    { op: "add_link", from: "e2", to: "r2" },
    { op: "add_link", from: "r1", to: "a1", command: "c1" },
    { op: "add_link", from: "r2", to: "a1" },
    { op: "add_field", id: "f1", of: "c1", name: "order ID", type: "id", identifies: "Order" },
    {
        op: "add_field",
        id: "f2",
        of: "c1",
        name: "size",
        type: "choice",
        allowedValues: ["small", "large"],
        optional: true,
    },
    { op: "add_field", id: "f3", of: "c1", name: "extras" },
    { op: "set_carries_no_data", id: "e2", carriesNoData: true },
    { op: "add_field", id: "f4", of: "r1", name: "pizzas", type: "group", list: true },
    { op: "add_field", id: "f5", of: "r1", parent: "f4", name: "name", type: "text" },
    { op: "add_field", id: "f6", of: "r1", parent: "f4", name: "toppings", list: true, optional: true },
    { op: "add_field", id: "f7", of: "r1", name: "opening hours", type: "group" },
);

/** A process-level Model: its Commands go to the System under Design. */
const PROCESS_LEVEL = build(
    { op: "add_element", id: "c1", kind: "command", label: "Place Order" },
    { op: "add_element", id: "e1", kind: "domain_event", label: "Order Placed" },
    { op: "add_element", id: "shop", kind: "system", label: "Pizza Shop", systemUnderDesign: true },
    { op: "add_link", from: "shop", to: "e1", command: "c1" },
);

test("a typed Title is in the Blueprint like a dictated one, without saying that it was typed", () => {
    const dictated = build({ op: "set_title", title: "Order" });
    const typed = alone(1, typeTitle(emptyModel(), "Order"));
    expect(blueprintText(typed)).toBe(blueprintText(alone(1, dictated)));
});

describe("the Blueprint of a Model", () => {
    test("names its schema and version, and explains itself", () => {
        const blueprint = alone(7, ORDERING);
        expect(blueprint.$schema).toBe("https://dictastorm.de/app/schemas/blueprint/5.json");
        expect(blueprint.schemaVersion).toBe(5);
        expect(blueprint.about).toContain("Ask, don't invent.");
        expect(blueprint.about).toContain("A call that reaches a gap fails with an error.");
        expect(blueprint.about).toContain("The code goes on there and is marked.");
        expect(blueprint.about).toContain("Follow the developer's mapping rules. If there is none, ask.");
        expect(blueprint.about).toContain("the aggregate behaves as if it had never existed");
        expect(blueprint.about).toContain("One that 'creates if missing' makes a new one, also with the same ID.");
        expect(blueprint.about).not.toMatch(/Adding to a repository|Removing one/);
        // ADR 0022: within a Component, an Actor always sees the result of their own Command.
        expect(blueprint.about).toContain("it runs in the same transaction that stores the aggregate.");
        expect(blueprint.about).toContain("A Component changes only its own data.");
        // ADR 0027: "module" is no word for the inside of a Component or a Policy.
        const [aboutModules] = blueprint.about.match(/A Bounded Context may have 'modules'.*/)!;
        const others = blueprint.about.replace(aboutModules, "").replace("whether a Module becomes a folder", "");
        expect(others).not.toMatch(/module/i);
        expect(blueprint.about).toContain("Keep each Component and each Policy apart.");
        expect(blueprint.about).toContain("the System is the Bounded Context of its own Model");
        expect(blueprint.about).toContain("a published Domain Event must not be lost");
        expect(blueprint.about).toContain("a Projection must apply it only once");
    });

    test("explains what the fields of an Actor are", () => {
        const { about } = alone(7, ORDERING);
        expect(about).toContain("An Actor may have 'fields': what the application knows about whoever uses it");
        expect(about).toContain(
            "Without 'fields', nobody has said that the application knows anything, and that is no gap.",
        );
    });

    test("tells the coding agent never to take from the request what comes from the Actor", () => {
        const { about } = alone(7, ORDERING);
        expect(about).toContain("Never take such a value from the request");
        expect(about).toContain("refuse the call if the Actor isn't logged in");
        expect(about).toContain(
            "How the application knows the Actor, e.g. from a session or a token, is up to the mapping rules",
        );
    });

    test("names every choice without a mark in one place, and says what to do without a mapping rule", () => {
        const left = alone(7, ORDERING)
            .about.split("\n")
            .filter((paragraph) => /left to the mapping rules|a mapping rule may/i.test(paragraph));
        expect(left).toHaveLength(1);
        expect(left[0]).toContain("how the code is divided into folders or packages");
        expect(left[0]).toContain("whether each Bounded Context becomes a package");
        expect(left[0]).toContain("how these packages avoid importing each other in a circle");
        expect(left[0]).toContain("whether a Module becomes a folder");
        // Its repository adapter has the mark "database", so the agent asks and doesn't choose.
        expect(left[0]).not.toContain("event store");
        expect(alone(7, ORDERING).about).toContain("'database' also means its event store");
        expect(left[0]).toEndWith(
            "If there is no mapping rule for one of these, ask about sign-in and permissions, how to erase personal data, how to keep a published Domain Event from getting lost, and how a Projection applies each only once. For the others, choose what is usual for the technology and list your choices.",
        );
    });

    test("has every Element by kind, with its Links written at both ends and the Model's number in every ID", () => {
        expect(alone(7, ORDERING).models).toEqual([
            {
                id: "m7",
                title: "Order",
                boundedContext: "b1",
                eventStorming: {
                    actors: [
                        {
                            id: "m7/a1",
                            name: "Customer",
                            role: "trigger",
                            issues: ["m7/c1"],
                            sees: ["m7/r1", "m7/r2"],
                        },
                    ],
                    commands: [
                        {
                            id: "m7/c1",
                            name: "Place Order",
                            role: "trigger",
                            issuedBy: ["m7/a1"],
                            handledBy: "m7/k1",
                            fields: [
                                { name: "order ID", type: "ID", identifies: "Order" },
                                { name: "size", type: "choice", values: ["small", "large"], optional: true },
                                { name: "extras", marks: [{ mark: "gap", reason: "type undecided" }] },
                            ],
                        },
                        {
                            id: "m7/c2",
                            name: "Bake Pizza",
                            issuedBy: ["m7/p1"],
                            handledBy: "m7/s1",
                            marks: [{ mark: "gap", reason: "no fields described" }],
                        },
                    ],
                    domainEvents: [
                        {
                            id: "m7/e1",
                            name: "Order Placed",
                            resultsFrom: "m7/c1",
                            updates: ["m7/r2"],
                            triggers: ["m7/p1"],
                            marks: [{ mark: "gap", reason: "no fields described" }],
                        },
                        {
                            id: "m7/e2",
                            name: "Pizza Baked",
                            role: "outcome",
                            resultsFrom: "m7/c2",
                            updates: ["m7/r2"],
                            triggers: [],
                            fields: [],
                        },
                    ],
                    policies: [
                        {
                            id: "m7/p1",
                            name: "Bake Every Ordered Pizza",
                            triggeredBy: ["m7/e1"],
                            issues: ["m7/c2"],
                        },
                    ],
                    readModels: [
                        {
                            id: "m7/r1",
                            name: "Menu",
                            builtFrom: [],
                            seenBy: [{ actor: "m7/a1", toIssue: "m7/c1" }],
                            fields: [
                                {
                                    name: "pizzas",
                                    list: true,
                                    fields: [
                                        { name: "name", type: "text" },
                                        {
                                            name: "toppings",
                                            list: true,
                                            optional: true,
                                            marks: [{ mark: "gap", reason: "type undecided" }],
                                        },
                                    ],
                                    marks: [{ mark: "gap", reason: "origin unknown" }],
                                },
                                { name: "opening hours", marks: [{ mark: "gap", reason: "no fields described" }] },
                            ],
                        },
                        {
                            id: "m7/r2",
                            name: "Order Status",
                            role: "outcome",
                            builtFrom: ["m7/e1", "m7/e2"],
                            seenBy: [{ actor: "m7/a1" }],
                            marks: [{ mark: "gap", reason: "no fields described" }],
                        },
                    ],
                    components: [{ id: "m7/k1", name: "Order", handles: ["m7/c1"], produces: ["m7/e1"] }],
                    systems: [{ id: "m7/s1", name: "Kitchen", handles: ["m7/c2"], produces: ["m7/e2"] }],
                    hotSpots: [
                        { id: "m7/h1", text: "What if it is sold out?", attachedTo: "m7/c1" },
                        { id: "m7/h2", text: "Who pays?" },
                    ],
                },
                ddd: {
                    components: [
                        {
                            from: "m7/k1",
                            name: "Order",
                            application: {
                                applicationServices: [
                                    {
                                        id: "m7/k1/service",
                                        from: "m7/k1",
                                        name: "Order Service",
                                        operations: [
                                            {
                                                id: "m7/c1/operation",
                                                from: "m7/c1",
                                                name: "Place Order",
                                                input: "m7/c1",
                                                onAggregate: "changes",
                                                reads: [],
                                                calls: ["m7/k1/aggregate/c1"],
                                                publishes: ["m7/e1"],
                                            },
                                        ],
                                    },
                                ],
                                readModels: [
                                    {
                                        from: "m7/r2",
                                        lookup: { marks: [{ mark: "gap", reason: "lookup undecided" }] },
                                        projections: ["e1", "e2"].map((event) => ({
                                            id: `m7/r2/on-${event}`,
                                            domainEvent: `m7/${event}`,
                                            reads: [],
                                            marks: [{ mark: "steps not described" as const }],
                                        })),
                                    },
                                ],
                            },
                            domain: {
                                aggregate: {
                                    id: "m7/k1/aggregate",
                                    from: "m7/k1",
                                    name: "Order",
                                    storageStyle: "state-based",
                                    marks: [{ mark: "gap", reason: "no fields described" }],
                                    operations: [
                                        {
                                            id: "m7/k1/aggregate/c1",
                                            from: "m7/c1",
                                            name: "Place Order",
                                            inputs: [
                                                { field: "size", from: "m7/c1" },
                                                { field: "extras", from: "m7/c1" },
                                            ],
                                            handsOver: ["m7/e1"],
                                            marks: [{ mark: "steps not described" }],
                                        },
                                    ],
                                },
                                entities: [],
                                valueObjects: [],
                                domainServices: [],
                                factories: [],
                                repository: {
                                    id: "m7/k1/repository",
                                    from: "m7/k1",
                                    name: "Order Repository",
                                    operations: ["Find by ID", "Store"],
                                    finders: [],
                                },
                            },
                        },
                    ],
                    policies: [
                        {
                            from: "m7/p1",
                            name: "Bake Every Ordered Pizza",
                            application: {
                                applicationServices: [
                                    {
                                        id: "m7/p1/service",
                                        from: "m7/p1",
                                        name: "Bake Every Ordered Pizza Service",
                                        operations: [
                                            {
                                                id: "m7/p1/on-e1",
                                                from: "m7/p1",
                                                name: "On Order Placed",
                                                input: "m7/e1",
                                                issues: ["m7/c2"],
                                                marks: [{ mark: "steps not described" }],
                                            },
                                        ],
                                    },
                                ],
                            },
                            domain: { valueObjects: [], domainServices: [], factories: [] },
                        },
                    ],
                    valueObjects: [],
                    // No Domain Event updates it.
                    readModels: [
                        {
                            from: "m7/r1",
                            lookup: { marks: [{ mark: "gap", reason: "lookup undecided" }] },
                            projections: [],
                        },
                    ],
                },
            },
        ]);
    });

    test("of a process-level Model marks its Commands as Gaps, and names the System under Design", () => {
        const [model] = alone(3, PROCESS_LEVEL).models;
        expect(model!.title).toBeNull();
        expect(model!.eventStorming.commands).toEqual([
            {
                id: "m3/c1",
                name: "Place Order",
                issuedBy: [],
                handledBy: "m3/shop",
                marks: [
                    { mark: "gap", reason: "not assigned to a Component" },
                    { mark: "gap", reason: "no fields described" },
                ],
            },
        ]);
        expect(model!.eventStorming.systems).toEqual([
            { id: "m3/shop", name: "Pizza Shop", systemUnderDesign: true, handles: ["m3/c1"], produces: ["m3/e1"] },
        ]);
        expect(model!.ddd).toEqual({ components: [], policies: [], valueObjects: [], readModels: [] });
    });
});

describe("the fields in a Blueprint", () => {
    const commandOf = (...changes: Change[]) =>
        alone(
            1,
            build(
                { op: "add_element", id: "k", kind: "component", label: "Cart" },
                { op: "add_element", id: "c", kind: "command", label: "Empty Cart" },
                { op: "add_link", from: "c", to: "k" },
                ...changes,
            ),
        ).models[0]!.eventStorming.commands[0]!;

    test("are an empty list without a mark when the Command carries no data", () => {
        const command = commandOf({ op: "set_carries_no_data", id: "c", carriesNoData: true });
        expect(command.fields).toEqual([]);
        expect(command.marks).toBeUndefined();
    });

    test("say what the application knows about an Actor, who has none and no mark while nobody has said it", () => {
        const actorOf = (...changes: Change[]) =>
            alone(1, build({ op: "add_element", id: "a", kind: "actor", label: "Customer" }, ...changes)).models[0]!
                .eventStorming.actors[0]!;
        expect(actorOf()).toEqual({ id: "m1/a", name: "Customer", issues: [], sees: [] });
        const known = actorOf(
            { op: "add_field", id: "cid", of: "a", name: "customer ID", type: "id", identifies: "Customer" },
            { op: "add_field", id: "tier", of: "a", name: "tier" },
        );
        expect(known).toEqual({
            id: "m1/a",
            name: "Customer",
            issues: [],
            sees: [],
            fields: [
                { name: "customer ID", type: "ID", identifies: "Customer" },
                { name: "tier", marks: [{ mark: "gap", reason: "type undecided" }] },
            ],
        });
    });

    test("name every type as the schema lists it", () => {
        const plain = FIELD_TYPES.filter((type) => type !== "choice" && type !== "id" && type !== "group");
        const command = commandOf(
            ...plain.map((type): Change => ({ op: "add_field", id: type, of: "c", name: type, type })),
        );
        const { enum: listed } = SCHEMA.$defs.field.properties.type;
        expect([...command.fields!.map((f) => f.type!), "choice", "ID"]).toEqual(listed);
    });
});

/** A Model whose Domain Event, Command and Read Model have their originals in Model 7. */
function referring(originals: Model) {
    const models = [{ number: 7, boundedContext: DEFAULT_CONTEXT, model: ORDERING }];
    const add = (id: string, kind: "command" | "domain_event" | "read_model", original: string): Change[] => [
        { op: "add_element", id, kind, label: id },
        { op: "set_reference", id, model: 7, original },
    ];
    const changes = [...add("c", "command", "c1"), ...add("e", "domain_event", "e2"), ...add("r", "read_model", "r1")];
    const model = applyChanges(emptyModel(), changes, { room: { number: 8, models } });
    return alone(8, resolveReferences(model, [{ number: 7, boundedContext: DEFAULT_CONTEXT, model: originals }], 8));
}

describe("an Element with its original in another Model, in a Blueprint", () => {
    test("names the original, and has its name and fields, marked where they are undecided", () => {
        const { commands, domainEvents, readModels } = referring(ORDERING).models[0]!.eventStorming;
        const its = alone(7, ORDERING).models[0]!.eventStorming;
        const outside = { outsideThisExport: true as const, model: "Order" };
        expect(commands).toEqual([
            {
                id: "m8/c",
                name: "Place Order",
                refersTo: "m7/c1",
                ...outside,
                issuedBy: [],
                fields: its.commands[0]!.fields!,
            },
        ]);
        expect(domainEvents).toEqual([
            { id: "m8/e", name: "Pizza Baked", refersTo: "m7/e2", ...outside, updates: [], triggers: [], fields: [] },
        ]);
        const fields = its.readModels[0]!.fields!.map(({ marks, ...f }) => (f.name === "pizzas" ? f : { ...f, marks }));
        expect(readModels[0]).toMatchObject({ refersTo: "m7/r1", fields });
        // How it is updated is described there only.
        expect(readModels[0]).not.toHaveProperty("builtFrom");
        expect(readModels[0]).not.toHaveProperty("marks");
    });

    test("is marked as a Gap once the original was removed", () => {
        expect(referring(emptyModel()).models[0]!.eventStorming.commands).toEqual([
            {
                id: "m8/c",
                name: "Place Order",
                refersTo: "m7/c1",
                outsideThisExport: true,
                model: "Model 7",
                issuedBy: [],
                marks: [{ mark: "gap", reason: "original removed" }],
            },
        ]);
    });
});

describe("the Blueprint as a file", () => {
    test("is byte-identical for the same Model, in whatever order its Links were dictated", () => {
        const reordered = { ...structuredClone(ORDERING), links: ORDERING.links.toReversed() };
        expect(blueprintText(alone(7, reordered))).toBe(blueprintText(alone(7, ORDERING)));
    });

    test("is JSON, starting with the address of its schema and ending with a line break", () => {
        const text = blueprintText(alone(7, ORDERING));
        expect(text).toStartWith('{\n  "$schema": "https://dictastorm.de/app/schemas/blueprint/5.json",\n');
        expect(text).toEndWith("}\n");
        expect(JSON.parse(text).models[0].id).toBe("m7");
    });

    test("is called after the Model", () => {
        expect(blueprintFileName("Order")).toBe("order.blueprint.json");
        expect(blueprintFileName("Rückerstattung für Großkunden")).toBe(
            "ruckerstattung-fur-grosskunden.blueprint.json",
        );
        expect(blueprintFileName(null)).toBe("event-storming.blueprint.json");
    });
});

type Schema = Record<string, unknown>;

/** Every schema inside `schema`, itself included. */
function* schemasIn(schema: unknown): Generator<Schema> {
    if (Array.isArray(schema)) for (const s of schema) yield* schemasIn(s);
    else if (schema && typeof schema === "object") {
        yield schema as Schema;
        for (const s of Object.values(schema)) yield* schemasIn(s);
    }
}

/** Every property the schema describes, by name. */
const propertiesIn = (schema: unknown): [string, Schema][] =>
    [...schemasIn(schema)].flatMap((s) => Object.entries((s.properties ?? {}) as Record<string, Schema>));

/** The schema, but refusing the properties it doesn't describe, which readers would ignore. */
function closed(): Schema {
    const schema = structuredClone(SCHEMA) as Schema;
    for (const s of [...schemasIn(schema)]) if (s.type === "object") s.additionalProperties = false;
    return schema;
}

describe("the Blueprint's schema", () => {
    const validate = new Ajv2020({ allErrors: true }).compile(closed());
    /** What the schema says is wrong with the Blueprint, as its file is read. */
    const problems = (blueprint: Blueprint) => (validate(JSON.parse(blueprintText(blueprint))) ? [] : validate.errors);

    test("takes every Blueprint, and describes every property in it", () => {
        expect(problems(alone(7, ORDERING))).toEqual([]);
        expect(problems(alone(3, PROCESS_LEVEL))).toEqual([]);
        expect(problems(alone(1, emptyModel()))).toEqual([]);
        for (const numbers of [[MENU, ORDER], [ORDER], [ORDER, DELIVERY], [MENU, ORDER, DELIVERY]]) {
            const chosen = choose(numbers, pizzaRoomWithDelivery());
            expect(problems(blueprintOf(chosen))).toEqual([]);
            expect(problems(blueprintOf(chosen, ["web application", "CLI"]))).toEqual([]);
        }
        // A Read Model of another Component than its Domain Event.
        const delivery: Change[] = [
            { op: "add_element", id: "r1", kind: "read_model", label: "Open Deliveries" },
            { op: "add_link", from: "e1", to: "r1" },
        ];
        const lagging = choose([ORDER, DELIVERY], pizzaRoomWithDelivery({ delivery }));
        expect(problems(blueprintOf(lagging, ["web application", "CLI"]))).toEqual([]);
        expect(problems(referring(ORDERING))).toEqual([]);
        const eventSourced: Change[] = [
            { op: "set_storage_style", id: "k2", storageStyle: "event_sourced" },
            { op: "add_field", id: "progress", of: "k2", name: "progress", type: "group" },
            { op: "add_field", id: "sent", of: "k2", parent: "progress", name: "sent", type: "yes_no" },
            { op: "set_implied_field", domainEvent: "e2", text: "It starts at no.", field: "sent" },
        ];
        const withStyle = choose([MENU, ORDER], pizzaRoomWithDelivery({ order: eventSourced }));
        expect(problems(blueprintOf(withStyle, ["web application", "CLI"]))).toEqual([]);
        const toAggregate: Change = {
            op: "add_field",
            id: "ref",
            of: "c1",
            name: "owner ID",
            type: "id",
            identifies: "Owner",
            refersTo: ORDERING.elements.find((e) => e.kind === "component")!.id,
        };
        expect(problems(alone(7, applyChanges(ORDERING, [toAggregate])))).toEqual([]);
        const known: Change = { op: "add_field", id: "known", of: "a1", name: "customer ID", type: "text" };
        expect(problems(alone(7, applyChanges(ORDERING, [known])))).toEqual([]);
        const supplied = applyChanges(ORDERING, [
            known,
            { op: "set_actor_origin", actor: "a1", of: "c1", field: "f1", origin: "from_actor", fromField: "known" },
            { op: "set_actor_origin", actor: "a1", of: "c1", field: "f2", origin: "left_out" },
        ]);
        expect(JSON.stringify(alone(7, supplied).platforms)).toContain('"leavesOut":["size"]');
        expect(problems(alone(7, supplied))).toEqual([]);
        expect(problems(referring(emptyModel()))).toEqual([]);
        const boundedContext = { ...DEFAULT_CONTEXT, modules: [{ number: 1, name: "Orders" }] };
        const inModule = (id: string): Change => ({ op: "set_module", id, module: 1 });
        const divided = applyChanges(ORDERING, [inModule("k1"), inModule("p1")], {
            room: { number: 7, models: [{ number: 7, boundedContext, model: ORDERING }] },
        });
        const withModule = blueprintOf(choose([7], [{ number: 7, boundedContext, model: divided }]));
        expect(JSON.stringify(withModule).split('"module":')).toHaveLength(3);
        expect(problems(withModule)).toEqual([]);
    });

    test("refuses a Command without its handler, and a reason it doesn't list", () => {
        const { handledBy: _, ...unhandled } = alone(3, PROCESS_LEVEL).models[0]!.eventStorming.commands[0]!;
        const withCommand = (command: object) => {
            const blueprint = JSON.parse(blueprintText(alone(3, PROCESS_LEVEL)));
            blueprint.models[0].eventStorming.commands = [command];
            return blueprint;
        };
        expect(validate(withCommand(unhandled))).toBe(false);
        expect(
            validate(withCommand({ ...unhandled, handledBy: "m3/shop", marks: [{ mark: "gap", reason: "no idea" }] })),
        ).toBe(false);
        expect(validate(withCommand({ ...unhandled, handledBy: "m3/shop", marks: [{ mark: "gap" }] }))).toBe(false);
    });

    test("is found at the address a Blueprint names", () => {
        expect(SCHEMA.$id).toBe(alone(1, emptyModel()).$schema);
    });

    test("explains every property", () => {
        const properties = propertiesIn(SCHEMA);
        expect(properties.length).toBeGreaterThan(30);
        const unexplained = properties.filter(([, schema]) => !schema.description).map(([name]) => name);
        expect(unexplained).toEqual([]);
    });

    test("lets readers ignore properties they don't know", () => {
        const open = new Ajv2020().compile(SCHEMA);
        expect(open({ ...alone(7, ORDERING), deployments: [] })).toBe(true);
    });
});
