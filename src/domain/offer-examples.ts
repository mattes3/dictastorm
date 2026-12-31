// A place for each sort of sentence that `offered-sentences.ts` offers, and the changes that each sentence means. Only
// tests use them, and the trial that dictates each sentence to Claude.

import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { type OfferedSentence, offeredInBox, offeredInDiagram, offeredInPanel } from "./offered-sentences";
import { DELIVERY, MENU, ORDER, pizzaRoomWithDelivery, resolvedIn } from "./pizza-models";
import type { RoomModel } from "./references";

export interface OfferExample {
    /** The place, in words. */
    about: string;
    /** The number of the Model in its Room. */
    number: number;
    /** The Room's Models as they are stored. */
    models: RoomModel[];
    /** The ID of the Element whose inside is open, or null for a View. */
    inside: string | null;
    /** What is offered at the place, given the Model with its references resolved. */
    offered: (model: Model) => OfferedSentence[];
    /** The changes that each sentence means, by what it adds, in the order of the sentences. */
    means: Record<string, Change[]>;
}

type AddField = Extract<Change, { op: "add_field" }>;
const text = (of: string, name = "comment", more: Partial<AddField> = {}): Change[] => [
    { op: "add_field", id: "new-field", of, name, type: "text", ...more },
];
const customerId = (id: string): Change[] => [
    { op: "add_field", id, of: "a1", name: "customer ID", type: "id", identifies: "Customer" },
];
const element = (kind: Extract<Change, { op: "add_element" }>["kind"], label: string, more = {}): Change => ({
    op: "add_element",
    id: `new-${kind}`,
    kind,
    label,
    ...more,
});
const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });

/** What the sentences about an operation mean, given its place. */
const steps = (of: string, on?: string): Change[] => [
    { op: "add_step", id: "new-step-1", of, on, text: "Check the quantity." },
    { op: "add_step", id: "new-step-2", of, on, text: "Save it." },
];
const rule = (of: string, more: { on?: string; rejection?: string } = {}): Change[] => [
    { op: "add_rule", id: "new-rule", of, text: "It is only allowed during opening hours.", ...more },
];
const operationMeans = (of: string): Record<string, Change[]> => ({
    Steps: steps(of),
    "Business Rule": rule(of),
    Rejection: [{ op: "add_rejection", of, name: "Shop Closed" }],
});
const result = (of: string) => ({
    Result: text(of, "amount", { part: "result", type: "amount_of_money" }),
});
const operation = (of: string, name: string): Change[] => [{ op: "add_operation", id: "new-operation", of, name }];

const dddElement = (
    belongsTo: string,
    kind: Extract<Change, { op: "add_ddd_element" }>["kind"],
    name: string,
    creates?: string,
): Change => ({ op: "add_ddd_element", id: "new-ddd", belongsTo, kind, name, creates });
const valueObject = (belongsTo: string, name = "Line Item"): Change[] => [
    dddElement(belongsTo, "value_object", name),
    { op: "add_field", id: "new-quantity", of: "new-ddd", name: "quantity", type: "whole_number" },
    { op: "add_field", id: "new-price", of: "new-ddd", name: "price", type: "amount_of_money" },
];

/** An example in the pizza Room, after these changes to its Models. */
const inPizzaRoom = (
    about: string,
    number: number,
    inside: string | null,
    offered: OfferExample["offered"],
    means: OfferExample["means"],
    changes: Parameters<typeof pizzaRoomWithDelivery>[0] = {},
): OfferExample => ({ about, number, models: pizzaRoomWithDelivery(changes), inside, offered, means });

const alone = (
    about: string,
    changes: Change[],
    inside: string | null,
    offered: OfferExample["offered"],
    means: OfferExample["means"],
): OfferExample => ({
    about,
    number: 1,
    models: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: applyChanges(emptyModel(), changes) }],
    inside,
    offered,
    means,
});

const find = (model: Model, id: string) => model.elements.find((e) => e.id === id)!;
const diagram = (inside: string | null) => (model: Model) =>
    offeredInDiagram(model, inside === null ? null : find(model, inside)).sentences;
const box = (inside: string, id: string) => (model: Model) =>
    offeredInBox(model, find(model, inside), id)?.sentences ?? [];
const panel = (id: string) => (model: Model) => offeredInPanel(model, find(model, id));

const SHOP: Change[] = [
    { op: "add_element", id: "shop", kind: "system", label: "Pizza Shop", systemUnderDesign: true },
    { op: "add_element", id: "place", kind: "command", label: "Place Order" },
    link("place", "shop"),
    { op: "add_element", id: "menu", kind: "read_model", label: "Menu" },
    { op: "add_element", id: "month", kind: "domain_event", label: "Month Closed" },
];
/** A Component that calculates and keeps nothing, with a Value Object. */
const CALCULATOR: Change[] = [
    { op: "add_element", id: "calculator", kind: "component", label: "Price Calculator" },
    { op: "set_keeps_data", id: "calculator", keepsData: false },
    { op: "add_ddd_element", id: "price", belongsTo: "calculator", kind: "value_object", name: "Price" },
];

export const OFFER_EXAMPLES: OfferExample[] = [
    alone("a View of an empty Model", [], null, diagram(null), {
        Policy: [
            element("domain_event", "Order Placed"),
            element("policy", "Bake Every Pizza"),
            element("command", "Bake Pizza"),
            link("new-domain_event", "new-policy"),
            link("new-policy", "new-command"),
        ],
        "Read Model": [
            element("actor", "Customer"),
            element("read_model", "Order Status"),
            link("new-read_model", "new-actor"),
        ],
        Component: [
            element("component", "Delivery"),
            element("command", "Assign Driver"),
            link("new-command", "new-component"),
        ],
        "Hot Spot": [element("hot_spot", "What happens when the oven breaks down?")],
    }),
    inPizzaRoom("a View", ORDER, null, diagram(null), {
        Policy: [element("policy", "Bake Pizza on Addition"), link("e1", "new-policy"), link("new-policy", "c3")],
        "Read Model": [element("read_model", "Order Overview"), link("new-read_model", "a1")],
        Component: [
            element("component", "Delivery"),
            element("command", "Assign Driver"),
            link("new-command", "new-component"),
        ],
        "Hot Spot": [element("hot_spot", "What happens when the oven breaks down?")],
    }),
    alone("a View with a Command that goes to the System under Design", SHOP, null, diagram(null), {
        Policy: [
            element("policy", "Bake Every Pizza"),
            element("command", "Bake Pizza"),
            link("month", "new-policy"),
            link("new-policy", "new-command"),
        ],
        "Read Model": [
            element("actor", "Customer"),
            element("read_model", "Order Status"),
            link("new-read_model", "new-actor"),
        ],
        Component: [
            { op: "remove_link", from: "place", to: "shop" },
            element("component", "Delivery"),
            link("place", "new-component"),
        ],
        "Hot Spot": [element("hot_spot", "What happens when the oven breaks down?")],
    }),

    // The open diagram, inside an Element.
    inPizzaRoom("a Component", ORDER, "k2", diagram("k2"), {
        Entity: [dddElement("k2", "entity", "Bestellzeile")],
        "Value Object": valueObject("k2"),
        "Domain Service": [dddElement("k2", "domain_service", "Pricing")],
        "Application Service": [
            dddElement("k2", "application_service", "Checkout"),
            { op: "assign_command", command: "c2", service: "new-ddd" },
        ],
        Factory: [dddElement("k2", "factory", "Order Factory", "k2")],
    }),
    alone(
        "a Component of which nothing is known",
        [{ op: "add_element", id: "order", kind: "component", label: "Order" }],
        "order",
        diagram("order"),
        {
            Entity: [dddElement("order", "entity", "Order Line")],
            "Value Object": valueObject("order"),
            "Domain Service": [dddElement("order", "domain_service", "Pricing")],
            Factory: [dddElement("order", "factory", "Order Factory", "order")],
            "No data": [{ op: "set_keeps_data", id: "order", keepsData: false }],
        },
    ),
    alone("a Component that keeps no data", CALCULATOR, "calculator", diagram("calculator"), {
        "Value Object": valueObject("calculator"),
        "Domain Service": [dddElement("calculator", "domain_service", "Pricing")],
        Factory: [dddElement("calculator", "factory", "Price Factory", "price")],
    }),
    inPizzaRoom("a Policy", ORDER, "p1", diagram("p1"), {
        "Value Object": valueObject("p1"),
        "Domain Service": [dddElement("p1", "domain_service", "Pricing")],
    }),
    inPizzaRoom("a System", ORDER, "s1", diagram("s1"), {
        Command: [element("command", "Clean Oven"), link("new-command", "s1")],
        "Domain Event": [element("domain_event", "Oven Broken"), link("s1", "new-domain_event", "c3")],
        "Hot Spot": [element("hot_spot", "What happens when it breaks down?", { attachedTo: "s1" })],
    }),

    // The boxes inside.
    inPizzaRoom("the Application Service of a Component", ORDER, "k2", box("k2", "k2/service"), operationMeans("c2")),
    inPizzaRoom("the Application Service of a Policy", ORDER, "p1", box("p1", "p1/service"), {
        Steps: steps("p1", "e2"),
        "Business Rule": rule("p1", { on: "e2" }),
    }),
    inPizzaRoom(
        "a dictated Application Service",
        ORDER,
        "k2",
        box("k2", "checkout"),
        { Operation: operation("checkout", "Print Receipt"), ...operationMeans("c2") },
        {
            order: [
                { ...dddElement("k2", "application_service", "Checkout"), id: "checkout" } as Change,
                { op: "assign_command", command: "c2", service: "checkout" },
            ],
        },
    ),
    inPizzaRoom("the aggregate", ORDER, "k2", box("k2", "k2/aggregate"), {
        Field: text("k2"),
        Invariant: rule("k2", { rejection: "Too Many Lines" }),
        Operation: operation("k2", "Change Quantity"),
        "Only one": [{ op: "set_only_one", id: "k2", onlyOne: true }],
    }),
    inPizzaRoom(
        "an aggregate with an operation",
        ORDER,
        "k2",
        box("k2", "k2/aggregate"),
        {
            Field: text("k2"),
            Invariant: rule("k2", { rejection: "Too Many Lines" }),
            Operation: operation("k2", "Change Quantity"),
            ...operationMeans("cancel"),
            ...result("cancel"),
            "Only one": [{ op: "set_only_one", id: "k2", onlyOne: true }],
        },
        { order: [{ op: "add_operation", id: "cancel", of: "k2", name: "Cancel" }] },
    ),
    inPizzaRoom("an Entity", MENU, "k1", box("k1", "pizza"), {
        Field: text("pizza"),
        Invariant: rule("pizza", { rejection: "Too Many Lines" }),
        Operation: operation("pizza", "Increase Quantity"),
    }),
    // It has the operation "Increase Quantity" already.
    inPizzaRoom("a Value Object", ORDER, "k1", box("k1", "line-item"), {
        Field: text("line-item"),
        Invariant: rule("line-item"),
        Operation: operation("line-item", "Increase Quantity 2"),
        ...operationMeans("increase"),
    }),
    inPizzaRoom(
        "a Domain Service",
        ORDER,
        "k2",
        box("k2", "pricing"),
        {
            Operation: operation("pricing", "Calculate Discount"),
            ...operationMeans("calculate"),
            ...result("calculate"),
        },
        {
            order: [
                { ...dddElement("k2", "domain_service", "Pricing"), id: "pricing" } as Change,
                { op: "add_operation", id: "calculate", of: "pricing", name: "Calculate Price" },
            ],
        },
    ),
    inPizzaRoom(
        "a factory",
        ORDER,
        "k2",
        box("k2", "factory"),
        { Input: text("factory"), ...operationMeans("factory") },
        { order: [{ ...dddElement("k2", "factory", "Order Factory", "k2"), id: "factory" } as Change] },
    ),
    inPizzaRoom("a repository", ORDER, "k2", box("k2", "k2/repository"), {
        Finder: [
            { op: "add_operation", id: "new-finder", of: "k2", name: "Find Old", finder: true, returnsList: true },
        ],
        "Storage Style": [{ op: "set_storage_style", id: "k2", storageStyle: "event_sourced" }],
    }),
    inPizzaRoom(
        "a repository with a finder",
        ORDER,
        "k2",
        box("k2", "k2/repository"),
        {
            Finder: [
                { op: "add_operation", id: "new-finder", of: "k2", name: "Find Old", finder: true, returnsList: true },
            ],
            "Business Rule": rule("unbaked"),
        },
        { order: [{ op: "add_operation", id: "unbaked", of: "k2", name: "Find Unbaked", finder: true }] },
    ),

    // The field panel.
    inPizzaRoom("a Command that a Component handles", ORDER, null, panel("c2"), {
        "Optional field": text("c2", "comment", { optional: true }),
        ...operationMeans("c2"),
        "Returned Value": [
            ...text("k2", "confirmation code"),
            { op: "set_field_origin", of: "c2", field: "new-field", from: "k2" },
            { op: "set_returns", command: "c2", field: "new-field", returns: true },
        ],
        "Returned Value, not stored": text("c2", "access code", { part: "result" }),
        "Read Model": [{ op: "add_read", of: "c2", readModel: "r1" }],
    }),
    alone(
        "a Command of a Component that keeps no data",
        [
            ...CALCULATOR,
            { op: "add_element", id: "calculate", kind: "command", label: "Calculate Price" },
            link("calculate", "calculator"),
        ],
        null,
        panel("calculate"),
        {
            "Optional field": text("calculate", "comment", { optional: true }),
            ...operationMeans("calculate"),
            "Returned Value, not stored": text("calculate", "total", { part: "result", type: "amount_of_money" }),
        },
    ),
    inPizzaRoom("a Command that another System handles", ORDER, null, panel("c3"), {
        "Optional field": text("c3", "comment", { optional: true }),
    }),
    inPizzaRoom("a Domain Event with a Command", ORDER, null, panel("e1"), {
        "Optional field": text("e1", "comment", { optional: true }),
        "Same fields": [{ op: "copy_fields", from: "c1", to: "e1" }],
        Policy: [element("policy", "Bake Pizza on Addition"), link("e1", "new-policy"), link("new-policy", "c3")],
    }),
    inPizzaRoom("a Read Model", ORDER, null, panel("r3"), {
        Field: text("r3"),
        Steps: [{ op: "add_step", id: "new-step", of: "r3", on: "e2", text: "Add a new line." }],
    }),
    inPizzaRoom("a Read Model from another Model", ORDER, null, panel("r1"), {
        "End of the reference": [{ op: "end_reference", id: "r1" }],
    }),
    inPizzaRoom("a Domain Event from another Model", DELIVERY, null, panel("e1"), {
        Policy: [
            element("policy", "Bake Pizza on Order"),
            element("command", "Bake Pizza"),
            link("e1", "new-policy"),
            link("new-policy", "new-command"),
        ],
        "End of the reference": [{ op: "end_reference", id: "e1" }],
    }),
    inPizzaRoom("an Actor", ORDER, null, panel("a1"), { Field: customerId("new-field") }),
    inPizzaRoom(
        "an Actor with an ID",
        ORDER,
        null,
        panel("a1"),
        { Field: text("a1", "email address") },
        { order: customerId("customer-id") },
    ),
    inPizzaRoom("a Command from another Model", DELIVERY, null, panel("c2"), {
        "End of the reference": [{ op: "end_reference", id: "c2" }],
    }),
    // Each may be the one of the order Model, which has them all.
    ...[
        {
            about: "a Command that goes to the System under Design",
            kind: "command",
            id: "new",
            original: "c2",
        } as const,
        { about: "a Domain Event that nothing produces", kind: "domain_event", id: "new", original: "e2" } as const,
        { about: "a Read Model that nothing updates", kind: "read_model", id: "new", original: "r3" } as const,
    ].map(({ about, kind, id, original }) => {
        const label = { command: "Place Order", domain_event: "Order Placed", read_model: "Order Status" }[kind];
        return inPizzaRoom(
            about,
            DELIVERY,
            null,
            panel(id),
            {
                [kind === "read_model" ? "Field" : "Optional field"]: text(id, "comment", {
                    optional: kind !== "read_model",
                }),
                ...(kind === "domain_event" && {
                    Policy: [
                        element("policy", "Bake Pizza on Order"),
                        element("command", "Bake Pizza"),
                        link(id, "new-policy"),
                        link("new-policy", "new-command"),
                    ],
                }),
                "Reference to another Model": [{ op: "set_reference", id, model: ORDER, original }],
            },
            {
                delivery: [
                    // Otherwise the Model has references to the same originals.
                    { op: "remove_element", id: "e1" },
                    { op: "remove_element", id: "c2" },
                    { op: "add_element", id, kind, label },
                ],
            },
        );
    }),
    // Everything about its state is dictated at the original.
    referringComponent("a Component with its original in another Model", diagram("item"), {
        "End of the reference": [{ op: "end_reference", id: "item" }],
    }),
    referringComponent(
        "the aggregate of a Component with its original in another Model",
        box("item", "item/aggregate"),
        {},
    ),
];

function referringComponent(
    about: string,
    offered: OfferExample["offered"],
    means: OfferExample["means"],
): OfferExample {
    const room = (own: Model): RoomModel[] => [
        ...pizzaRoomWithDelivery().filter((m) => m.number !== DELIVERY),
        { number: DELIVERY, boundedContext: DEFAULT_CONTEXT, model: own },
    ];
    const own = applyChanges(
        emptyModel(),
        [element("component", "Order"), { op: "set_reference", id: "new-component", model: ORDER, original: "k2" }],
        { room: { number: DELIVERY, models: room(emptyModel()) } },
    );
    const named = { ...own, elements: own.elements.map((e) => ({ ...e, id: "item" })) };
    return { about, number: DELIVERY, models: room(named), inside: "item", offered, means };
}

/** The Model with its references resolved, as pages show it, and as it is stored. */
export const modelsIn = ({ models, number }: OfferExample): { shown: Model; stored: Model } => ({
    shown: resolvedIn(models, number),
    stored: models.find((m) => m.number === number)!.model,
});

/**
 * Whether `after` has everything that `wanted` has and `before` has not, whatever its names, IDs and texts. So the
 * trial can tell whether Claude made the changes that a sentence means.
 */
export function isDone(before: Model, after: Model, wanted: Model): boolean {
    const old = tracesOf(before, before);
    const found = tracesOf(after, before);
    return [...tracesOf(wanted, before)].every(([trace, count]) => {
        const more = count - (old.get(trace) ?? 0);
        return more <= 0 || (found.get(trace) ?? 0) - (old.get(trace) ?? 0) >= more;
    });
}

/** What the Model has, each sort of thing at each place with how often it is there. What is new is only "new". */
function tracesOf(model: Model, before: Model): Map<string, number> {
    const { ddd = {}, elements, links } = model;
    const known = new Set([
        ...before.elements.map((e) => e.id),
        ...(before.ddd?.elements ?? []).map((d) => d.id),
        ...(before.ddd?.operations ?? []).map((o) => o.id),
    ]);
    const kindOf = (id: string) => [...elements, ...(ddd.elements ?? [])].find((e) => e.id === id)?.kind ?? "operation";
    const at = (id: string | null | undefined) => (!id ? "nothing" : known.has(id) ? id : `new ${kindOf(id)}`);
    const place = ({ of, on }: { of: string; on?: string }) => `${at(of)} on ${at(on)}`;
    const counted = (what: string, list: unknown[] | undefined) => Array.from(list ?? [], () => what);
    const traces = [
        ...elements.flatMap((e) => [
            `element ${at(e.id)} attached to ${at(e.attachedTo)}`,
            ...(e.handledBy ? [`${at(e.id)} handled by ${at(e.handledBy)}`] : []),
            ...(e.resultsFrom ? [`${at(e.id)} results from ${at(e.resultsFrom)}`] : []),
            e.reference ? `${at(e.id)} refers to ${e.reference.model} ${e.reference.element}` : `${at(e.id)} is here`,
            ...counted(`field of ${at(e.id)}`, e.fields),
        ]),
        ...links.map((l) => `link ${at(l.from)} to ${at(l.to)}`),
        ...(ddd.elements ?? []).flatMap((d) => [
            `${d.kind} in ${at(d.belongsTo)}${d.creates ? ` creates ${at(d.creates)}` : ""}`,
            ...counted(`field of ${at(d.id)}`, d.fields),
            ...counted(`input of ${at(d.id)}`, d.inputs),
        ]),
        ...(ddd.aggregates ?? []).flatMap((a) => [
            ...counted(`field of ${at(a.component)}`, a.fields),
            ...(a.keepsNoData ? [`${at(a.component)} keeps no data`] : []),
            ...(a.onlyOne ? [`only one ${at(a.component)}`] : []),
            ...(a.storageStyle ? [`${at(a.component)} is ${a.storageStyle}`] : []),
        ]),
        ...(ddd.operations ?? []).flatMap((o) => [
            `${o.finder ? "finder" : "operation"} of ${at(o.of)}`,
            ...counted(`input of ${at(o.id)}`, o.inputs),
            ...(o.result ? [`result of ${at(o.id)}`] : []),
        ]),
        ...(ddd.assignments ?? []).map((a) => `${at(a.command)} in ${at(a.service)}`),
        ...(ddd.rules ?? []).flatMap((r) => [`rule ${place(r)}`, ...(r.rejection ? [`rejection ${place(r)}`] : [])]),
        ...(ddd.steps ?? []).map((s) => `step ${place(s)}`),
        ...(ddd.rejections ?? []).map((r) => `rejection ${place(r)}`),
        ...(ddd.returns ?? []).map((r) => `returned by ${at(r.command)}`),
        ...(ddd.returnsUnstored ?? []).flatMap((r) => counted(`not stored, returned by ${at(r.command)}`, r.fields)),
        ...(ddd.reads ?? []).map((r) => `read ${place(r)} from ${at(r.readModel)}`),
    ];
    const counts = new Map<string, number>();
    for (const trace of traces) counts.set(trace, (counts.get(trace) ?? 0) + 1);
    return counts;
}
