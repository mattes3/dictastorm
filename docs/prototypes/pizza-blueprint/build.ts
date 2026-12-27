// PROTOTYPE, throw away. Answers "Try the pizza export on a coding agent" (issue #70, map #61).
// The pizza Blueprint, written by hand in the format decided in #68. Nothing here is computed from a Model.
// Run: `bun docs/prototypes/pizza-blueprint/build.ts` writes web/ and cli/ `pizza.blueprint.json` and checks that every ID resolves.

const gap = (reason: string) => ({ mark: "gap", reason });
const noSteps = { mark: "steps not described" };
const rule = (topic: string) => ({ mark: "mapping rule needed", topic });
const id = (name: string, identifies: string, refersTo?: string) => ({
    name,
    type: "ID",
    identifies,
    ...(refersTo && { refersTo }),
});

export const about = [
    "This Blueprint describes one application. It has three Layers. The Event Storming Layer says what happens, the DDD Layer says which modules and objects do it, and the Platform Layer says how calls enter and leave the modules.",
    "Each fact stands in one place. Other places refer to it by ID. 'from' names the Element on an upper Layer that something was computed from. 'original' means: this is the same Element as the one with that ID in another Model, which has the name and the fields.",
    "Marks say what is unknown. 'gap': the structure is undecided. Ask, don't invent. 'steps not described': the structure is there, the logic isn't. Write the signature and a marked placeholder. 'mapping rule needed': the technology is open on purpose. Follow the developer's mapping rules.",
    "A Hot Spot is an open question of the people who made the Model. Ask, don't invent. An empty list means 'deliberately nothing'.",
    "A field is required unless it says 'optional'. A field has a 'type', or 'fields' if it is a group, or 'holds' if it holds a Value Object or an Entity.",
    "Business Rules on an aggregate, an Entity or a Value Object are Invariants and always hold. Business Rules on an operation apply to that operation only.",
    "An operation of an Application Service finds the aggregates and calls their operations. Then, in one transaction, it adds the changed aggregates to the repository and runs the Projections. After the transaction it publishes the Domain Events that the aggregates handed to it. After a Rejection nothing is stored or published. If a Policy issued the Command, the Rejection is only logged.",
    "Adding to a repository replaces an aggregate with the same ID. Removing one that is gone is no error.",
].join("\n");

export const menuModel = {
    id: "m4",
    title: "Menu",
    eventStorming: {
        actors: [{ id: "m4/a1", name: "Pizza Baker", issues: ["m4/c1"], sees: [] }],
        commands: [
            {
                id: "m4/c1",
                name: "Put Pizza on Menu",
                issuedBy: ["m4/a1"],
                handledBy: "m4/k1",
                fields: [
                    { name: "name", type: "text" },
                    { name: "price", type: "amount of money" },
                    { name: "size", type: "choice", values: ["small", "medium", "large"] },
                ],
            },
        ],
        domainEvents: [
            {
                id: "m4/e1",
                name: "Pizza Put on Menu",
                resultsFrom: "m4/c1",
                updates: ["m4/r1"],
                triggers: [],
                fields: [
                    id("pizza ID", "Pizza", "m4/k1/pizza"),
                    { name: "name", type: "text" },
                    { name: "price", type: "amount of money" },
                    { name: "size", type: "choice", values: ["small", "medium", "large"] },
                ],
            },
        ],
        policies: [],
        readModels: [
            {
                id: "m4/r1",
                name: "Menu",
                builtFrom: ["m4/e1"],
                seenBy: [],
                fields: [
                    {
                        name: "pizzas",
                        list: true,
                        fields: [
                            id("pizza ID", "Pizza", "m4/k1/pizza"),
                            { name: "name", type: "text" },
                            { name: "price", type: "amount of money" },
                            { name: "size", type: "choice", values: ["small", "medium", "large"] },
                        ],
                    },
                ],
            },
        ],
        components: [{ id: "m4/k1", name: "Menu", handles: ["m4/c1"], produces: ["m4/e1"] }],
        systems: [],
        hotSpots: [],
    },
    ddd: {
        modules: [
            {
                id: "m4/k1/module",
                from: "m4/k1",
                name: "Menu",
                application: {
                    applicationServices: [
                        {
                            name: "Menu Service",
                            operations: [
                                {
                                    id: "m4/c1/operation",
                                    from: "m4/c1",
                                    name: "Put Pizza on Menu",
                                    input: "m4/c1",
                                    calls: ["m4/k1/aggregate/put-pizza-on-menu"],
                                    publishes: ["m4/e1"],
                                    rejections: [],
                                    marks: [noSteps],
                                },
                            ],
                        },
                    ],
                    readModels: [
                        {
                            from: "m4/r1",
                            lookup: { onlyOne: true },
                            projections: [{ domainEvent: "m4/e1", steps: ["Add the pizza to the pizzas."] }],
                        },
                    ],
                },
                domain: {
                    aggregate: {
                        id: "m4/k1/aggregate",
                        name: "Menu",
                        fields: [{ name: "pizzas", list: true, holds: "m4/k1/pizza" }],
                        rules: ["No two pizzas have the same name and size."],
                        operations: [
                            {
                                id: "m4/k1/aggregate/put-pizza-on-menu",
                                name: "Put Pizza on Menu",
                                inputsFrom: "m4/c1",
                                handsOver: ["m4/e1"],
                                rejections: [],
                                marks: [noSteps],
                            },
                        ],
                    },
                    entities: [
                        {
                            id: "m4/k1/pizza",
                            name: "Pizza",
                            fields: [
                                id("pizza ID", "Pizza"),
                                { name: "name", type: "text" },
                                { name: "price", type: "amount of money" },
                                { name: "size", type: "choice", values: ["small", "medium", "large"] },
                            ],
                            rules: [],
                            operations: [],
                        },
                    ],
                    valueObjects: [],
                    domainServices: [],
                    factories: [],
                    repository: {
                        id: "m4/k1/repository",
                        name: "Menu Repository",
                        operations: ["Find by ID", "Add", "Remove"],
                        finders: [],
                    },
                },
            },
        ],
    },
};

export const orderModel = {
    id: "m7",
    title: "Order a Pizza",
    eventStorming: {
        actors: [{ id: "m7/a1", name: "Customer", issues: ["m7/c1", "m7/c2"], sees: ["m7/r1", "m7/r2", "m7/r3"] }],
        commands: [
            {
                id: "m7/c1",
                name: "Add Pizza to Shopping Cart",
                issuedBy: ["m7/a1"],
                handledBy: "m7/k1",
                fields: [
                    id("shopping cart ID", "Shopping Cart", "m7/k1/aggregate"),
                    id("pizza ID", "Pizza", "m4/k1/pizza"),
                    { name: "quantity", type: "whole number" },
                    { name: "special wishes", optional: true, marks: [gap("type undecided")] },
                ],
            },
            {
                id: "m7/c2",
                name: "Place Order",
                issuedBy: ["m7/a1"],
                handledBy: "m7/k2",
                fields: [
                    id("shopping cart ID", "Shopping Cart", "m7/k1/aggregate"),
                    {
                        name: "delivery address",
                        fields: [
                            { name: "street", type: "text" },
                            { name: "postal code", type: "text" },
                            { name: "city", type: "text" },
                        ],
                    },
                ],
            },
            {
                id: "m7/c3",
                name: "Bake Pizza",
                issuedBy: ["m7/p1"],
                handledBy: "m7/s1",
                fields: [
                    id("order ID", "Order", "m7/k2/aggregate"),
                    id("pizza ID", "Pizza", "m4/k1/pizza"),
                    { name: "quantity", type: "whole number" },
                ],
            },
        ],
        domainEvents: [
            {
                id: "m7/e1",
                name: "Pizza Added",
                resultsFrom: "m7/c1",
                updates: ["m7/r2"],
                triggers: [],
                fields: [
                    id("shopping cart ID", "Shopping Cart", "m7/k1/aggregate"),
                    id("pizza ID", "Pizza", "m4/k1/pizza"),
                    { name: "quantity", type: "whole number" },
                ],
            },
            {
                id: "m7/e2",
                name: "Order Placed",
                resultsFrom: "m7/c2",
                updates: ["m7/r3"],
                triggers: ["m7/p1"],
                referredToBy: [{ model: "Delivery", outsideThisExport: true }],
                fields: [
                    id("order ID", "Order", "m7/k2/aggregate"),
                    {
                        name: "lines",
                        list: true,
                        fields: [id("pizza ID", "Pizza", "m4/k1/pizza"), { name: "quantity", type: "whole number" }],
                    },
                    {
                        name: "delivery address",
                        fields: [
                            { name: "street", type: "text" },
                            { name: "postal code", type: "text" },
                            { name: "city", type: "text" },
                        ],
                    },
                ],
            },
            {
                id: "m7/e3",
                name: "Pizza Baked",
                resultsFrom: "m7/c3",
                updates: ["m7/r3"],
                triggers: [],
                fields: [id("order ID", "Order", "m7/k2/aggregate"), id("pizza ID", "Pizza", "m4/k1/pizza")],
            },
        ],
        policies: [{ id: "m7/p1", name: "Bake Every Ordered Pizza", triggeredBy: ["m7/e2"], issues: ["m7/c3"] }],
        readModels: [
            { id: "m7/r1", original: "m4/r1", seenBy: [{ actor: "m7/a1", toIssue: "m7/c1" }] },
            {
                id: "m7/r2",
                name: "Shopping Cart",
                builtFrom: ["m7/e1"],
                seenBy: [{ actor: "m7/a1", toIssue: "m7/c2" }],
                fields: [
                    { name: "lines", list: true, holds: "m7/k1/line-item" },
                    { name: "total", type: "amount of money" },
                ],
            },
            {
                id: "m7/r3",
                name: "Order Status",
                builtFrom: ["m7/e2", "m7/e3"],
                seenBy: [{ actor: "m7/a1" }],
                fields: [
                    id("order ID", "Order", "m7/k2/aggregate"),
                    { name: "status", type: "choice", values: ["placed", "baked"] },
                ],
            },
        ],
        components: [
            { id: "m7/k1", name: "Shopping Cart", handles: ["m7/c1"], produces: ["m7/e1"] },
            { id: "m7/k2", name: "Order", handles: ["m7/c2"], produces: ["m7/e2"] },
        ],
        systems: [{ id: "m7/s1", name: "Kitchen", handles: ["m7/c3"], produces: ["m7/e3"] }],
        hotSpots: [
            {
                id: "m7/h1",
                text: "May a Customer still add pizzas to a Shopping Cart that was already ordered?",
                attachedTo: "m7/c1",
            },
        ],
    },
    ddd: {
        modules: [
            {
                id: "m7/k1/module",
                from: "m7/k1",
                name: "Shopping Cart",
                application: {
                    applicationServices: [
                        {
                            name: "Shopping Cart Service",
                            operations: [
                                {
                                    id: "m7/c1/operation",
                                    from: "m7/c1",
                                    name: "Add Pizza to Shopping Cart",
                                    input: "m7/c1",
                                    calls: ["m7/k1/aggregate/add-pizza"],
                                    publishes: ["m7/e1"],
                                    rejections: ["Cart Full"],
                                    marks: [noSteps],
                                },
                            ],
                        },
                    ],
                    readModels: [
                        {
                            from: "m7/r2",
                            lookup: {
                                inputs: [id("shopping cart ID", "Shopping Cart", "m7/k1/aggregate")],
                            },
                            projections: [{ domainEvent: "m7/e1", marks: [noSteps] }],
                        },
                    ],
                },
                domain: {
                    aggregate: {
                        id: "m7/k1/aggregate",
                        name: "Shopping Cart",
                        fields: [{ name: "line items", list: true, holds: "m7/k1/line-item" }],
                        rules: [
                            "Each pizza has at most one Line Item.",
                            "A Shopping Cart holds at most 20 pizzas in total, all Line Items taken together. Otherwise: Cart Full.",
                        ],
                        operations: [
                            {
                                id: "m7/k1/aggregate/add-pizza",
                                name: "Add Pizza to Shopping Cart",
                                inputsFrom: "m7/c1",
                                handsOver: ["m7/e1"],
                                rejections: ["Cart Full"],
                                steps: [
                                    "Find the Line Item for this pizza.",
                                    "If there is one, replace it by one with the increased quantity.",
                                    "Otherwise add a new Line Item.",
                                ],
                            },
                        ],
                    },
                    entities: [],
                    valueObjects: [
                        {
                            id: "m7/k1/line-item",
                            name: "Line Item",
                            fields: [
                                id("pizza ID", "Pizza", "m4/k1/pizza"),
                                { name: "quantity", type: "whole number" },
                            ],
                            rules: ["The quantity is at least 1."],
                            operations: [
                                {
                                    name: "Increase Quantity",
                                    inputs: [{ name: "by", type: "whole number" }],
                                    result: { holds: "m7/k1/line-item" },
                                    rejections: [],
                                    marks: [noSteps],
                                },
                            ],
                        },
                    ],
                    domainServices: [],
                    factories: [],
                    repository: {
                        id: "m7/k1/repository",
                        name: "Shopping Cart Repository",
                        operations: ["Find by ID", "Add", "Remove"],
                        finders: [],
                    },
                },
            },
            {
                id: "m7/k2/module",
                from: "m7/k2",
                name: "Order",
                application: {
                    applicationServices: [
                        {
                            name: "Order Service",
                            operations: [
                                {
                                    id: "m7/c2/operation",
                                    from: "m7/c2",
                                    name: "Place Order",
                                    input: "m7/c2",
                                    calls: ["m7/k2/aggregate/place-order"],
                                    publishes: ["m7/e2"],
                                    rejections: [],
                                    marks: [noSteps],
                                },
                            ],
                        },
                    ],
                    readModels: [
                        {
                            from: "m7/r3",
                            lookup: { inputs: [id("order ID", "Order", "m7/k2/aggregate")] },
                            projections: [
                                { domainEvent: "m7/e2", steps: ["Set the status to placed."] },
                                { domainEvent: "m7/e3", steps: ["Set the status to baked when all pizzas are baked."] },
                            ],
                        },
                    ],
                },
                domain: {
                    aggregate: {
                        id: "m7/k2/aggregate",
                        name: "Order",
                        fields: [
                            { name: "lines", list: true, holds: "m7/k2/order-line" },
                            {
                                name: "delivery address",
                                fields: [
                                    { name: "street", type: "text" },
                                    { name: "postal code", type: "text" },
                                    { name: "city", type: "text" },
                                ],
                            },
                        ],
                        rules: ["An Order has at least one Order Line."],
                        operations: [
                            {
                                id: "m7/k2/aggregate/place-order",
                                name: "Place Order",
                                inputsFrom: "m7/c2",
                                handsOver: ["m7/e2"],
                                rejections: [],
                                marks: [noSteps],
                            },
                        ],
                    },
                    entities: [],
                    valueObjects: [
                        {
                            id: "m7/k2/order-line",
                            name: "Order Line",
                            fields: [
                                id("pizza ID", "Pizza", "m4/k1/pizza"),
                                { name: "quantity", type: "whole number" },
                            ],
                            rules: [],
                            operations: [],
                        },
                    ],
                    domainServices: [],
                    factories: [],
                    repository: {
                        id: "m7/k2/repository",
                        name: "Order Repository",
                        operations: ["Find by ID", "Add", "Remove"],
                        finders: [],
                    },
                },
            },
            {
                id: "m7/p1/module",
                from: "m7/p1",
                name: "Bake Every Ordered Pizza",
                application: {
                    applicationServices: [
                        {
                            name: "Bake Every Ordered Pizza Service",
                            operations: [
                                {
                                    id: "m7/p1/on-e2",
                                    from: "m7/p1",
                                    name: "On Order Placed",
                                    input: "m7/e2",
                                    issues: ["m7/c3"],
                                    steps: ["Issue one Bake Pizza for each line of the Order."],
                                },
                            ],
                        },
                    ],
                    readModels: [],
                },
                domain: { valueObjects: [], domainServices: [], factories: [] },
            },
        ],
    },
};

// The one list of crossings, with one column per archetype (#65).
export const platform = (archetype: "web application" | "CLI") => {
    const web = archetype === "web application";
    const command = web ? "HTTP adapter" : "stdin adapter";
    const answer = web ? "HTTP answer" : "stdout";
    return {
        archetype,
        adapters: [
            { kind: command, actor: "m4/a1", parses: "m4/c1", calls: "m4/c1/operation", answersWith: [] },
            { kind: command, actor: "m7/a1", parses: "m7/c1", calls: "m7/c1/operation", answersWith: ["m7/r2"] },
            { kind: command, actor: "m7/a1", parses: "m7/c2", calls: "m7/c2/operation", answersWith: ["m7/r3"] },
            { kind: answer, actor: "m7/a1", shows: "m4/r1" },
            { kind: answer, actor: "m7/a1", shows: "m7/r2" },
            { kind: answer, actor: "m7/a1", shows: "m7/r3" },
            {
                kind: "event subscription adapter",
                domainEvent: "m7/e2",
                calls: "m7/p1/on-e2",
                ...(!web && { finishedBeforeProgramEnds: true }),
            },
            {
                kind: "Inbound Event Adapter",
                as: web ? "HTTP endpoint" : "a call that reads stdin",
                domainEvent: "m7/e3",
                sentBy: "m7/s1",
                runsProjectionsOf: ["m7/r3"],
            },
            {
                kind: "Outbound Event Adapter",
                domainEvent: "m7/e2",
                goesTo: "Model Delivery, outside this export",
                marks: [rule("messaging")],
            },
            { kind: "Gateway", system: "m7/s1", operations: ["m7/c3"], marks: [rule("Kitchen")] },
            { kind: "repository adapter", implements: "m4/k1/repository", marks: [rule("database")] },
            { kind: "repository adapter", implements: "m7/k1/repository", marks: [rule("database")] },
            { kind: "repository adapter", implements: "m7/k2/repository", marks: [rule("database")] },
        ],
        eventBus: { publishes: ["m4/e1", "m7/e1", "m7/e2"], ...(!web && { inTheSameProcess: true }) },
        errors: web
            ? {
                  "invalid data": "400",
                  "not found": "404",
                  rejection: "409 with its name",
                  "technical error": "500 without details",
              }
            : {
                  "invalid data": "stderr, exit code 2",
                  "not found": "stderr, exit code 1",
                  rejection: "stderr, exit code 1, with its name",
                  "technical error": "stderr, exit code 3",
              },
    };
};

const blueprint = (archetype: "web application" | "CLI") => ({
    $schema: "https://dictastorm.de/app/schemas/blueprint/1.json",
    schemaVersion: 1,
    about,
    models: [menuModel, orderModel],
    platforms: [platform(archetype)],
});

for (const [dir, archetype] of [
    ["web", "web application"],
    ["cli", "CLI"],
] as const) {
    const file = blueprint(archetype);
    const defined = new Set<string>();
    const used = new Set<string>();
    JSON.stringify(file, (key, value) => {
        if (typeof value === "string" && /^m\d+(\/|$)/.test(value)) (key === "id" ? defined : used).add(value);
        return value;
    });
    const dangling = [...used].filter((u) => !defined.has(u));
    if (dangling.length) throw new Error(`Unresolved IDs: ${dangling.join(", ")}`);
    await Bun.write(`${import.meta.dir}/${dir}/pizza.blueprint.json`, `${JSON.stringify(file, null, 2)}\n`);
}
