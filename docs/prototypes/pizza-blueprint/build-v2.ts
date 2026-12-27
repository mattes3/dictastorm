// PROTOTYPE, throw away. The second version of the pizza Blueprint: the first one plus what was decided after the first run (#70).
// Run: `bun docs/prototypes/pizza-blueprint/build-v2.ts` writes web-v2/ and cli-v2/ `pizza.blueprint.json`.
import { about, menuModel, orderModel, platform } from "./build";

// biome-ignore lint/suspicious/noExplicitAny: a prototype that patches hand-written JSON
type Json = any;
const menu: Json = structuredClone(menuModel);
const order: Json = structuredClone(orderModel);
const byId = (list: Json[], id: string): Json => {
    const found = list.find((x) => x.id === id || x.from === id);
    if (!found) throw new Error(`No ${id}`);
    return found;
};
const ID = (name: string, identifies: string, refersTo?: string) => ({
    name,
    type: "ID",
    identifies,
    ...(refersTo && { refersTo }),
});
const orderId = ID("order ID", "Order", "m7/k2/aggregate");
const pizzaId = ID("pizza ID", "Pizza", "m4/k1/pizza");
const noSteps = { mark: "steps not described" };

const about2 = `${about}
Creation: 'onAggregate' says whether an operation 'creates' the aggregate, 'changes' an existing one, or 'creates if missing'. An operation that creates one gives it a new ID made by the application, unless an input has that ID, and its result is that ID. If an operation changes an aggregate that doesn't exist, that is 'not found'. 'onlyOne' means that there is exactly one such aggregate, so it needs no ID outside.
Origins: 'inputs' of an operation of the aggregate name the place each one comes 'from'. 'reads' lists the Read Models that an operation of an Application Service or a Projection uses, also those of other modules.
A Projection uses only its Domain Event, the Read Model's own fields and what it reads. If a step needs anything else, that is a gap: ask, and store nothing extra.
Rejections: a broken Invariant of an aggregate or an Entity leads to the Rejection that is named at the rule. If parsing would break an Invariant of a Value Object, that is 'invalid data'. An operation lists only Rejections of its own. If it has no such list, none were dictated.
A relation is written at both ends, for example 'issuedBy' and 'issues'. Both always say the same.`;

// No 'rejections: []' any more: a missing list means that none were dictated.
const dropRejections = (value: Json): void => {
    if (value === null || typeof value !== "object") return;
    delete value.rejections;
    for (const inner of Object.values(value)) dropRejections(inner);
};
dropRejections(menu);
dropRejections(order);

// ---------- Menu: there is only one, and a duplicate has a named Rejection ----------
const menuModule = menu.ddd.modules[0];
Object.assign(menuModule.application.applicationServices[0].operations[0], {
    onAggregate: "creates if missing",
    reads: [],
});
const menuAggregate = menuModule.domain.aggregate;
menuAggregate.onlyOne = true;
menuAggregate.rules = [{ rule: "No two pizzas have the same name and size.", rejection: "Pizza Already on Menu" }];
delete menuAggregate.operations[0].inputsFrom;
menuAggregate.operations[0].inputs = ["name", "price", "size"].map((field) => ({ field, from: "m4/c1" }));
menu.eventStorming.readModels[0].seenBy = [{ actor: "m7/a1", toIssue: "m7/c1" }];

// ---------- Shopping Cart: the first pizza creates it, the price comes from the Menu ----------
const cart = byId(order.ddd.modules, "m7/k1");
Object.assign(cart.application.applicationServices[0].operations[0], { onAggregate: "creates if missing", reads: [] });
cart.application.readModels[0].projections = [
    {
        domainEvent: "m7/e1",
        reads: ["m4/r1"],
        steps: [
            "Raise the quantity of the line for this pizza, or add a new line.",
            "The total is the sum of price times quantity, with the price from the Menu.",
        ],
    },
];
cart.domain.aggregate.fields.unshift(ID("shopping cart ID", "Shopping Cart"));
cart.domain.aggregate.rules = [
    { rule: "Each pizza has at most one Line Item.", rejection: "Pizza Already in Cart" },
    {
        rule: "A Shopping Cart holds at most 20 pizzas in total, all Line Items taken together.",
        rejection: "Cart Full",
    },
];
const addPizza = cart.domain.aggregate.operations[0];
delete addPizza.inputsFrom;
addPizza.inputs = ["pizza ID", "quantity", "special wishes"].map((field) => ({ field, from: "m7/c1" }));

// ---------- Order: takes its lines from the Shopping Cart and remembers what is baked ----------
const es = order.eventStorming;
es.commands.push({
    id: "m7/c4",
    name: "Record Baked Pizza",
    issuedBy: ["m7/p2"],
    handledBy: "m7/k2",
    fields: [orderId, pizzaId],
});
Object.assign(byId(es.domainEvents, "m7/e3"), { updates: [], triggers: ["m7/p2"] });
es.domainEvents.push({
    id: "m7/e4",
    name: "Order Baked",
    resultsFrom: "m7/c4",
    updates: ["m7/r3"],
    triggers: [],
    fields: [orderId],
});
es.policies.push({ id: "m7/p2", name: "Record Every Baked Pizza", triggeredBy: ["m7/e3"], issues: ["m7/c4"] });
byId(es.readModels, "m7/r3").builtFrom = ["m7/e2", "m7/e4"];
Object.assign(byId(es.components, "m7/k2"), { handles: ["m7/c2", "m7/c4"], produces: ["m7/e2", "m7/e4"] });

const orders = byId(order.ddd.modules, "m7/k2");
const service = orders.application.applicationServices[0];
Object.assign(service.operations[0], { onAggregate: "creates", reads: ["m7/r2"], result: ID("order ID", "Order") });
service.operations.push({
    id: "m7/c4/operation",
    from: "m7/c4",
    name: "Record Baked Pizza",
    input: "m7/c4",
    onAggregate: "changes",
    reads: [],
    calls: ["m7/k2/aggregate/record-baked-pizza"],
    publishes: ["m7/e4"],
    marks: [noSteps],
});
orders.application.readModels[0].projections = [
    { domainEvent: "m7/e2", reads: [], steps: ["Set the status to placed."] },
    { domainEvent: "m7/e4", reads: [], steps: ["Set the status to baked."] },
];
const aggregate = orders.domain.aggregate;
aggregate.fields.unshift(ID("order ID", "Order"));
aggregate.rules = [
    {
        rule: "An Order has at least one Order Line.",
        marks: [{ mark: "gap", reason: "rejection not named" }],
    },
];
const place = aggregate.operations[0];
delete place.inputsFrom;
delete place.marks;
place.inputs = [
    { field: "lines", from: "m7/r2" },
    { field: "delivery address", from: "m7/c2" },
];
place.steps = ["Take over the lines. None of them is baked yet."];
aggregate.operations.push({
    id: "m7/k2/aggregate/record-baked-pizza",
    name: "Record Baked Pizza",
    inputs: [{ field: "pizza ID", from: "m7/c4" }],
    handsOver: ["m7/e4"],
    steps: ["Mark the Order Line for this pizza as baked.", "Hand over Order Baked only if all Order Lines are baked."],
});
orders.domain.valueObjects[0].fields.push({ name: "baked", type: "yes/no" });
order.ddd.modules.push({
    id: "m7/p2/module",
    from: "m7/p2",
    name: "Record Every Baked Pizza",
    application: {
        applicationServices: [
            {
                name: "Record Every Baked Pizza Service",
                operations: [
                    {
                        id: "m7/p2/on-e3",
                        from: "m7/p2",
                        name: "On Pizza Baked",
                        input: "m7/e3",
                        issues: ["m7/c4"],
                        steps: ["Issue Record Baked Pizza for the same Order and pizza."],
                    },
                ],
            },
        ],
        readModels: [],
    },
    domain: { valueObjects: [], domainServices: [], factories: [] },
});

for (const [dir, archetype] of [
    ["web-v2", "web application"],
    ["cli-v2", "CLI"],
] as const) {
    const p: Json = structuredClone(platform(archetype));
    const inbound = p.adapters.find((a: Json) => a.kind === "Inbound Event Adapter");
    delete inbound.runsProjectionsOf;
    inbound.calls = "m7/p2/on-e3";
    p.eventBus.publishes.push("m7/e4");
    const file = {
        $schema: "https://dictastorm.de/app/schemas/blueprint/1.json",
        schemaVersion: 1,
        about: about2,
        models: [menu, order],
        platforms: [p],
    };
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
