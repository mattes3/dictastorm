import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { shownFields } from "./ddd";
import { countFields } from "./fields";
import { gapsOf } from "./gaps";
import { generatePuml } from "./generator";
import { generateInsidePuml, insidePumlAliases } from "./inside";
import { insidesOf } from "./insides";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model } from "./model";
import { outlineOf } from "./outline";
import { resolveReferences } from "./references";
import SCHEMA from "./schemas/blueprint/6.json";
import { complete, emptyState, startProcessing, submit, undo } from "./state";
import { withNotes } from "./summary";

const build = (...changes: Change[]): Model => applyChanges(emptyModel(), changes);
const value = (id: string, name: string, belongsTo: string): Change => ({
    op: "add_ddd_element",
    id,
    kind: "value_object",
    name,
    belongsTo,
});
const entity = (id: string, name: string, belongsTo: string): Change => ({
    op: "add_ddd_element",
    id,
    kind: "entity",
    name,
    belongsTo,
});
const holding = (id: string, of: string, holds: string, name = id): Change => ({
    op: "add_field",
    id,
    of,
    name,
    type: "ddd_element",
    holds,
    list: true,
});

/** Two Components, a Policy, and the Read Model that shows the Shopping Cart. */
const PIZZA = build(
    { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
    { op: "add_element", id: "order", kind: "component", label: "Order" },
    { op: "add_element", id: "bake", kind: "policy", label: "Bake" },
    { op: "add_element", id: "kitchen", kind: "system", label: "Kitchen" },
    { op: "add_element", id: "add", kind: "command", label: "Add Pizza" },
    { op: "add_element", id: "added", kind: "domain_event", label: "Pizza Added" },
    { op: "add_element", id: "view", kind: "read_model", label: "Cart View" },
    { op: "add_link", from: "add", to: "cart" },
    { op: "add_link", from: "cart", to: "added", command: "add" },
    { op: "add_link", from: "added", to: "view" },
);
/** "A Shopping Cart consists of Line Items. A Line Item is a Value Object with a quantity and a pizza ID." */
const LINE_ITEM: Change[] = [
    value("line", "Line Item", "cart"),
    { op: "add_field", id: "line-quantity", of: "line", name: "quantity", type: "whole_number" },
    { op: "add_field", id: "line-pizza", of: "line", name: "pizza ID", type: "id", identifies: "Pizza" },
    holding("cart-lines", "cart", "line", "lines"),
];
const CART = applyChanges(PIZZA, LINE_ITEM);
const VIEWED = applyChanges(CART, [holding("view-lines", "view", "line", "lines")]);

const element = (model: Model, id: string) => model.elements.find((e) => e.id === id)!;
const inside = (model: Model, id: string) => generateInsidePuml(model, element(model, id), []);
const refusal = (model: Model, ...changes: Change[]) => {
    try {
        applyChanges(model, changes);
    } catch (e) {
        return (e as Error).message;
    }
    throw new Error("the changes were not refused");
};

describe("dictated DDD Elements", () => {
    test("are stored apart from the Event Storming Layer, which knows nothing of them", () => {
        expect(VIEWED.ddd).toEqual({
            elements: [
                {
                    id: "line",
                    kind: "value_object",
                    name: "Line Item",
                    belongsTo: "cart",
                    fields: [
                        { id: "line-quantity", name: "quantity", type: "whole_number" },
                        { id: "line-pizza", name: "pizza ID", type: "id", identifies: "Pizza" },
                    ],
                },
            ],
            aggregates: [{ component: "cart", fields: [{ id: "cart-lines", name: "lines", type: null, list: true }] }],
            fields: [
                { field: "cart-lines", holds: "line" },
                { field: "view-lines", holds: "line" },
            ],
        });
        expect(element(VIEWED, "view").fields).toEqual([{ id: "view-lines", name: "lines", type: null, list: true }]);
    });

    test("are missing in a Model saved before there were any, which stays as it is", () => {
        const saved: Model = JSON.parse(JSON.stringify(PIZZA));
        expect(saved).not.toHaveProperty("ddd");
        expect(applyChanges(saved, [])).toStrictEqual(saved);
        expect(insidesOf(saved)[0]!.domain.valueObjects).toEqual([]);
    });

    test("go away without a trace when they are removed", () => {
        const model = applyChanges(CART, [
            { op: "remove_field", id: "cart-lines" },
            { op: "remove_ddd_element", id: "line" },
        ]);
        expect(model).toStrictEqual(PIZZA);
    });

    test("change together with the Event Storming Layer or not at all, and Undo takes back both", () => {
        const before = { ...emptyState(), model: PIZZA };
        const s = startProcessing(submit(before, { id: "s", text: "x", modeler: "Ann" }), "s");
        expect(undo(complete(s, "s", VIEWED, "ok")).model).toEqual(PIZZA);

        const rename: Change = { op: "rename_element", id: "cart", label: "Basket" };
        expect(refusal(PIZZA, rename, value("line", "Line Item", "kitchen"))).toContain("must belong to a Component");
        expect(element(PIZZA, "cart").label).toBe("Shopping Cart");
    });

    test("stay when their Component is renamed, and can change name and kind", () => {
        const model = applyChanges(CART, [
            { op: "rename_element", id: "cart", label: "Basket" },
            { op: "change_ddd_element", id: "line", kind: "entity", name: "Line" },
        ]);
        expect(model.ddd?.elements).toMatchObject([{ id: "line", kind: "entity", name: "Line", belongsTo: "cart" }]);
        expect(model.ddd?.elements?.[0]?.fields).toHaveLength(2);
    });

    test("have an ID that no Element and no computed part has", () => {
        expect(refusal(CART, value("line", "Other", "cart"))).toContain('ID "line" already exists');
        expect(refusal(CART, value("add", "Other", "cart"))).toContain('ID "add" already exists');
        expect(refusal(CART, value("cart/aggregate", "Other", "cart"))).toContain("can't have a slash");
        expect(refusal(CART, { op: "add_element", id: "line", kind: "actor", label: "A" })).toContain("already exists");
    });

    test("are removed with their Component, unless they were moved before", () => {
        const removed = applyChanges(VIEWED, [{ op: "remove_element", id: "cart" }]);
        expect(removed.ddd).toBeUndefined();

        const moved = applyChanges(VIEWED, [
            { op: "move_ddd_element", id: "line", belongsTo: "order" },
            { op: "move_ddd_element", id: "cart", belongsTo: "order" },
            { op: "remove_element", id: "cart" },
        ]);
        expect(moved.ddd?.elements).toMatchObject([{ id: "line", belongsTo: "order" }]);
        expect(moved.ddd?.aggregates).toMatchObject([{ component: "order", fields: [{ id: "cart-lines" }] }]);
        expect(moved.ddd?.fields).toEqual(VIEWED.ddd?.fields);
    });

    test("the details of an aggregate don't move onto a field of the same name", () => {
        const model = applyChanges(CART, [{ op: "add_field", id: "o", of: "order", name: "Lines" }]);
        expect(refusal(model, { op: "move_ddd_element", id: "cart", belongsTo: "order" })).toContain(
            'already has a field "lines"',
        );
    });
});

describe("removing a Value Object", () => {
    test("sets the fields that hold it back to undecided, and the summary names them", () => {
        const { model, notes } = applyWithNotes(VIEWED, [{ op: "remove_ddd_element", id: "line" }]);
        expect(gapsOf(model)).toContainEqual({ element: "view", field: "view-lines", reason: "type undecided" });
        expect(gapsOf(model)).toContainEqual({
            element: "cart/aggregate",
            field: "cart-lines",
            reason: "type undecided",
        });
        expect(withNotes("Removed Line Item", notes, false, "en")).toBe(
            "Removed Line Item. Undecided again without “Line Item”: “lines” of “Cart View”, “lines” of “Shopping Cart”.",
        );
        expect(withNotes("Line Item entfernt", notes, false, "de")).toBe(
            "Line Item entfernt. Ohne „Line Item“ wieder offen: „lines“ von „Cart View“, „lines“ von „Shopping Cart“.",
        );
    });

    test("names no field that the same Statement removes or describes anew", () => {
        const { notes } = applyWithNotes(VIEWED, [
            { op: "remove_field", id: "cart-lines" },
            { op: "remove_ddd_element", id: "line" },
            { op: "change_field", id: "view-lines", name: "lines", type: "text" },
        ]);
        expect(notes).toEqual([]);
    });

    test("a new field with the ID of an old one holds nothing", () => {
        const model = applyChanges(CART, [
            { op: "remove_field", id: "cart-lines" },
            { op: "add_field", id: "cart-lines", of: "cart", name: "lines" },
        ]);
        expect(model.ddd?.fields).toBeUndefined();
    });
});

describe("what may contain what", () => {
    test("the aggregate and an Entity hold Entities and Value Objects, and a Value Object holds Value Objects", () => {
        expect(() =>
            applyChanges(CART, [
                entity("pizza", "Pizza", "cart"),
                entity("topping", "Topping", "cart"),
                value("price", "Price", "cart"),
                holding("f1", "cart", "pizza"),
                holding("f2", "pizza", "topping"),
                holding("f3", "pizza", "price"),
                holding("f4", "line", "price"),
            ]),
        ).not.toThrow();
    });

    test("a Value Object holds no Entity, and learns to hold the ID", () => {
        expect(refusal(CART, entity("pizza", "Pizza", "cart"), holding("p", "line", "pizza"))).toContain(
            'the field "p" of "Line Item" can\'t hold the Entity "Pizza" (ID "pizza"), because a Value Object contains ' +
                'only Value Objects; hold only its ID, in a field of type id, or make "Line Item" an Entity',
        );
    });

    test("nothing contains itself, not even through others", () => {
        expect(refusal(CART, holding("f", "line", "line"))).toContain("would contain itself");
        const problems = refusal(CART, value("a", "A", "cart"), holding("f1", "a", "line"), holding("f2", "line", "a"));
        expect(problems).toContain('Value Object "A" (ID "a") would contain itself. Let one of its fields hold an ID');
    });

    test("another aggregate is referred to only by its ID", () => {
        expect(refusal(CART, holding("f", "cart", "order"))).toContain(
            "another aggregate is referred to only by its ID, so hold only its ID, in a field of type id",
        );
    });

    test("a Policy has Value Objects, but no Entities and no aggregate", () => {
        expect(() => applyChanges(PIZZA, [value("v", "Oven Load", "bake")])).not.toThrow();
        expect(refusal(PIZZA, entity("x", "Oven", "bake"))).toContain(
            'the Policy "bake" keeps no data, so the Entity "Oven" (ID "x") can\'t belong to it. Make it a Value Object, or',
        );
        expect(refusal(PIZZA, { op: "add_field", id: "f", of: "bake", name: "load" })).toContain(
            "a Policy cannot have fields; allowed:",
        );
    });

    test("a Read Model has Value Objects of its own, but no Entities", () => {
        expect(() =>
            applyChanges(CART, [
                value("v", "Menu Line", "view"),
                holding("f1", "view", "v"),
                holding("f2", "v", "line"),
            ]),
        ).not.toThrow();
        expect(refusal(PIZZA, entity("x", "Menu Line", "view"))).toContain("only shows data");
        expect(refusal(PIZZA, value("v", "Menu Line", "view"), holding("f", "add", "v"))).toContain(
            'which only "view" can use. Use a Value Object of a Component, or a group',
        );
    });

    test("a DDD Element belongs to nothing else, and a Hot Spot asks when nobody said where", () => {
        for (const owner of ["kitchen", "add", "nowhere", "line"]) {
            expect(refusal(CART, value("v", "Price", owner))).toContain("leave it out and add a Hot Spot that asks");
        }
    });

    test("Commands, Domain Events and Read Models hold Value Objects of any Component, but no Entities", () => {
        expect(() => applyChanges(CART, [holding("f", "add", "line"), holding("g", "added", "line")])).not.toThrow();
        expect(refusal(CART, entity("pizza", "Pizza", "cart"), holding("p", "add", "pizza"))).toContain(
            "which never leaves its aggregate; hold only its ID",
        );
    });

    test("other Components and Policies can't use a Component's Value Object", () => {
        expect(refusal(CART, holding("f", "order", "line"))).toContain(
            'can\'t hold the Value Object "Line Item" (ID "line"), which belongs to "cart". Add a Value Object of its own to "order"',
        );
        expect(refusal(CART, value("v", "Load", "bake"), holding("f", "v", "line"))).toContain('of its own to "bake"');
        expect(refusal(CART, { op: "move_ddd_element", id: "line", belongsTo: "order" })).toContain(
            "or move both to the same place",
        );
    });

    test("names are unique in a Component, and another one may have the same", () => {
        expect(() => applyChanges(CART, [value("line2", "Line Item", "order")])).not.toThrow();
        expect(refusal(CART, value("line2", "line item", "cart"))).toContain("use that one instead of adding another");
    });

    test("a field holds only what exists, and says what it is", () => {
        expect(refusal(CART, holding("f", "cart", "nothing"))).toContain("there is no Entity or Value Object");
        expect(refusal(CART, holding("f", "cart", ""))).toContain("in holds");
        expect(
            refusal(CART, { op: "add_field", id: "f", of: "cart", name: "x", type: "text", holds: "line" }),
        ).toContain("only a field of type ddd_element holds something");
        expect(refusal(CART, { op: "add_field", id: "f", of: "cart", parent: "cart-lines", name: "price" })).toContain(
            'holds "Line Item" (ID "line"); add the field to that one instead',
        );
    });
});

describe("a Component that keeps no data", () => {
    const NO_DATA: Change = { op: "set_keeps_data", id: "order", keepsData: false };

    test("has neither an aggregate nor a repository, until a Statement says that it keeps data", () => {
        const model = applyChanges(PIZZA, [
            { op: "add_element", id: "price", kind: "command", label: "Calculate Price" },
            { op: "add_link", from: "price", to: "order" },
            NO_DATA,
        ]);
        const order = insidesOf(model).find((m) => m.from.id === "order")!;
        expect(order.domain).toEqual({ entities: [], valueObjects: [], services: [], factories: [] });
        expect(order.application.services[0]!.operations[0]).not.toHaveProperty("calls");
        expect(gapsOf(model).map((g) => g.element)).not.toContain("order/aggregate");
        expect(inside(model, "order")).not.toMatch(/<<(Aggregate|Repository)>>/);

        const again = applyChanges(model, [{ op: "set_keeps_data", id: "order", keepsData: true }]);
        expect(again).not.toHaveProperty("ddd");
    });

    test("can't have details of an aggregate: they stay, and a Hot Spot asks", () => {
        const message = refusal(CART, { op: "set_keeps_data", id: "cart", keepsData: false });
        expect(message).toContain('the field "lines"');
        expect(message).toContain("add a Hot Spot attached to the Component that asks which is right");
        expect(refusal(PIZZA, NO_DATA, entity("x", "Line", "order"))).toContain('the Entity "Line" (ID "x")');
        expect(() => applyChanges(PIZZA, [NO_DATA, value("x", "Discount", "order")])).not.toThrow();
        expect(refusal(PIZZA, { op: "set_keeps_data", id: "bake", keepsData: false })).toContain("only a Component");
    });
});

describe("a field described on one Layer", () => {
    const TYPED = applyChanges(CART, [
        { op: "add_field", id: "view-lines", of: "view", name: "lines", type: "group", list: true },
        { op: "add_field", id: "view-name", of: "view", parent: "view-lines", name: "pizza name", type: "text" },
    ]);
    const toLineItem = { name: "lines", type: "ddd_element", holds: "line", list: true } as const;

    test("keeps its description when a Statement describes it on the other, and a Hot Spot asks", () => {
        const message = refusal(TYPED, { op: "change_field", id: "view-lines", ...toLineItem });
        expect(message).toContain('add a Hot Spot, attached to "view", that asks which description applies');
        expect(refusal(VIEWED, { op: "change_field", id: "view-lines", name: "lines", type: "text" })).toContain(
            'the field "lines" of "Cart View" holds "Line Item"',
        );
    });

    test("takes the other one when a Statement decides, and the first one goes away", () => {
        const model = applyChanges(TYPED, [
            { op: "remove_field", id: "view-lines" },
            { op: "add_field", id: "view-lines", of: "view", ...toLineItem },
        ]);
        expect(model).toEqual({ ...VIEWED, fieldsLanguage: model.fieldsLanguage });
    });

    test("can be described by the DDD Layer while it is a bare name, and is optional or a list as before", () => {
        const bare = applyChanges(CART, [{ op: "add_field", id: "view-lines", of: "view", name: "lines" }]);
        expect(applyChanges(bare, [{ op: "change_field", id: "view-lines", ...toLineItem }])).toEqual(VIEWED);
        const optional = applyChanges(VIEWED, [
            { op: "change_field", id: "view-lines", ...toLineItem, optional: true },
        ]);
        expect(optional.ddd).toEqual(VIEWED.ddd);
    });

    test("on the DDD Layer itself, any description can replace another", () => {
        const model = applyChanges(CART, [{ op: "change_field", id: "cart-lines", name: "lines", type: "text" }]);
        expect(model.ddd?.fields).toBeUndefined();
    });
});

describe("copies of fields", () => {
    test("hold the same Value Object, and can come from a DDD Element", () => {
        const model = applyChanges(VIEWED, [
            { op: "copy_fields", from: "view", to: "add" },
            { op: "copy_fields", from: "line", to: "added" },
        ]);
        expect(model.ddd?.fields).toContainEqual({ field: "add.view-lines", holds: "line" });
        expect(element(model, "added").fields?.map((f) => f.name)).toEqual(["quantity", "pizza ID"]);
    });

    test("never bring a Value Object where it can't be used", () => {
        expect(refusal(CART, { op: "copy_fields", from: "cart", to: "order" })).toContain('belongs to "cart"');
    });
});

describe("both Layers taken together", () => {
    test("are counted on the sticky: a Value Object like a group, only the fields inside", () => {
        const bare = applyChanges(CART, [{ op: "add_field", id: "view-lines", of: "view", name: "lines" }]);
        const count = (m: Model) => countFields(shownFields(m, element(m, "view"))!);
        expect(count(bare)).toEqual({ all: 1, undecided: 1 });
        expect(count(VIEWED)).toEqual({ all: 2, undecided: 0 });
        expect(generatePuml(bare, [])).toContain("1 undecided");
        expect(generatePuml(VIEWED, [])).toContain("2 fields");
    });

    test("have a Gap where the structure is undecided, once, and not where a field is held", () => {
        const model = applyChanges(VIEWED, [
            { op: "add_field", id: "extras", of: "line", name: "extras" },
            value("price", "Price", "cart"),
        ]);
        const gaps = gapsOf(model).filter(
            (g) => g.element !== "order/aggregate" && !["add", "added"].includes(g.element),
        );
        expect(gaps).toEqual([
            { element: "view/lookup", reason: "lookup undecided" },
            { element: "line", field: "extras", reason: "type undecided" },
            { element: "price", reason: "no fields described" },
        ]);
    });
});

describe("an original in another Model whose field holds a Value Object", () => {
    const room = [
        {
            number: 1,
            boundedContext: DEFAULT_CONTEXT,
            model: applyChanges(VIEWED, [{ op: "set_title", title: "Order" }]),
        },
    ];
    const referring = applyChanges(
        emptyModel(),
        [
            { op: "add_element", id: "r", kind: "read_model", label: "Cart" },
            // Has the ID of a field over there, and is no part of the reference.
            { op: "add_element", id: "k", kind: "component", label: "Kitchen" },
            value("own", "Own", "k"),
            holding("view-lines", "k", "own"),
            { op: "set_reference", id: "r", model: 1, original: "view" },
        ],
        { room: { number: 2, models: room } },
    );

    test("shows the fields inside it, and a Blueprint without that Model has them as a group", () => {
        const resolved = resolveReferences(referring, room, 2);
        expect(countFields(shownFields(resolved, element(resolved, "r"))!)).toEqual({ all: 2, undecided: 0 });
        expect(
            blueprintOf({ chosen: [{ number: 2, boundedContext: DEFAULT_CONTEXT, model: resolved }], outside: [] })
                .models[0]!.eventStorming.readModels[0]!.fields,
        ).toEqual([
            {
                name: "lines",
                list: true,
                fields: [
                    { name: "quantity", type: "whole number" },
                    { name: "pizza ID", type: "ID", identifies: "Pizza" },
                ],
            },
        ]);
    });

    test("leaves a group behind when the reference ends", () => {
        const ended = applyChanges(referring, [{ op: "end_reference", id: "r" }], {
            room: { number: 2, models: room },
        });
        expect(element(ended, "r").fields).toMatchObject([
            { id: "r.view-lines", type: "group", list: true, fields: [{ name: "quantity" }, { name: "pizza ID" }] },
        ]);
        expect(JSON.stringify(ended)).not.toContain('"held"');
    });

    test("takes away the Value Objects of the Read Model that starts to refer to it", () => {
        const { model, notes } = applyWithNotes(
            build(
                { op: "add_element", id: "r", kind: "read_model", label: "Cart" },
                value("v", "Cart Line", "r"),
                holding("f", "r", "v"),
            ),
            [{ op: "set_reference", id: "r", model: 1, original: "view" }],
            { room: { number: 2, models: room } },
        );
        expect(model.ddd).toBeUndefined();
        expect(notes).toMatchObject([{ kind: "droppedForReference", fields: ["f"], valueObjects: ["Cart Line"] }]);
        expect(refusal(model, value("v", "Cart Line", "r"))).toContain("whose original is in Model 1");
    });
});

describe("the inside of a Component", () => {
    test("shows what is dictated with a solid border, and arrows to what is contained", () => {
        const model = applyChanges(VIEWED, [
            entity("coupon", "Coupon", "cart"),
            {
                op: "add_field",
                id: "c",
                of: "cart",
                name: "coupon",
                type: "ddd_element",
                holds: "coupon",
                optional: true,
            },
        ]);
        const puml = inside(model, "cart");
        expect(puml).toContain(`  class "Shopping Cart" as aggregate <<Aggregate>> #FFE066 {
  --
  lines: list of Line Item
  coupon (optional): Coupon
  }
  class "Coupon" as d1 <<Entity>> #FFFFFF {
  --
  <color:#B00020>no fields described</color>
  }
  class "Line Item" as d2 <<Value Object>> #FFFFFF {
  --
  quantity: whole number
  pizza ID: ID of Pizza
  }`);
        expect(puml).toContain('\naggregate *--> "*" d2\naggregate *--> "0..1" d1\n');
        // Line Item has a box here, so its fields stand there only.
        expect(puml.match(/quantity/g)).toHaveLength(1);
    });

    test("writes a Value Object that has no box there into the field that holds it", () => {
        const model = applyChanges(CART, [
            { op: "add_element", id: "send", kind: "command", label: "Send" },
            { op: "add_link", from: "send", to: "kitchen" },
            holding("send-lines", "send", "line", "lines"),
        ]);
        expect(inside(model, "kitchen")).toContain(
            "lines: list of Line Item\n<U+00A0><U+00A0><U+00A0><U+00A0>quantity",
        );
    });

    test("has an alias for each DDD Element", () => {
        expect(insidePumlAliases(CART, element(CART, "cart"))).toMatchObject({ add: ["e1"], line: ["d1"] });
    });
});

describe("the outline of a change on the DDD Layer", () => {
    const outline = (before: Model, changes: Change[], diagram: "time" | `inside/${string}`) => {
        const s = submit({ ...emptyState(), model: before }, { id: "s", text: "x", modeler: "Ann" });
        const after = applyChanges(before, changes);
        return outlineOf(complete(startProcessing(s, "s"), "s", after, "ok"), diagram);
    };
    const price: Change = { op: "add_field", id: "p", of: "line", name: "price", type: "amount_of_money" };

    test("is the box inside, the Component in a View, and the bar elsewhere", () => {
        expect(outline(VIEWED, [price], "inside/cart").aliases).toEqual(["d1"]);
        expect(outline(VIEWED, [price], "inside/kitchen")).toEqual({ aliases: [], insides: ["cart"] });
        const renamed: Change = { op: "rename_element", id: "cart", label: "Basket" };
        expect(outline(VIEWED, [price], "time").aliases).toEqual(outline(VIEWED, [renamed], "time").aliases);
    });

    test("is the aggregate for its fields, and the package around the boxes when one is gone", () => {
        const total: Change = { op: "add_field", id: "t", of: "cart", name: "total" };
        expect(outline(CART, [total], "inside/cart").aliases).toEqual(["aggregate"]);
        const unheld = applyChanges(CART, [{ op: "remove_field", id: "cart-lines" }]);
        expect(outline(unheld, [{ op: "remove_ddd_element", id: "line" }], "inside/cart").aliases).toEqual(["module"]);
    });

    test("is the Command, Domain Event or Read Model whose field now holds something else", () => {
        const bare = applyChanges(CART, [{ op: "add_field", id: "f", of: "view", name: "lines", list: true }]);
        const held: Change = {
            op: "change_field",
            id: "f",
            name: "lines",
            type: "ddd_element",
            holds: "line",
            list: true,
        };
        expect(outline(bare, [held], "inside/cart").aliases).toEqual(["e3"]);
    });
});

describe("the Blueprint", () => {
    const model = applyChanges(VIEWED, [
        entity("coupon", "Coupon", "cart"),
        value("menu-line", "Menu Line", "view"),
        holding("vf", "view", "menu-line", "menu"),
        value("load", "Oven Load", "bake"),
    ]);

    test("has Entities, Value Objects and the aggregate's fields, and refers to what a field holds by ID", () => {
        const [m] = blueprintOf({
            chosen: [{ number: 7, boundedContext: DEFAULT_CONTEXT, model }],
            outside: [],
        }).models;
        const cart = m!.ddd.components.find((x) => x.from === "m7/cart")!;
        expect(cart.domain.aggregate).toMatchObject({
            id: "m7/cart/aggregate",
            fields: [{ name: "lines", holds: "m7/line", list: true }],
        });
        expect(cart.domain.aggregate).not.toHaveProperty("marks");
        expect(cart.domain.entities).toEqual([
            { id: "m7/coupon", name: "Coupon", marks: [{ mark: "gap", reason: "no fields described" }] },
        ]);
        expect(cart.domain.valueObjects).toEqual([
            {
                id: "m7/line",
                name: "Line Item",
                fields: [
                    { name: "quantity", type: "whole number" },
                    { name: "pizza ID", type: "ID", identifies: "Pizza" },
                ],
            },
        ]);
        expect(m!.eventStorming.readModels[0]!.fields).toEqual([
            { name: "lines", holds: "m7/line", list: true },
            { name: "menu", holds: "m7/menu-line", list: true },
        ]);
        expect(m!.ddd.valueObjects).toMatchObject([{ id: "m7/menu-line", belongsTo: "m7/view" }]);
        expect(m!.ddd.policies.find((x) => x.from === "m7/bake")!.domain.valueObjects).toMatchObject([
            { id: "m7/load" },
        ]);
    });

    test("keeps to its schema, which describes every new property", () => {
        const schema = JSON.parse(JSON.stringify(SCHEMA), (_key, node) =>
            node?.type === "object" ? { ...node, additionalProperties: false } : node,
        );
        const validate = new Ajv2020({ allErrors: true }).compile(schema);
        validate(
            JSON.parse(
                JSON.stringify(
                    blueprintOf({ chosen: [{ number: 7, boundedContext: DEFAULT_CONTEXT, model }], outside: [] }),
                ),
            ),
        );
        expect(validate.errors).toBeNull();
    });
});
