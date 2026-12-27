import { describe, expect, test } from "bun:test";
import { blueprintOf } from "./blueprint";
import { allFields, type Field } from "./fields";
import { gapsOf } from "./gaps";
import { generateInsidePuml } from "./inside";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model } from "./model";
import { outlineOf } from "./outline";
import { modelsReferringTo, otherModels, type RoomModel, resolveReferences } from "./references";
import { complete, emptyState, startProcessing, submit } from "./state";

const MENU = 1;
const ORDER = 2;
const KITCHEN = 3;

const id = (field: string, of: string, refersTo?: string, refersToModel = 0): Change => ({
    op: "add_field",
    id: field,
    of,
    name: `${field} ID`,
    type: "id",
    identifies: "Pizza",
    refersTo,
    refersToModel,
});

/** The menu Model: the aggregate of the Component Menu contains the Entity Pizza, which has a Value Object. */
const menu = applyChanges(emptyModel(), [
    { op: "set_title", title: "Menu Care" },
    { op: "add_element", id: "menu", kind: "component", label: "Menu" },
    { op: "add_ddd_element", id: "pizza", kind: "entity", name: "Pizza", belongsTo: "menu" },
    { op: "add_ddd_element", id: "price", kind: "value_object", name: "Price", belongsTo: "menu" },
]);

const room = (...models: Model[]): RoomModel[] => models.map((model, i) => ({ number: i + 1, model }));

const BASE = applyChanges(emptyModel(), [
    { op: "set_title", title: "Order" },
    { op: "add_element", id: "cart", kind: "component", label: "Cart" },
    { op: "add_element", id: "add", kind: "command", label: "Add Pizza" },
    { op: "add_link", from: "add", to: "cart" },
]);

/** Applies changes to the order Model, in a Room with the menu Model. */
const inOrder = (model: Model, changes: Change[], menuNow = menu) =>
    applyWithNotes(model, changes, { room: { number: ORDER, models: room(menuNow, model) } });

const order = inOrder(BASE, [id("pizza", "add", "pizza", MENU)]).model;

const fieldOf = (model: Model, element: string): Field =>
    allFields(model.elements.find((e) => e.id === element)!.fields!)[0]!;
/** The Gaps of the Command. */
const gapsAt = (model: Model) => gapsOf(model).filter((g) => g.element === "add");
const blueprintField = (number: number, model: Model, name: string) =>
    blueprintOf(number, model).models[0]!.eventStorming.commands.find((c) => c.name === name)!.fields![0]!;
const without = (model: Model, ...changes: Change[]) => applyChanges(model, changes);
const NO_PIZZA: Change = { op: "remove_ddd_element", id: "pizza" };

describe("an ID that refers to an aggregate or Entity of another Model", () => {
    test("stores the Model's number and the ID there, on the DDD Layer only", () => {
        expect(order.ddd).toEqual({ fields: [{ field: "pizza", refersTo: { model: MENU, element: "pizza" } }] });
        expect(fieldOf(order, "add")).toEqual({ id: "pizza", name: "pizza ID", type: "id", identifies: "Pizza" });
    });

    test("has identifies and refersTo in the Blueprint", () => {
        expect(blueprintField(ORDER, resolveReferences(order, room(menu, order)), "Add Pizza")).toEqual({
            name: "pizza ID",
            type: "ID",
            identifies: "Pizza",
            refersTo: "m1/pizza",
        });
    });

    test("refers to a computed aggregate by an ID that stays when its Component is renamed", () => {
        const { model } = inOrder(BASE, [id("m", "add", "menu", MENU)]);
        expect(model.ddd?.fields).toEqual([{ field: "m", refersTo: { model: MENU, element: "menu/aggregate" } }]);
        const renamed = without(menu, { op: "rename_element", id: "menu", label: "Speisekarte" });
        const now = resolveReferences(model, room(renamed, model));
        expect(blueprintField(ORDER, now, "Add Pizza").refersTo).toBe("m1/menu/aggregate");
        expect(renamed.elements[0]!.label).toBe("Speisekarte");
        expect(blueprintOf(MENU, renamed).models[0]!.ddd.modules[0]!.domain.aggregate!.id).toBe("m1/menu/aggregate");
        expect(gapsAt(now)).toEqual([]);
    });

    test("is optional: without one, an ID is no Gap", () => {
        expect(gapsAt(inOrder(BASE, [id("p", "add")]).model)).toEqual([]);
    });

    test("is a Gap at the field while the Entity is removed, and works again after Undo", () => {
        const broken = resolveReferences(order, room(without(menu, NO_PIZZA), order));
        expect(gapsAt(broken)).toEqual([{ element: "add", field: "pizza", reason: "original removed" }]);
        expect(blueprintField(ORDER, broken, "Add Pizza")).toMatchObject({
            refersTo: "m1/pizza",
            marks: [{ mark: "gap", reason: "original removed" }],
        });
        expect(gapsAt(resolveReferences(order, room(menu, order)))).toEqual([]);
    });

    test("is a Gap too when the Component of an aggregate is gone, or keeps no data any more", () => {
        const { model } = inOrder(BASE, [id("m", "add", "menu", MENU)]);
        const gone: Change[][] = [
            [{ op: "remove_element", id: "menu" }],
            [NO_PIZZA, { op: "set_keeps_data", id: "menu", keepsData: false }],
        ];
        for (const changes of gone) {
            expect(gapsAt(resolveReferences(model, room(without(menu, ...changes), model)))).toHaveLength(1);
        }
    });

    test("can be repeated, and changed otherwise, after the Entity was removed", () => {
        const change: Change = {
            op: "change_field",
            id: "pizza",
            name: "pizza",
            type: "id",
            identifies: "Pizza",
            refersTo: "pizza",
            refersToModel: MENU,
        };
        const { model } = inOrder(order, [change], without(menu, NO_PIZZA));
        expect(fieldOf(model, "add").name).toBe("pizza");
        expect(model.ddd).toEqual(order.ddd);
        const { model: ofMenu } = inOrder(BASE, [id("pizza", "add", "menu", MENU)]);
        const again = inOrder(ofMenu, [{ ...change, refersTo: "menu" }], emptyModel());
        expect(again.model.ddd).toEqual(ofMenu.ddd);
    });

    test("goes away with the field, with its type, and when a change leaves it out", () => {
        const as = (type: "id" | "text", identifies: string | null): Change => ({
            op: "change_field",
            id: "pizza",
            name: "pizza",
            type,
            identifies,
        });
        for (const change of [{ op: "remove_field", id: "pizza" } as Change, as("text", null), as("id", "Pizza")]) {
            expect(inOrder(order, [change]).model.ddd).toBeUndefined();
        }
    });

    test.each<[string, Change, RegExp]>([
        ["a Model the Room doesn't have", id("x", "add", "pizza", 9), /no other Model 9 in this Room.*Hot Spot/],
        ["another Room", id("x", "add", "pizza", "AbC/1" as unknown as number), /no other Model AbC\/1/],
        [
            "something that isn't there",
            id("x", "add", "gone", MENU),
            /no Entity or Component with ID "gone" in Model 1/,
        ],
        ["a Value Object", id("x", "add", "price", MENU), /"price": a Value Object has no ID/],
        ["a Model without a name in it", id("x", "add", "", MENU), /names Model 1, but no aggregate or Entity/],
        [
            "anything, from a text",
            { ...id("x", "add", "pizza", MENU), type: "text" } as Change,
            /only a field of type id/,
        ],
    ])("is refused to %s", (_what, change, reason) => {
        expect(() => inOrder(BASE, [change])).toThrow(reason);
    });

    test("is refused outside a Room", () => {
        expect(() => applyChanges(BASE, [id("x", "add", "pizza", MENU)])).toThrow(/no other Model 1/);
    });
});

describe("an ID that refers to something in the same Model", () => {
    const PIZZA: Change = { op: "add_ddd_element", id: "topping", kind: "entity", name: "Topping", belongsTo: "cart" };

    test("names no Model, also if Claude gives this Model's number, and the Entity may come later in the list", () => {
        for (const number of [0, ORDER]) {
            const { model } = inOrder(BASE, [id("t", "add", "topping", number), PIZZA]);
            expect(model.ddd?.fields).toEqual([{ field: "t", refersTo: { element: "topping" } }]);
            expect(blueprintField(ORDER, model, "Add Pizza").refersTo).toBe("m2/topping");
        }
    });

    test("is a Gap once that is removed, which nothing blocks, and the inside outlines the field", () => {
        const before = applyChanges(BASE, [PIZZA, id("t", "cart", "topping")]);
        const after = applyChanges(before, [{ op: "remove_ddd_element", id: "topping" }]);
        expect(gapsOf(after)).toContainEqual({ element: "cart/aggregate", field: "t", reason: "original removed" });
        const state = startProcessing(
            submit({ ...emptyState(), model: before }, { id: "s", text: "x", modeler: "Ann" }),
            "s",
        );
        expect(outlineOf(complete(state, "s", after, "ok"), "inside/cart").aliases).toContain("aggregate");
    });

    test("can't lead to a Value Object or to a Component that keeps no data", () => {
        const value: Change = { op: "add_ddd_element", id: "v", kind: "value_object", name: "V", belongsTo: "cart" };
        expect(() => applyChanges(BASE, [value, id("x", "add", "v")])).toThrow(/a Value Object has no ID/);
        const none: Change = { op: "set_keeps_data", id: "cart", keepsData: false };
        expect(() => applyChanges(BASE, [none, id("x", "add", "cart")])).toThrow(/keeps no data/);
    });

    test("stays with a copy of the field", () => {
        const copied = applyChanges(BASE, [
            PIZZA,
            id("t", "add", "topping"),
            id("c", "add", "cart"),
            { op: "copy_fields", from: "add", to: "cart" },
        ]);
        expect(copied.ddd?.fields?.map((f) => [f.field, f.refersTo?.element])).toEqual([
            ["t", "topping"],
            ["c", "cart/aggregate"],
            ["cart.t", "topping"],
            ["cart.c", "cart/aggregate"],
        ]);
    });
});

describe("an original whose field is an ID with a reference", () => {
    const ordering = inOrder(order, [id("own", "add", "cart")]).model;
    const kitchen = applyChanges(
        emptyModel(),
        [
            { op: "add_element", id: "a", kind: "command", label: "Add Pizza" },
            { op: "set_reference", id: "a", model: ORDER, original: "add" },
        ],
        { room: { number: KITCHEN, models: room(menu, ordering) } },
    );
    const now = room(menu, ordering, kitchen);

    test("leads to the same places from the Model that refers to it", () => {
        const fields = blueprintOf(KITCHEN, resolveReferences(kitchen, now)).models[0]!.eventStorming.commands[0]!;
        expect(fields.fields!.map((f) => f.refersTo)).toEqual(["m1/pizza", "m2/cart/aggregate"]);
    });

    test("keeps the references when its fields are copied or the reference to it ends", () => {
        const refs = [
            { model: MENU, element: "pizza" },
            { model: ORDER, element: "cart/aggregate" },
        ];
        const options = { room: { number: KITCHEN, models: now } };
        const ended = applyChanges(kitchen, [{ op: "end_reference", id: "a" }], options);
        expect(ended.ddd?.fields?.map((f) => f.refersTo)).toEqual(refs);
        expect(JSON.stringify(ended)).not.toContain("target");
        // Back in the Model that has the aggregate, the reference names no Model.
        const back = applyChanges(
            menu,
            [
                { op: "add_element", id: "a", kind: "command", label: "Add Pizza" },
                { op: "set_reference", id: "a", model: ORDER, original: "add" },
                { op: "end_reference", id: "a" },
            ],
            { room: { number: MENU, models: now } },
        );
        expect(back.ddd?.fields?.map((f) => f.refersTo)).toEqual([{ element: "pizza" }, refs[1]!]);
    });

    test("is drawn again in every Model that shows it when the Entity's Model changes", () => {
        expect(modelsReferringTo({ model: MENU }, now)).toEqual([ORDER, KITCHEN]);
        expect(modelsReferringTo({ model: MENU, element: "price" }, now)).toEqual([]);
        const broken = resolveReferences(kitchen, room(without(menu, NO_PIZZA), ordering, kitchen));
        expect(fieldOf(broken, "a").refersTo?.removed).toBe(true);
    });
});

describe("the inside of a Component", () => {
    const drawn = (menuNow: Model) => {
        const model = resolveReferences(order, room(menuNow, order));
        return generateInsidePuml(model, model.elements.find((e) => e.id === "cart")!, []);
    };

    test("shows in which Model the ID leads, and red that what it refers to is gone", () => {
        expect(drawn(menu)).toContain("pizza ID: ID of Pizza <U+2197> Menu Care\n");
        expect(drawn(without(menu, NO_PIZZA))).toContain(
            "pizza ID: <color:#B00020>ID of Pizza, no longer in Menu Care</color>",
        );
    });

    test("isn't outlined because of a change in the other Model", () => {
        const state = startProcessing(
            submit({ ...emptyState(), model: order }, { id: "s", text: "x", modeler: "Ann" }),
            "s",
        );
        const next = inOrder(order, [{ op: "add_element", id: "n", kind: "actor", label: "Cook" }]).model;
        const done = complete(state, "s", next, "Added Cook");
        const shown = { ...done, model: resolveReferences(next, room(without(menu, NO_PIZZA), next)) };
        expect(outlineOf(shown, "inside/cart")).toEqual({ aliases: [], insides: [] });
    });
});

test("removing an Entity or a Component names the Models whose IDs refer to it", () => {
    const options = { room: { number: MENU, models: room(menu, order) } };
    expect(applyWithNotes(menu, [NO_PIZZA], options).notes).toEqual([
        { kind: "stillReferredTo", element: "Pizza", models: ["Order"] },
    ]);
    const toMenu = inOrder(BASE, [id("m", "add", "menu", MENU)]).model;
    const both = { room: { number: MENU, models: room(menu, toMenu) } };
    expect(applyWithNotes(menu, [{ op: "remove_element", id: "menu" }], both).notes).toEqual([
        { kind: "stillReferredTo", element: "Menu", models: ["Order"] },
    ]);
});

test("Claude's list of the other Models names their aggregates and Entities, and no Value Object", () => {
    expect(otherModels(ORDER, room(menu, order))).toEqual([
        {
            number: MENU,
            title: "Menu Care",
            elements: [],
            identifiables: [
                { id: "menu", kind: "aggregate", name: "Menu" },
                { id: "pizza", kind: "entity", name: "Pizza", component: "Menu" },
            ],
        },
    ]);
});
