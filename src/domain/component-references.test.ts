import { describe, expect, test } from "bun:test";
import { blueprintOf } from "./blueprint";
import { type BoundedContext, DEFAULT_CONTEXT } from "./bounded-contexts";
import { choose } from "./chosen-models";
import { gapsOf } from "./gaps";
import { generatePuml } from "./generator";
import { generateInsidePuml } from "./inside";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model } from "./model";
import { modelsShownDifferently, otherModels, type RoomModel, resolveReferences } from "./references";
import { withNotes } from "./summary";
import { undecidedIn } from "./undecided";

const SUPPLIER = 1;
const ORDERS = 2;
const WAREHOUSE = { number: 2, name: "Warehouse" };

/** The Model that describes the Stock Item: its fields, an Entity, an Invariant, an operation of its own. */
const supplier = applyChanges(emptyModel(), [
    { op: "set_title", title: "Supplier delivers goods" },
    { op: "add_element", id: "stock", kind: "component", label: "Stock Item" },
    { op: "add_field", id: "sku", of: "stock", name: "SKU", type: "text" },
    { op: "add_field", id: "free", of: "stock", name: "free quantity", type: "whole_number" },
    { op: "add_ddd_element", id: "batch", kind: "entity", name: "Batch", belongsTo: "stock" },
    { op: "add_field", id: "no", of: "batch", name: "number", type: "text" },
    { op: "add_rule", id: "never", of: "stock", text: "The free quantity is never below zero." },
    { op: "add_operation", id: "count", of: "stock", name: "Count" },
    { op: "add_step", id: "s1", of: "count", text: "Counts all batches." },
    { op: "add_element", id: "add", kind: "command", label: "Add Stock" },
    { op: "add_link", from: "add", to: "stock" },
]);

/** The process in which a Stock Item is reserved, with a Component that nothing is known of yet. */
const PROCESS: Change[] = [
    { op: "set_title", title: "Customer orders" },
    { op: "add_element", id: "item", kind: "component", label: "Stock Item" },
    { op: "add_element", id: "reserve", kind: "command", label: "Reserve Stock" },
    { op: "add_element", id: "reserved", kind: "domain_event", label: "Stock Reserved" },
    { op: "add_link", from: "reserve", to: "item" },
    { op: "add_link", from: "item", to: "reserved", command: "reserve" },
    { op: "add_field", id: "amount", of: "reserve", name: "amount", type: "whole_number" },
];
const REFER: Change = { op: "set_reference", id: "item", model: SUPPLIER, original: "stock" };

/** The Command names an existing Stock Item, so its operation changes that one. */
const STOCK_ID: Change = {
    op: "add_field",
    id: "i",
    of: "reserve",
    name: "stock ID",
    type: "id",
    identifies: "Stock Item",
    refersTo: "item",
};

const room = (own: Model, its: Model = supplier, context: BoundedContext = DEFAULT_CONTEXT): RoomModel[] => [
    { number: SUPPLIER, boundedContext: context, model: its },
    { number: ORDERS, boundedContext: DEFAULT_CONTEXT, model: own },
];
const change = (own: Model, changes: Change[], models = room(own)) =>
    applyWithNotes(own, changes, { language: "en", room: { number: ORDERS, models } });
const shown = (own: Model, models = room(own)) => resolveReferences(own, models, ORDERS);

const orders = change(emptyModel(), [...PROCESS, REFER]).model;
const item = (model: Model) => model.elements.find((e) => e.id === "item")!;
const inside = (model: Model) => generateInsidePuml(model, item(model), []);
const reasonsAt = (model: Model, element: string) =>
    gapsOf(model)
        .filter((g) => g.element === element)
        .map((g) => g.reason);

describe("a Component that refers to its original", () => {
    test("stores only the reference, and shows the name and the fields of the original", () => {
        expect(item(orders).reference).toEqual({ model: SUPPLIER, element: "stock" });
        expect(orders.ddd?.aggregates).toBeUndefined();
        const renamed = applyChanges(supplier, [{ op: "rename_element", id: "stock", label: "Article" }]);
        const its = item(shown(orders, room(orders, renamed)));
        expect(its.label).toBe("Article");
        expect(its.original?.aggregate?.fields?.map((f) => [f.id, f.name])).toEqual([
            ["m1/sku", "SKU"],
            ["m1/free", "free quantity"],
        ]);
        expect(its.original?.aggregate?.entities).toEqual([{ id: "batch", name: "Batch" }]);
    });

    test("is refused in another Bounded Context", () => {
        const own = change(emptyModel(), PROCESS).model;
        expect(() => change(own, [REFER], room(own, supplier, WAREHOUSE))).toThrow(/Bounded Context "Warehouse"/);
    });

    test("keeps its Commands, and loses what was dictated on its state, which the summary names", () => {
        const own = change(emptyModel(), [
            ...PROCESS,
            { op: "add_field", id: "own", of: "item", name: "free quantity", type: "whole_number" },
            { op: "add_field", id: "colour", of: "item", name: "colour", type: "text" },
            { op: "add_ddd_element", id: "shelf", kind: "entity", name: "Shelf", belongsTo: "item" },
            { op: "add_rule", id: "r1", of: "item", text: "There is always a colour." },
            { op: "set_only_one", id: "item", onlyOne: true },
            { op: "add_field", id: "left", of: "reserved", name: "left", type: "whole_number" },
            { op: "set_field_origin", of: "reserve", field: "left", from: "item", fromField: "own" },
        ]).model;
        const { model, notes } = change(own, [REFER]);
        // What is said about a Command follows by the name of the field.
        expect(model.ddd?.origins).toMatchObject([{ field: "left", fromField: "m1/free" }]);
        expect(item(model).reference).toBeDefined();
        expect(model.elements.find((e) => e.id === "reserve")?.handledBy).toBe("item");
        expect(model.elements.find((e) => e.id === "reserved")?.resultsFrom).toBe("reserve");
        expect(model.ddd?.aggregates).toBeUndefined();
        expect(model.ddd?.elements).toBeUndefined();
        expect(model.ddd?.rules).toBeUndefined();
        const summary = withNotes("Done.", notes, false, "en");
        for (const lost of ["colour", "Shelf", "There is always a colour."]) expect(summary).toContain(lost);
        expect(summary).toContain("Supplier delivers goods");
        expect(withNotes("Fertig.", notes, false, "de")).toContain("Shelf");
    });

    test("ends: it keeps its name and its Commands, and has no state", () => {
        const { model, notes } = change(orders, [{ op: "end_reference", id: "item" }]);
        expect(item(model)).toMatchObject({ label: "Stock Item" });
        expect(item(model).reference).toBeUndefined();
        expect(model.elements.find((e) => e.id === "reserve")?.handledBy).toBe("item");
        expect(model.ddd?.aggregates).toBeUndefined();
        expect(notes).toContainEqual({
            kind: "endedWithoutState",
            element: "Stock Item",
            model: "Supplier delivers goods",
        });
        expect(withNotes("Done.", notes, false, "en")).toContain(
            "Its data and rules stay in “Supplier delivers goods”",
        );
    });

    test("can be removed here, and the original stays", () => {
        const { model } = change(orders, [{ op: "remove_element", id: "item" }]);
        expect(model.elements.some((e) => e.id === "item")).toBe(false);
    });
});

describe("the state of a Component is dictated only at its original", () => {
    const cases: [string, Change[]][] = [
        ["the name", [{ op: "rename_element", id: "item", label: "Article" }]],
        ["a new field", [{ op: "add_field", id: "x", of: "item", name: "colour", type: "text" }]],
        [
            "a group with a field inside",
            [
                { op: "add_field", id: "x", of: "item", name: "place", type: "group" },
                { op: "add_field", id: "y", of: "item", parent: "x", name: "aisle", type: "text" },
            ],
        ],
        ["a field of the original", [{ op: "remove_field", id: "m1/sku" }]],
        [
            "an Entity with a field",
            [
                { op: "add_ddd_element", id: "x", kind: "entity", name: "Shelf", belongsTo: "item" },
                { op: "add_field", id: "y", of: "x", name: "number", type: "text" },
            ],
        ],
        ["a Value Object", [{ op: "add_ddd_element", id: "x", kind: "value_object", name: "Size", belongsTo: "item" }]],
        ["a factory", [{ op: "add_ddd_element", id: "x", kind: "factory", name: "Maker", belongsTo: "item" }]],
        ["a service", [{ op: "add_ddd_element", id: "x", kind: "domain_service", name: "Pricing", belongsTo: "item" }]],
        ["an Entity of the original", [{ op: "remove_ddd_element", id: "batch" }]],
        ["an Invariant", [{ op: "add_rule", id: "x", of: "item", text: "It has a colour." }]],
        ["an Invariant of the original", [{ op: "remove_rule", id: "never" }]],
        [
            "an operation with a step",
            [
                { op: "add_operation", id: "x", of: "item", name: "Paint" },
                { op: "add_step", id: "y", of: "x", text: "Paints it." },
            ],
        ],
        ["a finder", [{ op: "add_operation", id: "x", of: "item", name: "Find by SKU", finder: true }]],
        ["that it keeps no data", [{ op: "set_keeps_data", id: "item", keepsData: false }]],
        ["that there is only one", [{ op: "set_only_one", id: "item", onlyOne: true }]],
        ["its Storage Style", [{ op: "set_storage_style", id: "item", storageStyle: "event_sourced" }]],
    ];
    test.each(cases)("%s changes nothing here, and the summary says where to dictate it", (_, changes) => {
        const { model, notes } = change(orders, changes);
        expect({ ...model, dictationLanguage: undefined, fieldsLanguage: undefined }).toEqual({
            ...orders,
            dictationLanguage: undefined,
            fieldsLanguage: undefined,
        });
        expect(notes).toEqual([
            { kind: "changedAtOriginal", element: "Stock Item", model: "Supplier delivers goods", component: true },
        ]);
    });

    test("in both languages", () => {
        const { notes } = change(orders, [{ op: "add_rule", id: "x", of: "item", text: "It has a colour." }]);
        expect(withNotes("Done.", notes, false, "en")).toContain(
            "“Stock Item” is described in “Supplier delivers goods”",
        );
        expect(withNotes("Fertig.", notes, false, "de")).toContain("„Supplier delivers goods“");
    });
});

describe("a Command of a Component whose original is elsewhere", () => {
    test("uses the fields of the original's aggregate for the origins of its Domain Event", () => {
        const { model } = change(orders, [
            STOCK_ID,
            { op: "add_field", id: "e1", of: "reserved", name: "SKU", type: "text" },
            { op: "add_field", id: "e2", of: "reserved", name: "colour", type: "text" },
        ]);
        const its = shown(model);
        const unknown = (m: Model) =>
            gapsOf(m)
                .filter((g) => g.reason === "origin unknown")
                .map((g) => g.field);
        expect(unknown(its)).toEqual(["e2"]);
        const alone = change(emptyModel(), [
            ...PROCESS,
            STOCK_ID,
            { op: "add_field", id: "e1", of: "reserved", name: "SKU", type: "text" },
        ]).model;
        expect(unknown(alone)).toEqual(["e1"]);
    });

    test("can create the aggregate, and then asks for the fields that the Command lacks", () => {
        const { model } = change(orders, [{ op: "set_creation", command: "reserve", creation: "creates" }]);
        const unknown = gapsOf(shown(model)).filter((g) => g.reason === "origin unknown");
        expect(unknown.map((g) => g.field)).toEqual(["m1/sku", "m1/free"]);
    });

    test("has its own Business Rules, steps and Rejections here", () => {
        const { model, notes } = change(orders, [
            { op: "add_rule", id: "r", of: "reserve", text: "Enough is free." },
            { op: "add_step", id: "s", of: "reserve", text: "Takes the amount away." },
            { op: "add_rejection", of: "reserve", name: "Out of Stock" },
        ]);
        expect(notes).toEqual([]);
        expect(model.ddd?.rules).toHaveLength(1);
        expect(model.ddd?.steps).toHaveLength(1);
        expect(model.ddd?.rejections).toHaveLength(1);
    });
});

describe("the Gaps of a Component between Models", () => {
    test("stop a strict Blueprint", () => {
        const own = change(emptyModel(), PROCESS).model;
        const rooms = [room(orders, supplier, WAREHOUSE), room(own)];
        const reasons = rooms.map((models) =>
            undecidedIn(shown(models[1]!.model, models), () => true, true).gaps.map((g) => g.reason),
        );
        expect(reasons[0]).toContain("original in another Bounded Context");
        expect(reasons[1]).toContain("Component described twice");
    });

    test("another Bounded Context: only the name stays, and nothing fails", () => {
        const its = shown(orders, room(orders, supplier, WAREHOUSE));
        expect(reasonsAt(its, "item")).toEqual(["original in another Bounded Context"]);
        expect(item(its)).toMatchObject({ label: "Stock Item" });
        expect(item(its).original?.aggregate).toBeUndefined();
        expect(generatePuml(its, [])).toContain("in another Bounded Context");
        expect(inside(its)).toContain("Bounded Context");
    });

    test("the original is removed, as by an Undo", () => {
        const its = shown(orders, room(orders, emptyModel()));
        expect(reasonsAt(its, "item")).toEqual(["original removed"]);
        expect(inside(its)).toContain("no longer in");
    });

    test("described twice: at both originals, ignoring case, until a reference, another name or another Bounded Context", () => {
        const twice = change(emptyModel(), [
            ...PROCESS,
            { op: "rename_element", id: "item", label: "stock item" },
            { op: "add_field", id: "f", of: "item", name: "SKU", type: "text" },
        ]).model;
        const there = (models: RoomModel[]) =>
            reasonsAt(resolveReferences(models[0]!.model, models, SUPPLIER), "stock");
        const reason = "Component described twice";
        expect(reasonsAt(shown(twice), "item")).toContain(reason);
        expect(there(room(twice))).toContain(reason);
        expect(generatePuml(shown(twice), [])).toContain("described twice");
        expect(inside(shown(twice))).toContain(reason.split(" ")[1]!);
        const closed = [
            change(twice, [REFER]).model,
            change(twice, [{ op: "rename_element", id: "item", label: "Shelf" }]).model,
        ];
        for (const own of closed) {
            expect(reasonsAt(shown(own), "item")).not.toContain(reason);
            expect(there(room(own))).not.toContain(reason);
        }
        const apart = room(twice, supplier, WAREHOUSE);
        expect(reasonsAt(shown(twice, apart), "item")).not.toContain(reason);
        expect(modelsShownDifferently(room(twice), apart)).toEqual([SUPPLIER, ORDERS]);
    });

    test("described twice: in an export, only by a Model that is in it", () => {
        const models = room(change(emptyModel(), PROCESS).model);
        const reasonsIn = (numbers: number[]) =>
            choose(numbers, models).chosen.flatMap((m) => gapsOf(m.model).map((g) => g.reason));
        const reason = "Component described twice";
        expect(reasonsIn([SUPPLIER])).not.toContain(reason);
        expect(reasonsIn([SUPPLIER, ORDERS]).filter((r) => r === reason)).toHaveLength(2);
        // On the page it counts, also while the other Model is taken off.
        const takenOff = models.map((m) => ({ ...m, takenOff: m.number === ORDERS }));
        expect(reasonsAt(resolveReferences(supplier, takenOff, SUPPLIER), "stock")).toContain(reason);
    });

    test("Components that nobody has named yet are no description of the same", () => {
        const unnamed = applyChanges(emptyModel(), [
            { op: "add_element", id: "c", kind: "component", label: "Component" },
        ]);
        expect(gapsOf(shown(unnamed, room(unnamed, unnamed))).map((g) => g.reason)).not.toContain(
            "Component described twice",
        );
    });
});

test("the box and the inside say where the original is", () => {
    const its = shown(orders);
    expect(generatePuml(its, [])).toMatch(/Stock Item.*↗ Supplier/s);
    expect(inside(its)).toMatch(/<U\+2197> Supplier delivers goods/);
});

test("an ID that refers to a Component with a reference refers to the original", () => {
    const { model } = change(orders, [STOCK_ID]);
    expect(model.ddd?.fields?.find((f) => f.field === "i")?.refersTo).toEqual({
        model: SUPPLIER,
        element: "stock/aggregate",
    });
});

describe("Claude's list of the other Models", () => {
    test("has the Components of the same Bounded Context with their fields", () => {
        const [its] = otherModels(ORDERS, room(orders));
        expect(its?.components).toMatchObject([
            { id: "stock", name: "Stock Item", fields: [{ id: "m1/sku", name: "SKU" }, { id: "m1/free" }] },
        ]);
    });
    test("has no Components of another one, but what an ID can refer to", () => {
        const [its] = otherModels(ORDERS, room(orders, supplier, WAREHOUSE));
        expect(its?.components).toBeUndefined();
        expect(its?.identifiables.map((i) => i.name)).toEqual(["Stock Item", "Batch"]);
    });
    test("has no Component that refers to another one", () => {
        const [its] = otherModels(SUPPLIER, room(orders));
        expect(its?.components).toBeUndefined();
        expect(its?.identifiables).toEqual([]);
    });
});

test("the Blueprint names the original of a Component, and marks what is unknown about it", () => {
    const componentIn = (models: RoomModel[], numbers: number[]) =>
        blueprintOf(choose(numbers, models)!)
            .models.find((m) => m.id === "m2")!
            .eventStorming.components.find((c) => c.id === "m2/item");
    expect(componentIn(room(orders), [SUPPLIER, ORDERS])).toMatchObject({
        refersTo: "m1/stock",
        handles: ["m2/reserve"],
    });
    expect(componentIn(room(orders), [ORDERS])).toMatchObject({ refersTo: "m1/stock", outsideThisExport: true });
    expect(componentIn(room(orders, supplier, WAREHOUSE), [SUPPLIER, ORDERS])?.marks).toEqual([
        { mark: "gap", reason: "original in another Bounded Context" },
    ]);
});
