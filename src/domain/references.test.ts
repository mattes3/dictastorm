import { describe, expect, test } from "bun:test";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { gapsOf } from "./gaps";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model } from "./model";
import { modelsReferringTo, otherModels, type RoomModel, resolveReferences, withCurrentNames } from "./references";
import { changedElements, complete, emptyState, submit } from "./state";

const ORDER = 1;
const KITCHEN = 2;

/** The order Model: Place Order results in Order Placed, which carries an order ID and updates Open Orders. */
const order = applyChanges(emptyModel(), [
    { op: "set_title", title: "Order" },
    { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
    { op: "add_element", id: "place", kind: "command", label: "Place Order" },
    { op: "add_element", id: "placed", kind: "domain_event", label: "Order Placed" },
    { op: "add_element", id: "open", kind: "read_model", label: "Open Orders" },
    { op: "add_link", from: "place", to: "cart" },
    { op: "add_link", from: "cart", to: "placed", command: "place" },
    { op: "add_link", from: "placed", to: "open" },
    { op: "add_field", id: "f1", of: "placed", name: "order ID", type: "id", identifies: "Order" },
    { op: "add_field", id: "f2", of: "placed", name: "extras" },
]);

const room = (...models: Model[]): RoomModel[] =>
    models.map((model, i) => ({ number: i + 1, boundedContext: DEFAULT_CONTEXT, model }));

/** Applies changes to a Model of the kitchen, in a Room with the order Model. */
const inKitchen = (model: Model, changes: Change[], others = [order], language = "en") =>
    applyWithNotes(model, changes, { language, room: { number: KITCHEN, models: room(others[0]!, model) } });

const refer = (id: string, original: string, model = ORDER): Change => ({ op: "set_reference", id, model, original });
const STARTED: Change[] = [
    { op: "set_title", title: "Kitchen" },
    { op: "add_element", id: "start", kind: "domain_event", label: "Order Placed", role: "trigger" },
    refer("start", "placed"),
    { op: "add_element", id: "bake", kind: "policy", label: "Bake Every Order" },
    { op: "add_link", from: "start", to: "bake" },
];
const kitchen = inKitchen(emptyModel(), STARTED).model;

const elementOf = (model: Model, id: string) => model.elements.find((e) => e.id === id)!;

describe("referring to an Element of another Model", () => {
    test("stores the Model's number, the Element's ID and the name it had, and nothing else", () => {
        expect(elementOf(kitchen, "start")).toEqual({
            id: "start",
            kind: "domain_event",
            label: "Order Placed",
            role: "trigger",
            resultsFrom: null,
            reference: { model: ORDER, element: "placed" },
        });
    });

    test("shows the original's name and fields as they are now, without a change to the stored Model", () => {
        const before = structuredClone(kitchen);
        const changed = applyChanges(order, [
            { op: "rename_element", id: "placed", label: "Order Submitted" },
            { op: "remove_field", id: "f2" },
        ]);
        const shown = elementOf(resolveReferences(kitchen, room(changed, kitchen), KITCHEN), "start");
        expect(shown.label).toBe("Order Submitted");
        expect(shown.fields?.map((f) => f.name)).toEqual(["order ID"]);
        expect(shown.original).toEqual({ model: ORDER, element: "placed", title: "Order" });
        expect(kitchen).toEqual(before);
        expect(elementOf(withCurrentNames(kitchen, room(changed, kitchen)), "start")).toEqual({
            ...elementOf(kitchen, "start"),
            label: "Order Submitted",
        });
    });

    test("is broken while the original is removed, and works again once Undo brings it back", () => {
        const removed = applyChanges(order, [{ op: "remove_element", id: "placed" }]);
        const broken = resolveReferences(kitchen, room(removed, kitchen), KITCHEN);
        expect(elementOf(broken, "start")).toMatchObject({ label: "Order Placed", original: { removed: true } });
        expect(gapsOf(broken)).toEqual([{ element: "start", reason: "original removed" }]);
        expect(gapsOf(resolveReferences(kitchen, room(order, kitchen), KITCHEN))).toEqual([]);
    });

    test("is broken while the original's ID belongs to an Element of another kind", () => {
        const other = applyChanges(order, [
            { op: "remove_element", id: "placed" },
            { op: "add_element", id: "placed", kind: "command", label: "Order Placed" },
        ]);
        expect(elementOf(resolveReferences(kitchen, room(other, kitchen), KITCHEN), "start").original?.removed).toBe(
            true,
        );
    });

    test("leads to the original when the Model named only refers to it", () => {
        const delivery = applyChanges(
            emptyModel(),
            [{ op: "add_element", id: "o", kind: "domain_event", label: "Order Placed" }, refer("o", "start", KITCHEN)],
            { room: { number: 3, models: room(order, kitchen) } },
        );
        expect(elementOf(delivery, "o").reference).toEqual({ model: ORDER, element: "placed" });
    });

    test("goes on to the new original when the old one is given a reference later", () => {
        const sales = applyChanges(emptyModel(), [
            { op: "set_title", title: "Sales" },
            { op: "add_element", id: "sold", kind: "domain_event", label: "Pizza Sold" },
        ]);
        const all = room(order, kitchen, sales);
        const moved = applyChanges(order, [refer("placed", "sold", 3)], { room: { number: ORDER, models: all } });
        const now = room(moved, kitchen, sales);
        expect(elementOf(resolveReferences(kitchen, now, KITCHEN), "start")).toMatchObject({
            label: "Pizza Sold",
            original: { model: 3, title: "Sales" },
        });
        expect(modelsReferringTo({ model: 3 }, now)).toEqual([ORDER, KITCHEN]);
    });

    test("in a circle, as an Undo may leave it, ends as a removed original", () => {
        const circle = structuredClone(order);
        elementOf(circle, "placed").reference = { model: KITCHEN, element: "start" };
        const now = room(circle, kitchen);
        expect(elementOf(resolveReferences(kitchen, now, KITCHEN), "start").original?.removed).toBe(true);
        expect(elementOf(resolveReferences(circle, now, ORDER), "placed").original?.removed).toBe(true);
    });

    test("works in both directions between two Models", () => {
        const back = applyChanges(kitchen, [{ op: "add_element", id: "baked", kind: "domain_event", label: "Baked" }]);
        const both = applyChanges(
            order,
            [{ op: "add_element", id: "b", kind: "domain_event", label: "Baked" }, refer("b", "baked", KITCHEN)],
            { room: { number: ORDER, models: room(order, back) } },
        );
        const now = room(both, back);
        expect(gapsOf(resolveReferences(back, now, KITCHEN)).filter((g) => g.element === "start")).toEqual([]);
        expect(elementOf(resolveReferences(both, now, ORDER), "b").original).toMatchObject({ model: KITCHEN });
    });

    test("is never made because names are equal", () => {
        const same = inKitchen(emptyModel(), [
            { op: "add_element", id: "placed", kind: "domain_event", label: "Order Placed" },
        ]).model;
        expect(elementOf(same, "placed").reference).toBeUndefined();
        expect(modelsReferringTo({ model: ORDER }, room(order, same))).toEqual([]);
    });

    test.each<[string, Change, RegExp]>([
        ["a Model the Room doesn't have", refer("x", "placed", 9), /no other Model 9 in this Room.*Hot Spot/],
        ["no whole number", refer("x", "placed", "AbC/1" as unknown as number), /no other Model AbC\/1/],
        ["this Model itself", refer("x", "x", KITCHEN), /is this Model/],
        ["an Element that isn't there", refer("x", "gone"), /no Domain Event with ID "gone" in Model 1.*Hot Spot/],
        ["an Element of another kind", refer("x", "place"), /no Domain Event with ID "place"/],
    ])("is refused to %s", (_what, change, reason) => {
        const add: Change = { op: "add_element", id: "x", kind: "domain_event", label: "X" };
        expect(() => inKitchen(emptyModel(), [add, change])).toThrow(reason);
    });

    test("is refused outside a Room, to a Policy, twice to one original, and back to its own Model", () => {
        expect(() => applyChanges(order, [refer("placed", "x", 2)])).toThrow(/no other Model 2/);
        expect(() => inKitchen(kitchen, [refer("bake", "placed")])).toThrow(/a Policy cannot refer/);
        const twice: Change[] = [
            { op: "add_element", id: "y", kind: "domain_event", label: "Y" },
            refer("y", "placed"),
        ];
        expect(() => inKitchen(kitchen, twice)).toThrow(/"start" already refers/);
        const back = { room: { number: ORDER, models: room(order, kitchen) } };
        expect(() => applyChanges(order, [refer("placed", "start", KITCHEN)], back)).toThrow(/no original/);
    });
});

describe("an Element with a reference", () => {
    const withCommand = (...changes: Change[]) =>
        inKitchen(emptyModel(), [
            { op: "add_element", id: "c", kind: "command", label: "Place Order" },
            refer("c", "place"),
            ...changes,
        ]);

    test("as a Command goes to no System under Design, is no Gap, and may be an Outcome", () => {
        const { model } = withCommand({ op: "set_role", id: "c", role: "outcome" });
        expect(model.elements.map((e) => e.id)).toEqual(["c"]);
        expect(gapsOf(resolveReferences(model, room(order, model), KITCHEN))).toEqual([]);
    });

    test("takes no Link that says how it is produced or handled, and every other", () => {
        const handler: Change = { op: "add_element", id: "s", kind: "system", label: "Shop" };
        const event: Change = { op: "add_element", id: "e", kind: "domain_event", label: "Done" };
        const where = /original in Model 1, and only there/;
        expect(() => withCommand(handler, { op: "add_link", from: "c", to: "s" })).toThrow(where);
        expect(() => withCommand(handler, event, { op: "add_link", from: "s", to: "e", command: "c" })).toThrow(where);
        expect(() =>
            inKitchen(kitchen, [
                handler,
                { op: "add_element", id: "own", kind: "command", label: "Own" },
                { op: "add_link", from: "s", to: "start", command: "own" },
            ]),
        ).toThrow(where);
        const readModel: Change[] = [
            { op: "add_element", id: "r", kind: "read_model", label: "Open Orders" },
            refer("r", "open"),
        ];
        expect(() => inKitchen(kitchen, [...readModel, { op: "add_link", from: "start", to: "r" }])).toThrow(where);
        const seen: Change[] = [
            { op: "add_element", id: "cook", kind: "actor", label: "Cook" },
            { op: "add_link", from: "r", to: "cook" },
            { op: "add_element", id: "todo", kind: "read_model", label: "To Do" },
            { op: "add_link", from: "start", to: "todo" },
        ];
        expect(inKitchen(kitchen, [...readModel, ...seen]).model.links).toHaveLength(3);
    });

    test("keeps its name and fields whatever is dictated here, and the summary says where to change them", () => {
        const { model, notes, nothingDone } = inKitchen(
            kitchen,
            [
                { op: "rename_element", id: "start", label: "Order Received" },
                { op: "add_field", id: "g", of: "start", name: "guest", type: "group" },
                { op: "add_field", id: "n", of: "start", parent: "g", name: "name" },
                { op: "change_field", id: "g", name: "guests" },
                { op: "remove_field", id: "f1" },
                { op: "set_carries_no_data", id: "start", carriesNoData: true },
            ],
            [order],
            "de",
        );
        expect(model).toEqual({ ...kitchen, dictationLanguage: "de" });
        expect(nothingDone).toBe(true);
        expect(notes).toEqual([{ kind: "changedAtOriginal", element: "Order Placed", model: "Order" }]);
    });

    test("doesn't take an own field for one of the original with the same ID", () => {
        const own = inKitchen(kitchen, [
            { op: "add_element", id: "late", kind: "domain_event", label: "Late" },
            { op: "add_field", id: "f1", of: "late", name: "minutes", type: "whole_number" },
        ]).model;
        const { model, notes } = inKitchen(own, [{ op: "remove_field", id: "f1" }]);
        expect(elementOf(model, "late").fields).toBeUndefined();
        expect(notes).toEqual([]);
    });

    test("gives its original's fields to a copy", () => {
        const { model } = inKitchen(kitchen, [
            { op: "add_element", id: "todo", kind: "read_model", label: "To Do" },
            { op: "copy_fields", from: "start", to: "todo" },
        ]);
        expect(elementOf(model, "todo").fields?.map((f) => [f.id, f.name])).toEqual([
            ["todo.f1", "order ID"],
            ["todo.f2", "extras"],
        ]);
    });

    test("counts with the name it shows when another Element gets a name", () => {
        const renamed = applyChanges(order, [{ op: "rename_element", id: "placed", label: "Order Submitted" }]);
        const add = (label: string): Change[] => [{ op: "add_element", id: "n", kind: "domain_event", label }];
        expect(() => inKitchen(kitchen, add("Order Submitted"), [renamed])).toThrow(/"Order Submitted" \(ID "start"\)/);
        expect(inKitchen(kitchen, add("Order Placed"), [renamed]).model.elements).toHaveLength(3);
    });

    test("isn't outlined by a Statement that didn't change it, although it shows the original's name", () => {
        const next = inKitchen(kitchen, [{ op: "add_element", id: "n", kind: "actor", label: "Cook" }]).model;
        const done = complete(
            { ...submit(emptyState(), { id: "s", text: "x", modeler: "Ann" }), model: kitchen },
            "s",
            next,
            "Added Cook",
        );
        const renamed = applyChanges(order, [{ op: "rename_element", id: "placed", label: "Order Submitted" }]);
        expect(changedElements({ ...done, model: resolveReferences(next, room(renamed, next), KITCHEN) })).toEqual([
            "n",
        ]);
    });
});

describe("giving and ending a reference", () => {
    /** A Model that described the same things itself. */
    const own = applyChanges(emptyModel(), [
        { op: "add_element", id: "shop", kind: "system", label: "Shop" },
        { op: "add_element", id: "c", kind: "command", label: "Order Pizza" },
        { op: "add_element", id: "e", kind: "domain_event", label: "Pizza Ordered" },
        { op: "add_element", id: "r", kind: "read_model", label: "Orders" },
        { op: "add_link", from: "c", to: "shop" },
        { op: "add_link", from: "shop", to: "e", command: "c" },
        { op: "add_link", from: "e", to: "r" },
        { op: "add_field", id: "q", of: "e", name: "quantity", type: "whole_number" },
    ]);

    test.each<[string, string, string, string[], string[]]>([
        ["Domain Event", "e", "placed", ["quantity"], ["Shop"]],
        ["Command", "c", "place", [], ["Shop", "Pizza Ordered"]],
        ["Read Model", "r", "open", [], ["Pizza Ordered"]],
    ])("drops what a %s had of its own, and names it", (_kind, id, original, fields, links) => {
        const { model, notes } = inKitchen(own, [refer(id, original)]);
        const element = elementOf(order, original).label;
        expect(notes).toEqual([{ kind: "droppedForReference", element, model: "Order", fields, links }]);
        const now = elementOf(model, id);
        expect([now.fields, now.handledBy ?? null, now.resultsFrom ?? null]).toEqual([undefined, null, null]);
        expect(model.links.filter((l) => l.to === id)).toEqual([]);
        expect(model.elements.some((e) => e.resultsFrom === id && id === "c")).toBe(false);
    });

    test("ending it copies the current name and fields, which are independent from then on", () => {
        const renamed = applyChanges(order, [{ op: "rename_element", id: "placed", label: "Order Submitted" }]);
        const { model } = inKitchen(kitchen, [{ op: "end_reference", id: "start" }], [renamed]);
        const start = elementOf(model, "start");
        expect(start.reference).toBeUndefined();
        expect(start.label).toBe("Order Submitted");
        expect(start.fields?.map((f) => f.id)).toEqual(["start.f1", "start.f2"]);
        const after = inKitchen(kitchen, [
            { op: "end_reference", id: "start" },
            { op: "rename_element", id: "start", label: "Order Received" },
        ]);
        expect(elementOf(after.model, "start").label).toBe("Order Received");
        expect(after.notes).toEqual([]);
    });

    test("ending one whose original is gone keeps the name it had", () => {
        const removed = applyChanges(order, [{ op: "remove_element", id: "placed" }]);
        const { model } = inKitchen(kitchen, [{ op: "end_reference", id: "start" }], [removed]);
        expect(elementOf(model, "start")).toMatchObject({ label: "Order Placed" });
        expect(elementOf(model, "start").fields).toBeUndefined();
        expect(() => inKitchen(model, [{ op: "end_reference", id: "start" }])).toThrow(/refers to no other Model/);
    });

    test("ending that of a Command sends it to the System under Design again", () => {
        const { model } = inKitchen(emptyModel(), [
            { op: "add_element", id: "c", kind: "command", label: "Place Order" },
            refer("c", "place"),
            { op: "end_reference", id: "c" },
        ]);
        expect(elementOf(model, "c").handledBy).toBe("system-under-design");
    });
});

describe("removing an original", () => {
    test("names the Models that refer to it, and only for that Element", () => {
        const options = { room: { number: ORDER, models: room(order, kitchen) } };
        const notesOf = (id: string) => applyWithNotes(order, [{ op: "remove_element", id }], options).notes;
        expect(notesOf("placed")).toEqual([{ kind: "stillReferredTo", element: "Order Placed", models: ["Kitchen"] }]);
        expect(notesOf("open")).toEqual([]);
    });
});

describe("the Room's other Models for Claude", () => {
    test("have a Title, a number and what can be referred to, without fields", () => {
        expect(otherModels(KITCHEN, room(order, kitchen, emptyModel()))).toEqual([
            {
                number: ORDER,
                title: "Order",
                boundedContext: "Default context",
                elements: [
                    { id: "place", kind: "command", name: "Place Order" },
                    { id: "placed", kind: "domain_event", name: "Order Placed" },
                    { id: "open", kind: "read_model", name: "Open Orders" },
                ],
                components: [{ id: "cart", name: "Shopping Cart" }],
                identifiables: [{ id: "cart", kind: "aggregate", name: "Shopping Cart" }],
            },
        ]);
    });

    test("leave out what leads back to this Model or to nothing", () => {
        expect(otherModels(ORDER, room(order, kitchen))).toEqual([
            { number: KITCHEN, title: "Kitchen", boundedContext: "Default context", elements: [], identifiables: [] },
        ]);
        const removed = applyChanges(order, [{ op: "remove_element", id: "placed" }]);
        expect(otherModels(3, room(removed, kitchen))[1]?.elements).toEqual([]);
    });
});

describe("an Element from another Bounded Context", () => {
    const WAREHOUSE = { number: 2, name: "Warehouse" };
    /** The Room with the kitchen in the Default context and the order Model in the Bounded Context "Warehouse". */
    const across = (its: Model, own: Model): RoomModel[] => [
        { number: ORDER, boundedContext: WAREHOUSE, model: its },
        { number: KITCHEN, boundedContext: DEFAULT_CONTEXT, model: own },
    ];
    const change = (own: Model, changes: Change[], its = order) =>
        applyChanges(own, changes, { room: { number: KITCHEN, models: across(its, own) } });
    const add = (id: string, label = "Order Placed"): Change => ({
        op: "add_element",
        id,
        kind: "domain_event",
        label,
    });
    const names = (model: Model) => model.elements.map((e) => [e.id, e.label]);

    test("says which one, and which Command a Domain Event results from there", () => {
        const shown = elementOf(resolveReferences(kitchen, across(order, kitchen), KITCHEN), "start");
        expect(shown.original).toMatchObject({ boundedContext: WAREHOUSE, resultsFrom: "place" });
    });

    test("says neither if the original was removed or is private", () => {
        for (const its of [
            applyChanges(order, [{ op: "remove_element", id: "placed" }]),
            applyChanges(order, [{ op: "set_private", id: "placed", private: true }]),
        ]) {
            const { original } = elementOf(resolveReferences(kitchen, across(its, kitchen), KITCHEN), "start");
            expect(original).not.toHaveProperty("boundedContext");
            expect(original).not.toHaveProperty("resultsFrom");
        }
    });

    test("can have the name of one of this Model, in whichever order they are added", () => {
        const both = [
            ["own", "Order Placed"],
            ["theirs", "Order Placed"],
        ];
        expect(names(change(emptyModel(), [add("own"), add("theirs"), refer("theirs", "placed")]))).toEqual(both);
        expect(names(change(change(emptyModel(), [add("own")]), [add("theirs"), refer("theirs", "placed")]))).toEqual(
            both,
        );
        const theirsFirst = [both[1]!, both[0]!];
        expect(names(change(emptyModel(), [add("theirs"), add("own"), refer("theirs", "placed")]))).toEqual(
            theirsFirst,
        );
        const referring = change(emptyModel(), [add("theirs"), refer("theirs", "placed")]);
        expect(names(change(referring, [add("own")]))).toEqual(theirsFirst);
        expect(
            names(change(referring, [add("own", "Paid"), { op: "rename_element", id: "own", label: "Order Placed" }])),
        ).toEqual(theirsFirst);
    });

    test("keeps apart from one of this Model when its original is removed", () => {
        const removed = applyChanges(order, [{ op: "remove_element", id: "placed" }]);
        expect(change(kitchen, [add("own")], removed).elements).toHaveLength(kitchen.elements.length + 1);
    });

    test("needs another name once it is this Model's own", () => {
        const both = change(kitchen, [add("own")]);
        expect(() => change(both, [{ op: "end_reference", id: "start" }])).toThrow(/change 1 .*\(ID "own"\)/);
    });

    test("leaves names unique within each Bounded Context", () => {
        expect(() => change(kitchen, [add("own"), add("again")])).toThrow(/change 2 .*\(ID "own"\)/);
        expect(() => inKitchen(kitchen, [add("own")])).toThrow(/\(ID "start"\)/);
    });

    test("is listed for Claude with its Bounded Context, as each Model is", () => {
        const [its, own] = otherModels(3, across(order, kitchen));
        expect(its).toMatchObject({ title: "Order", boundedContext: "Warehouse" });
        expect(its!.elements[1]).toEqual({ id: "placed", kind: "domain_event", name: "Order Placed" });
        expect(own).toMatchObject({ title: "Kitchen", boundedContext: "Default context" });
        expect(own!.elements).toEqual([
            { id: "start", kind: "domain_event", name: "Order Placed", boundedContext: "Warehouse" },
        ]);
    });
});
