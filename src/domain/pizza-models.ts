// The pizza example for tests: the Models "Menu", "Order a Pizza" and "Delivery" of one Room, as change lists that `applyChanges`
// builds. The first two say what the second Blueprint of the prototype says (#70): the branch `prototype/pizza-blueprint`,
// file `docs/prototypes/pizza-blueprint/web-v2/pizza.blueprint.json`. They have the numbers they have there, and the
// Event Storming Elements the IDs. The Blueprint of both, kept in `docs/examples/`, is made from them. Only the rule
// "one-line-item" differs: there it named a Rejection that the steps never let happen. Delivery was only a name there; here
// it refers to the second one, in ways that the first two don't have. It has no Component, and nothing in it is
// undecided.

import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { type RoomModel, resolveReferences } from "./references";

export const MENU = 4;
export const ORDER = 7;
export const DELIVERY = 9;

type AddField = Extract<Change, { op: "add_field" }>;
type FieldPart = Omit<AddField, "op" | "id" | "of">;

/** Adds fields to one thing; each gets the ID "<of>-<name>", or for a field inside a group "<of>-<group>-<name>". */
const fields = (of: string, ...parts: (FieldPart & { inside?: FieldPart[] })[]): Change[] => {
    const idOf = (name: string) => `${of}-${name.replaceAll(" ", "-").toLowerCase()}`;
    return parts.flatMap(({ inside = [], ...part }): Change[] => [
        { op: "add_field", id: idOf(part.name), of, ...part },
        ...inside.map(
            (f): Change => ({
                op: "add_field",
                id: `${idOf(part.name)}-${f.name.replaceAll(" ", "-")}`,
                of,
                parent: idOf(part.name),
                ...f,
            }),
        ),
    ]);
};
const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });
const element = (kind: Extract<Change, { op: "add_element" }>["kind"], id: string, label: string): Change => ({
    op: "add_element",
    id,
    kind,
    label,
});
const step = (id: string, text: string, of: string, on?: string): Change => ({ op: "add_step", id, of, on, text });

const NAME: FieldPart = { name: "name", type: "text" };
const PRICE: FieldPart = { name: "price", type: "amount_of_money" };
const SIZE: FieldPart = { name: "size", type: "choice", allowedValues: ["small", "medium", "large"] };
const QUANTITY: FieldPart = { name: "quantity", type: "whole_number" };
/** The ID of a Pizza on the Menu; `model` for a field in another Model. */
const pizzaId = (model?: number): FieldPart => ({
    name: "pizza ID",
    type: "id",
    identifies: "Pizza",
    refersTo: "pizza",
    refersToModel: model,
});
const CART_ID: FieldPart = { name: "shopping cart ID", type: "id", identifies: "Shopping Cart", refersTo: "k1" };
const ORDER_ID: FieldPart = { name: "order ID", type: "id", identifies: "Order", refersTo: "k2" };
const DELIVERY_ADDRESS = {
    name: "delivery address",
    type: "group" as const,
    inside: ["street", "postal code", "city"].map((name): FieldPart => ({ name, type: "text" })),
};

export const MENU_CHANGES: Change[] = [
    { op: "set_title", title: "Menu" },
    element("actor", "a1", "Pizza Baker"),
    element("command", "c1", "Put Pizza on Menu"),
    element("domain_event", "e1", "Pizza Put on Menu"),
    element("read_model", "r1", "Menu"),
    element("component", "k1", "Menu"),
    link("a1", "c1"),
    link("c1", "k1"),
    link("k1", "e1", "c1"),
    link("e1", "r1"),
    { op: "add_ddd_element", id: "pizza", kind: "entity", name: "Pizza", belongsTo: "k1" },
    ...fields("pizza", { name: "pizza ID", type: "id", identifies: "Pizza" }, NAME, PRICE, SIZE),
    ...fields("k1", { name: "pizzas", type: "ddd_element", holds: "pizza", list: true }),
    ...fields("c1", NAME, PRICE, SIZE),
    ...fields("e1", pizzaId(), NAME, PRICE, SIZE),
    ...fields("r1", { name: "pizzas", type: "group", list: true, inside: [pizzaId(), NAME, PRICE, SIZE] }),
    {
        op: "add_rule",
        id: "unique",
        of: "k1",
        text: "No two pizzas have the same name and size.",
        rejection: "Pizza Already on Menu",
    },
    { op: "set_only_one", id: "k1", onlyOne: true },
    { op: "set_only_one", id: "r1", onlyOne: true },
    step("add-pizza", "Add the pizza to the pizzas.", "r1", "e1"),
];

export const ORDER_CHANGES: Change[] = [
    { op: "set_title", title: "Order a Pizza" },
    element("actor", "a1", "Customer"),
    element("command", "c1", "Add Pizza to Shopping Cart"),
    element("command", "c2", "Place Order"),
    element("command", "c3", "Bake Pizza"),
    element("command", "c4", "Record Baked Pizza"),
    element("domain_event", "e1", "Pizza Added"),
    element("domain_event", "e2", "Order Placed"),
    element("domain_event", "e3", "Pizza Baked"),
    element("domain_event", "e4", "Order Baked"),
    element("read_model", "r1", "Menu"),
    element("read_model", "r2", "Shopping Cart"),
    element("read_model", "r3", "Order Status"),
    element("component", "k1", "Shopping Cart"),
    element("component", "k2", "Order"),
    element("policy", "p1", "Bake Every Ordered Pizza"),
    element("policy", "p2", "Record Every Baked Pizza"),
    element("system", "s1", "Kitchen"),
    {
        op: "add_element",
        id: "h1",
        kind: "hot_spot",
        label: "May a Customer still add pizzas to a Shopping Cart that was already ordered?",
        attachedTo: "c1",
    },
    { op: "set_reference", id: "r1", model: MENU, original: "r1" },
    link("a1", "c1"),
    link("a1", "c2"),
    link("c1", "k1"),
    link("k1", "e1", "c1"),
    link("c2", "k2"),
    link("k2", "e2", "c2"),
    link("c3", "s1"),
    link("s1", "e3", "c3"),
    link("c4", "k2"),
    link("k2", "e4", "c4"),
    link("e1", "r2"),
    link("e2", "r3"),
    link("e4", "r3"),
    link("e2", "p1"),
    link("p1", "c3"),
    link("e3", "p2"),
    link("p2", "c4"),
    link("r1", "a1", "c1"),
    link("r2", "a1", "c2"),
    link("r3", "a1"),

    { op: "add_ddd_element", id: "line-item", kind: "value_object", name: "Line Item", belongsTo: "k1" },
    ...fields("line-item", pizzaId(MENU), QUANTITY),
    { op: "add_rule", id: "at-least-1", of: "line-item", text: "The quantity is at least 1." },
    { op: "add_operation", id: "increase", of: "line-item", name: "Increase Quantity" },
    { op: "add_field", id: "increase-by", of: "increase", part: "inputs", name: "by", type: "whole_number" },
    ...fields(
        "k1",
        { name: "shopping cart ID", type: "id", identifies: "Shopping Cart" },
        { name: "line items", type: "ddd_element", holds: "line-item", list: true },
    ),
    {
        op: "add_rule",
        id: "one-line-item",
        of: "k1",
        text: "Each pizza has at most one Line Item.",
        cannotBeBroken: true,
    },
    {
        op: "add_rule",
        id: "at-most-20",
        of: "k1",
        text: "A Shopping Cart holds at most 20 pizzas in total, all Line Items taken together.",
        rejection: "Cart Full",
    },
    { op: "add_ddd_element", id: "order-line", kind: "value_object", name: "Order Line", belongsTo: "k2" },
    ...fields("order-line", pizzaId(MENU), QUANTITY, { name: "baked", type: "yes_no" }),
    ...fields(
        "k2",
        { name: "order ID", type: "id", identifies: "Order" },
        { name: "lines", type: "ddd_element", holds: "order-line", list: true },
        DELIVERY_ADDRESS,
    ),
    { op: "add_rule", id: "has-a-line", of: "k2", text: "An Order has at least one Order Line." },

    ...fields("c1", CART_ID, pizzaId(MENU), QUANTITY, { name: "special wishes", optional: true }),
    ...fields("c2", CART_ID, DELIVERY_ADDRESS),
    ...fields("c3", ORDER_ID, pizzaId(MENU), QUANTITY),
    ...fields("c4", ORDER_ID, pizzaId(MENU)),
    ...fields("e1", CART_ID, pizzaId(MENU), QUANTITY),
    ...fields(
        "e2",
        ORDER_ID,
        { name: "lines", type: "group", list: true, inside: [pizzaId(MENU), QUANTITY] },
        DELIVERY_ADDRESS,
    ),
    ...fields("e3", ORDER_ID, pizzaId(MENU)),
    ...fields("e4", ORDER_ID),
    ...fields(
        "r2",
        { name: "lines", type: "ddd_element", holds: "line-item", list: true },
        { name: "total", type: "amount_of_money" },
    ),
    ...fields("r3", ORDER_ID, { name: "status", type: "choice", allowedValues: ["placed", "baked"] }),

    step("find-line", "Find the Line Item for this pizza.", "c1"),
    step("replace-line", "If there is one, replace it by one with the increased quantity.", "c1"),
    step("add-line", "Otherwise add a new Line Item.", "c1"),
    step("take-lines", "Take over the lines. None of them is baked yet.", "c2"),
    step("mark-baked", "Mark the Order Line for this pizza as baked.", "c4"),
    step("all-baked", "Hand over Order Baked only if all Order Lines are baked.", "c4"),
    step("bake-each", "Issue one Bake Pizza for each line of the Order.", "p1", "e2"),
    step("record-each", "Issue Record Baked Pizza for the same Order and pizza.", "p2", "e3"),

    step("raise-line", "Raise the quantity of the line for this pizza, or add a new line.", "r2", "e1"),
    step("sum", "The total is the sum of price times quantity, with the price from the Menu.", "r2", "e1"),
    step("placed", "Set the status to placed.", "r3", "e2"),
    step("baked", "Set the status to baked.", "r3", "e4"),
    // "The shopping cart is found by its ID, and the order too."
    ...fields("r2", { ...CART_ID, part: "inputs" }),
    { op: "add_field", id: "r3-found-by", of: "r3", part: "inputs", ...ORDER_ID },
    { op: "set_field_origin", of: "r2", on: "e1", field: "r2-total", from: "r1" },
    { op: "set_field_origin", of: "r3", on: "e2", field: "r3-status", from: "r3" },

    // "The first pizza creates the Shopping Cart."
    { op: "set_creation", command: "c1", creation: "creates_if_missing" },
    // "Place Order takes the lines from the Shopping Cart."
    { op: "set_field_origin", of: "c2", field: "k2-lines", from: "r2" },
];

/**
 * Delivery reacts to Order Placed, sends its Command to another System, and when an order got lost, places it again.
 * It has a point in time and a Domain Event from outside.
 */
export const DELIVERY_CHANGES: Change[] = [
    { op: "set_title", title: "Delivery" },
    element("domain_event", "e1", "Order Placed"),
    element("domain_event", "e2", "Order Lost"),
    element("domain_event", "e3", "End of Day Reached"),
    element("policy", "p1", "Book a Courier for Every Order"),
    element("policy", "p2", "Order Again What Got Lost"),
    element("policy", "p3", "Pay the Couriers Every Evening"),
    element("command", "c1", "Book Courier"),
    element("command", "c2", "Place Order"),
    element("command", "c3", "Pay Couriers"),
    element("system", "s1", "Courier Service"),
    { op: "set_reference", id: "e1", model: ORDER, original: "e2" },
    { op: "set_reference", id: "c2", model: ORDER, original: "c2" },
    link("e1", "p1"),
    link("p1", "c1"),
    link("c1", "s1"),
    link("e2", "p2"),
    link("p2", "c2"),
    link("e3", "p3"),
    link("p3", "c3"),
    link("c3", "s1"),
    ...fields(
        "c1",
        { name: "order ID", type: "id", identifies: "Order", refersTo: "k2", refersToModel: ORDER },
        DELIVERY_ADDRESS,
    ),
    ...fields("e2", { ...CART_ID, refersToModel: ORDER, refersTo: "k1" }, DELIVERY_ADDRESS),
    { op: "set_carries_no_data", id: "e3", carriesNoData: true },
    { op: "set_carries_no_data", id: "c3", carriesNoData: true },
    { op: "set_event_origin", domainEvent: "e2", origin: "outside" },
    { op: "set_event_origin", domainEvent: "e3", origin: "point_in_time", when: "Every day at 10 p.m." },
    step("book", "Book one courier for the whole order.", "p1", "e1"),
];

/** The Room with the first two Models as they are stored. `menu` and `order` are the changes of a later Statement in each. */
export function pizzaRoom({ menu = [], order = [] }: { menu?: Change[]; order?: Change[] } = {}): RoomModel[] {
    const menuModel = {
        number: MENU,
        boundedContext: DEFAULT_CONTEXT,
        model: applyChanges(applyChanges(emptyModel(), MENU_CHANGES), menu),
    };
    const room = { number: ORDER, models: [menuModel] };
    const ordering = applyChanges(applyChanges(emptyModel(), ORDER_CHANGES, { room }), order, { room });
    return [menuModel, { number: ORDER, boundedContext: DEFAULT_CONTEXT, model: ordering }];
}

/** The Room with all three Models. `delivery` are the changes of a later Statement there. */
export function pizzaRoomWithDelivery({
    delivery = [],
    ...others
}: Parameters<typeof pizzaRoom>[0] & { delivery?: Change[] } = {}): RoomModel[] {
    const models = pizzaRoom(others);
    const room = { number: DELIVERY, models };
    const model = applyChanges(applyChanges(emptyModel(), DELIVERY_CHANGES, { room }), delivery, { room });
    return [...models, { number: DELIVERY, boundedContext: DEFAULT_CONTEXT, model }];
}

/** The Model of the Room with this number, with its references resolved. */
export const resolvedIn = (models: RoomModel[], number: number): Model =>
    resolveReferences(models.find((m) => m.number === number)!.model, models, number);
