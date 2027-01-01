// A small Model for each sort of place where a Gap can be, so that every example sentence is said at least once. Only
// tests use them, and the trial that dictates each sentence to Claude.

import { type BoundedContext, DEFAULT_CONTEXT } from "./bounded-contexts";
import { type Gap, type GapReason, gapsOf } from "./gaps";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { type Reference, type RoomModel, resolveReferences } from "./references";

export interface GapExample {
    /** Where the Gap is, in words. */
    about: string;
    reason: GapReason;
    /** The number of the Model in its Room. */
    number: number;
    /** The Room's Models as they are stored. */
    models: RoomModel[];
}

const NUMBER = 1;
const OTHER = 2;

type AddField = Extract<Change, { op: "add_field" }>;
const field = (of: string, name: string, more: Partial<AddField> = {}): Change => ({
    op: "add_field",
    id: `${of}-${name}`,
    of,
    name,
    ...more,
});
const without = (id: string): Change => ({ op: "set_carries_no_data", id, carriesNoData: true });
const quantity = (of: string): Change => field(of, "quantity", { type: "whole_number" });

/** A customer places an order, which the Component "Order" handles: everything about it is decided. */
const ORDER: Change[] = [
    { op: "add_element", id: "customer", kind: "actor", label: "Customer" },
    { op: "add_element", id: "place", kind: "command", label: "Place Order" },
    { op: "add_element", id: "order", kind: "component", label: "Order" },
    { op: "add_element", id: "placed", kind: "domain_event", label: "Order Placed" },
    { op: "add_link", from: "customer", to: "place" },
    { op: "add_link", from: "place", to: "order" },
    { op: "add_link", from: "order", to: "placed", command: "place" },
    quantity("place"),
    quantity("placed"),
    quantity("order"),
];
/** A Read Model that Order Placed updates. */
const STATUS: Change[] = [
    { op: "add_element", id: "status", kind: "read_model", label: "Order Status" },
    { op: "add_link", from: "placed", to: "status" },
    quantity("status"),
];
const ONLY_ONE: Change = { op: "set_only_one", id: "status", onlyOne: true };
const EVENT_SOURCED: Change = { op: "set_storage_style", id: "order", storageStyle: "event_sourced" };
/** A Read Model that nothing in this Model updates, for a sentence that takes something from there. */
const MENU: Change[] = [
    { op: "add_element", id: "menu", kind: "read_model", label: "Menu" },
    without("menu"),
    { op: "set_only_one", id: "menu", onlyOne: true },
];

const CUSTOMER_ID = { type: "id", identifies: "Customer" } as const;
/** What the application knows about the customer. */
const KNOWN: Change[] = [field("customer", "customer ID", CUSTOMER_ID)];
/** Somebody who isn't logged in places orders too. */
const VISITOR: Change[] = [
    { op: "add_element", id: "visitor", kind: "actor", label: "Visitor" },
    { op: "add_link", from: "visitor", to: "place" },
];
const EMPLOYEE_ID = { type: "id", identifies: "Employee" } as const;
/** A manager promotes an employee, and both are known by the same sort of ID. */
const PROMOTE: Change[] = [
    { op: "add_element", id: "manager", kind: "actor", label: "Manager" },
    { op: "add_element", id: "promote", kind: "command", label: "Promote Employee" },
    { op: "add_element", id: "employee", kind: "component", label: "Employee" },
    { op: "add_link", from: "manager", to: "promote" },
    { op: "add_link", from: "promote", to: "employee" },
    field("manager", "employee ID", EMPLOYEE_ID),
    field("promote", "employee ID", EMPLOYEE_ID),
    field("employee", "level", { type: "whole_number" }),
];
const supplies = (actor: string, name: string, origin: "from_actor" | "left_out"): Change => ({
    op: "set_actor_origin",
    actor,
    of: "place",
    field: `place-${name}`,
    origin,
    ...(origin === "from_actor" && { fromField: `m${OTHER}/customer-customer ID` }),
});
/** The customer and a visitor see the Order Status, which is found by the customer ID. */
const SEEN: Change[] = [
    ...ORDER,
    ...KNOWN,
    ...STATUS,
    field("place", "customer ID", CUSTOMER_ID),
    field("placed", "customer ID", CUSTOMER_ID),
    field("status", "customer ID", { ...CUSTOMER_ID, part: "inputs" }),
    { op: "add_element", id: "visitor", kind: "actor", label: "Visitor" },
    { op: "add_link", from: "status", to: "customer" },
    { op: "add_link", from: "status", to: "visitor" },
];
/** A manager sees the file of an employee, who may be the manager or somebody else. */
const EMPLOYEE_FILE: Change[] = [
    ...PROMOTE,
    { op: "set_actor_origin", actor: "manager", of: "promote", field: "promote-employee ID", origin: "entered" },
    field("promote", "level", { type: "whole_number" }),
    { op: "add_element", id: "promoted", kind: "domain_event", label: "Employee Promoted" },
    { op: "add_link", from: "employee", to: "promoted", command: "promote" },
    field("promoted", "employee ID", EMPLOYEE_ID),
    field("promoted", "level", { type: "whole_number" }),
    { op: "add_element", id: "file", kind: "read_model", label: "Employee File" },
    { op: "add_link", from: "promoted", to: "file" },
    { op: "add_link", from: "file", to: "manager" },
    field("file", "level", { type: "whole_number" }),
    field("file", "employee ID", { ...EMPLOYEE_ID, part: "inputs" }),
];
/** A Model that says what the Customer is known by, and that is taken off now. */
const CRM: RoomModel = {
    number: OTHER,
    boundedContext: { number: 2, name: "CRM" },
    model: applyChanges(emptyModel(), [
        { op: "set_title", title: "Registration" },
        { op: "add_element", id: "customer", kind: "actor", label: "Customer" },
        ...KNOWN,
    ]),
    takenOff: true,
};

const example = (about: string, reason: GapReason, ...changes: Change[]): GapExample => ({
    about,
    reason,
    number: NUMBER,
    models: [{ number: NUMBER, boundedContext: DEFAULT_CONTEXT, model: applyChanges(emptyModel(), changes) }],
});

/** A Model that refers to another one, in which something was removed or made private afterwards. */
function afterChange(about: string, reason: GapReason, changes: Change[], later: Change): GapExample {
    const other = applyChanges(emptyModel(), [
        { op: "set_title", title: "Menu Care" },
        { op: "add_element", id: "menu", kind: "component", label: "Menu" },
        { op: "add_element", id: "change", kind: "command", label: "Change Menu" },
        { op: "add_element", id: "changed", kind: "domain_event", label: "Menu Changed" },
        { op: "add_link", from: "menu", to: "changed", command: "change" },
        { op: "add_ddd_element", id: "pizza", kind: "entity", name: "Pizza", belongsTo: "menu" },
    ]);
    const room = { number: NUMBER, models: [{ number: OTHER, boundedContext: DEFAULT_CONTEXT, model: other }] };
    return {
        about,
        reason,
        number: NUMBER,
        models: [
            { number: NUMBER, boundedContext: DEFAULT_CONTEXT, model: applyChanges(emptyModel(), changes, { room }) },
            { number: OTHER, boundedContext: DEFAULT_CONTEXT, model: applyChanges(other, [later]) },
        ],
    };
}

export const GAP_EXAMPLES: GapExample[] = [
    example(
        "a Command without a Component",
        "not assigned to a Component",
        { op: "add_element", id: "shop", kind: "system", label: "Pizza Shop", systemUnderDesign: true },
        { op: "add_element", id: "place", kind: "command", label: "Place Order" },
        { op: "add_link", from: "place", to: "shop" },
        quantity("place"),
    ),
    example(
        "a Command without fields",
        "no fields described",
        ...ORDER.filter((c) => c.op !== "add_field"),
        without("placed"),
        quantity("order"),
    ),
    example("a group without fields", "no fields described", ...ORDER, field("place", "address", { type: "group" })),
    example(
        "an aggregate without fields",
        "no fields described",
        ...ORDER.filter((c) => c.op !== "add_field" || c.of !== "order"),
    ),
    example("an Entity without fields", "no fields described", ...ORDER, {
        op: "add_ddd_element",
        id: "line",
        kind: "entity",
        name: "Order Line",
        belongsTo: "order",
    }),
    example("an operation without inputs", "no fields described", ...ORDER, {
        op: "add_operation",
        id: "raise",
        of: "order",
        name: "Raise Quantity",
        commands: [],
    }),
    example("a factory without inputs", "no fields described", ...ORDER, {
        op: "add_ddd_element",
        id: "factory",
        kind: "factory",
        name: "Order Factory",
        belongsTo: "order",
        creates: "order",
    }),
    example("a field without a type", "type undecided", ...ORDER, field("place", "special wishes")),
    example(
        "a list in a group without a type",
        "type undecided",
        ...ORDER,
        field("place", "lines", { type: "group", list: true }),
        field("place", "extras", { parent: "place-lines", list: true }),
    ),
    example(
        "an input of a lookup without a type",
        "type undecided",
        ...ORDER,
        ...STATUS,
        field("status", "customer", { part: "inputs" }),
    ),
    example(
        "a result without a type",
        "type undecided",
        ...ORDER,
        { op: "add_operation", id: "total", of: "order", name: "Calculate Total", commands: [] },
        without("total"),
        field("total", "sum", { part: "result" }),
    ),
    example(
        "a value without a type that a Command returns and nobody stores",
        "type undecided",
        ...ORDER,
        field("place", "code", { part: "result" }),
    ),
    example("a service of an unknown sort", "sort of service undecided", ...ORDER, {
        op: "add_ddd_element",
        id: "pricing",
        kind: "undecided_service",
        name: "Order Pricing",
        belongsTo: "order",
    }),
    example("an Invariant without a Rejection", "rejection not named", ...ORDER, {
        op: "add_rule",
        id: "most",
        of: "order",
        text: "An Order holds at most 20 pizzas in total, all lines taken together.",
    }),
    example(
        "a field of a new aggregate",
        "origin unknown",
        ...ORDER,
        ...MENU,
        field("order", "price", { type: "amount_of_money" }),
    ),
    example(
        "a field that a Command returns",
        "origin unknown",
        ...ORDER,
        ...MENU,
        field("order", "code", { type: "text" }),
        { op: "set_returns", command: "place", field: "order-code", returns: true },
    ),
    example(
        "a field of a Domain Event",
        "origin unknown",
        ...ORDER,
        ...MENU,
        field("placed", "price", { type: "amount_of_money" }),
    ),
    example(
        "a field of a Read Model",
        "origin unknown",
        ...ORDER,
        ...STATUS,
        ONLY_ONE,
        ...MENU,
        field("status", "price", { type: "amount_of_money" }),
    ),
    example(
        "a field of a Read Model that no Domain Event updates",
        "origin unknown",
        ...ORDER,
        ...STATUS.filter((c) => c.op !== "add_link"),
        ONLY_ONE,
        ...MENU,
    ),
    example(
        "a field of a Command that a Policy issues",
        "origin unknown",
        ...ORDER,
        ...MENU,
        { op: "add_element", id: "always", kind: "policy", label: "Bake Every Order" },
        { op: "add_element", id: "bake", kind: "command", label: "Bake Pizza" },
        { op: "add_element", id: "kitchen", kind: "system", label: "Kitchen" },
        { op: "add_link", from: "placed", to: "always" },
        { op: "add_link", from: "always", to: "bake" },
        { op: "add_link", from: "bake", to: "kitchen" },
        quantity("bake"),
        field("bake", "size", { type: "text" }),
    ),
    example(
        "an input of a lookup that a Domain Event doesn't carry",
        "origin unknown",
        ...ORDER,
        ...STATUS,
        field("status", "customer ID", { part: "inputs", type: "id", identifies: "Customer" }),
    ),
    example(
        "a field of an event-sourced aggregate",
        "in no Domain Event",
        ...ORDER,
        EVENT_SOURCED,
        field("order", "placed", { type: "yes_no" }),
    ),
    example(
        "a field of an Entity in an event-sourced Component",
        "in no Domain Event",
        ...ORDER,
        EVENT_SOURCED,
        { op: "add_ddd_element", id: "line", kind: "entity", name: "Order Line", belongsTo: "order" },
        quantity("line"),
        field("line", "size", { type: "text" }),
        field("order", "lines", { type: "ddd_element", holds: "line", list: true }),
    ),
    example(
        "a Command of an event-sourced Component",
        "leads to no Domain Event",
        ...ORDER.filter((c) => !("id" in c && c.id === "placed") && !("to" in c && c.to === "placed")).filter(
            (c) => c.op !== "add_field" || c.of === "place",
        ),
        EVENT_SOURCED,
    ),
    example("a Read Model without a lookup", "lookup undecided", ...ORDER, ...STATUS),
    example(
        "a Domain Event that no Command produces",
        "origin undecided",
        { op: "add_element", id: "month", kind: "domain_event", label: "Month Closed" },
        without("month"),
    ),
    example(
        "a point in time",
        "point in time not described",
        { op: "add_element", id: "month", kind: "domain_event", label: "End of Month Reached" },
        without("month"),
        { op: "set_event_origin", domainEvent: "month", origin: "point_in_time" },
    ),
    afterChange(
        "an Element whose original was removed",
        "original removed",
        [
            { op: "add_element", id: "changed", kind: "domain_event", label: "Menu Changed" },
            { op: "set_reference", id: "changed", model: OTHER, original: "changed" },
        ],
        { op: "remove_element", id: "changed" },
    ),
    afterChange(
        "a Domain Event whose original became private",
        "original is private",
        [
            { op: "add_element", id: "changed", kind: "domain_event", label: "Menu Changed" },
            { op: "set_reference", id: "changed", model: OTHER, original: "changed" },
        ],
        { op: "set_private", id: "changed", private: true },
    ),
    afterChange(
        "an ID that refers to an Entity that was removed",
        "original removed",
        [
            ...ORDER,
            field("place", "pizza ID", { type: "id", identifies: "Pizza", refersTo: "pizza", refersToModel: OTHER }),
        ],
        { op: "remove_ddd_element", id: "pizza" },
    ),
    {
        about: "a Command sent to another Bounded Context",
        reason: "original not named",
        number: NUMBER,
        models: [
            {
                number: NUMBER,
                boundedContext: DEFAULT_CONTEXT,
                model: applyChanges(emptyModel(), [
                    ...ORDER,
                    { op: "add_element", id: "always", kind: "policy", label: "Reserve for Every Order" },
                    { op: "add_element", id: "reserve", kind: "command", label: "Reserve Stock" },
                    { op: "add_element", id: "warehouse", kind: "system", label: "Warehouse" },
                    { op: "add_link", from: "placed", to: "always" },
                    { op: "add_link", from: "always", to: "reserve" },
                    { op: "add_link", from: "reserve", to: "warehouse" },
                    quantity("reserve"),
                ]),
            },
            {
                number: OTHER,
                boundedContext: { number: 2, name: "Warehouse" },
                model: applyChanges(emptyModel(), [
                    { op: "set_title", title: "Stocktaking" },
                    { op: "add_element", id: "stock", kind: "component", label: "Stock Item" },
                    { op: "add_element", id: "reserve", kind: "command", label: "Reserve Stock" },
                    { op: "add_link", from: "reserve", to: "stock" },
                    quantity("reserve"),
                ]),
            },
        ],
    },
    {
        about: "a Component whose original is in another Bounded Context",
        reason: "original in another Bounded Context",
        number: NUMBER,
        models: stockItems({ number: 2, name: "Warehouse" }, { model: OTHER, element: "stock" }),
    },
    {
        about: "a Component that another Model describes too",
        reason: "Component described twice",
        number: NUMBER,
        models: stockItems(DEFAULT_CONTEXT),
    },
    {
        about: "a Command that another Model has for the same Component too",
        reason: "Command described twice",
        number: NUMBER,
        models: stockItems(DEFAULT_CONTEXT, { model: OTHER, element: "stock" }).map((m) => ({
            ...m,
            model: applyChanges(m.model, [
                { op: "add_element", id: "pick", kind: "command", label: "Pick Item" },
                { op: "add_link", from: "pick", to: m.number === OTHER ? "stock" : "item" },
                quantity("pick"),
            ]),
        })),
    },
    example("a Command that may be about the Actor or somebody else", "origin unknown", ...PROMOTE),
    example(
        "an ID that refers to the same thing as a field of the Actor",
        "origin unknown",
        ...ORDER,
        ...KNOWN,
        field("place", "buyer ID", CUSTOMER_ID),
    ),
    example(
        "an ID that has the name of a field of the Actor but identifies something else",
        "origin unknown",
        ...ORDER,
        field("customer", "customer ID", { type: "id", identifies: "User" }),
        field("place", "customer ID", CUSTOMER_ID),
    ),
    example(
        "a field that only another Actor of the Command has",
        "origin unknown",
        ...ORDER,
        ...KNOWN,
        ...VISITOR,
        field("place", "customer ID", CUSTOMER_ID),
    ),
    {
        about: "a dictated field of the Actor that no Model on a Wall says any more",
        reason: "origin unknown",
        number: NUMBER,
        models: [
            {
                number: NUMBER,
                boundedContext: DEFAULT_CONTEXT,
                model: applyChanges(
                    emptyModel(),
                    [...ORDER, field("place", "buyer ID", CUSTOMER_ID), supplies("customer", "buyer ID", "from_actor")],
                    { room: { number: NUMBER, models: [{ ...CRM, takenOff: false }] } },
                ),
            },
            CRM,
        ],
    },
    example(
        "a required field that an Actor leaves out",
        "required, but left out",
        ...ORDER,
        ...KNOWN,
        ...VISITOR,
        field("place", "customer ID", CUSTOMER_ID),
        supplies("visitor", "customer ID", "left_out"),
    ),
    example(
        "a field in a group that the Actor has too",
        "origin unknown",
        ...ORDER,
        ...KNOWN,
        field("place", "recipient", { type: "group" }),
        field("place", "customer ID", { ...CUSTOMER_ID, parent: "place-recipient" }),
    ),
    example(
        "an input of a Lookup in a group that the Actor has too",
        "origin unknown",
        ...ORDER,
        ...KNOWN,
        ...STATUS,
        { op: "add_link", from: "status", to: "customer" },
        ...["place", "placed"].flatMap((of) => [
            field(of, "buyer", { type: "group" }),
            field(of, "customer ID", { ...CUSTOMER_ID, parent: `${of}-buyer` }),
        ]),
        { op: "set_actor_origin", actor: "customer", of: "place", field: "place-buyer", origin: "entered" },
        field("status", "buyer", { type: "group", part: "inputs" }),
        field("status", "customer ID", { ...CUSTOMER_ID, part: "inputs", parent: "status-buyer" }),
    ),
    {
        about: "a field that only an Actor of the Command in another Model has",
        reason: "origin unknown",
        number: NUMBER,
        models: usedElsewhere("command", "place", "Support Agent"),
    },
    {
        about: "an input of a Lookup that only an Actor of the Read Model in another Model has",
        reason: "origin unknown",
        number: NUMBER,
        models: usedElsewhere("read_model", "status", "Support Agent"),
    },
    {
        about: "a field that comes from the same Actor in another Model",
        reason: "origin unknown",
        number: NUMBER,
        models: usedElsewhere(
            "command",
            "place",
            "Customer",
            field("customer", "company name"),
            field("place", "payer name"),
            {
                op: "set_actor_origin",
                actor: "customer",
                of: "place",
                field: "place-payer name",
                origin: "from_actor",
                fromField: "company name",
            },
        ),
    },
    example("a Read Model that may show the Actor or somebody else", "origin unknown", ...EMPLOYEE_FILE),
    example("an input of a Lookup that only another Actor of the Read Model has", "origin unknown", ...SEEN),
    example("a required input of a Lookup that an Actor leaves out", "required, but left out", ...SEEN, {
        op: "set_actor_origin",
        actor: "visitor",
        of: "status",
        field: "status-customer ID",
        origin: "left_out",
    }),
    {
        about: "a field of an Actor that another Model says with another type",
        reason: "two different types",
        number: NUMBER,
        models: [
            {
                number: NUMBER,
                boundedContext: DEFAULT_CONTEXT,
                model: applyChanges(emptyModel(), [
                    ...ORDER,
                    field("customer", "customer ID", { type: "id", identifies: "Customer" }),
                ]),
            },
            {
                number: OTHER,
                boundedContext: { number: 2, name: "Logistics" },
                model: applyChanges(emptyModel(), [
                    { op: "set_title", title: "Delivery" },
                    { op: "add_element", id: "recipient", kind: "actor", label: "Customer" },
                    field("recipient", "customer ID", { type: "text" }),
                ]),
            },
        ],
    },
];

/** Two Models with the same Command or Read Model: the Customer uses it in the other one, where its original is, and this Actor here. */
function usedElsewhere(
    kind: "command" | "read_model",
    original: string,
    actor: string,
    ...more: Change[]
): RoomModel[] {
    const other: RoomModel = {
        number: OTHER,
        boundedContext: DEFAULT_CONTEXT,
        model: applyChanges(emptyModel(), [
            { op: "set_title", title: "Ordering" },
            ...SEEN.filter((c) => !("id" in c && c.id === "visitor") && !("to" in c && c.to === "visitor")),
            ...more,
        ]),
    };
    const link: Change =
        kind === "command"
            ? { op: "add_link", from: "actor", to: "used" }
            : { op: "add_link", from: "used", to: "actor" };
    const own = applyChanges(
        emptyModel(),
        [
            { op: "add_element", id: "returns", kind: "component", label: "Return" },
            quantity("returns"),
            { op: "add_element", id: "actor", kind: "actor", label: actor },
            { op: "add_element", id: "used", kind, label: "Used Here Too" },
            link,
            { op: "set_reference", id: "used", model: OTHER, original },
        ],
        { room: { number: NUMBER, models: [other] } },
    );
    return [{ number: NUMBER, boundedContext: DEFAULT_CONTEXT, model: own }, other];
}

/** Two Models with a Component "Stock Item": the other one is in this Bounded Context, and the first may refer to it. */
function stockItems(boundedContext: BoundedContext, reference?: Reference): RoomModel[] {
    const other = applyChanges(emptyModel(), [
        { op: "set_title", title: "Supplier delivers goods" },
        { op: "add_element", id: "stock", kind: "component", label: "Stock Item" },
        quantity("stock"),
    ]);
    const item: Change = { op: "add_element", id: "item", kind: "component", label: "Stock Item" };
    const own = applyChanges(emptyModel(), reference ? [item] : [item, quantity("item")]);
    return [
        {
            number: NUMBER,
            boundedContext: DEFAULT_CONTEXT,
            model: {
                ...own,
                elements: own.elements.map((e) => (e.id === "item" && reference ? { ...e, reference } : e)),
            },
        },
        { number: OTHER, boundedContext, model: other },
    ];
}

/** The Model with its references resolved, as pages show it, and the Gap that the example is about. */
export function gapIn({ models, number, reason }: GapExample): { model: Model; gap: Gap } {
    const model = resolveReferences(models.find((m) => m.number === number)!.model, models, number);
    const gaps = gapsOf(model).filter((g) => g.reason === reason);
    if (gaps.length !== 1) throw new Error(`${gaps.length} Gaps with the reason "${reason}" in this Model`);
    return { model, gap: gaps[0]! };
}
