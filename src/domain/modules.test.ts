import { describe, expect, test } from "bun:test";
import { blueprintOf } from "./blueprint";
import type { BoundedContext } from "./bounded-contexts";
import { choose } from "./chosen-models";
import { gapsOf } from "./gaps";
import { generatePuml } from "./generator";
import { generateInsidePuml } from "./inside";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model } from "./model";
import { moduleName, moduleRename } from "./modules";
import { dependsOnRoom, type RoomModel, resolveReferences, withModulesOf } from "./references";
import { withNotes } from "./summary";

const STORAGE = { number: 1, name: "Storage" };
const INBOUND = { number: 4, name: "Inbound" };
const WAREHOUSE: BoundedContext = { number: 2, name: "Warehouse", modules: [STORAGE, INBOUND] };
const ORDERING: BoundedContext = { number: 3, name: "Ordering", modules: [{ number: 5, name: "Storage" }] };

describe("the name of a Module", () => {
    const both = [STORAGE, INBOUND];

    test("follows the rules of a Bounded Context's name", () => {
        expect(moduleName(" Outbound ", both).unwrap()).toBe("Outbound");
        expect(moduleName(" ", both).unwrapErr()).toEqual({ kind: "invalidModuleName", reason: "empty" });
        expect(moduleName("x".repeat(81), both).unwrapErr().reason).toBe("tooLong");
        expect(moduleName("STORAGE", both).unwrapErr().reason).toBe("taken");
    });

    test("can change only its case", () => {
        expect(moduleRename(STORAGE, "storage", both).unwrap()).toBe("storage");
        expect(moduleRename(STORAGE, "inbound", both).unwrapErr().reason).toBe("taken");
    });
});

const DELIVERY = 1;
const ORDERS = 2;

/** A Component with a Command, and a Policy that issues it. */
const DELIVERED: Change[] = [
    { op: "set_title", title: "Supplier delivers goods" },
    { op: "add_element", id: "stock", kind: "component", label: "Stock Item" },
    { op: "add_element", id: "add", kind: "command", label: "Add Stock" },
    { op: "add_element", id: "added", kind: "domain_event", label: "Stock Added" },
    { op: "add_element", id: "arrived", kind: "domain_event", label: "Goods Arrived" },
    { op: "add_element", id: "restock", kind: "policy", label: "Restock" },
    { op: "add_link", from: "add", to: "stock" },
    { op: "add_link", from: "stock", to: "added", command: "add" },
    { op: "add_link", from: "arrived", to: "restock" },
    { op: "add_link", from: "restock", to: "add" },
];
const delivery = applyChanges(emptyModel(), DELIVERED);

const room = (own: Model, context = WAREHOUSE): RoomModel[] => [
    { number: DELIVERY, boundedContext: context, model: own },
];
const change = (own: Model, changes: Change[], models = room(own), number = DELIVERY) =>
    applyWithNotes(own, changes, { language: "en", room: { number, models } });
const put = (id: string, module: number): Change => ({ op: "set_module", id, module });
const element = (model: Model, id: string) => model.elements.find((e) => e.id === id)!;
const shown = (own: Model, context?: BoundedContext) => resolveReferences(own, room(own, context), DELIVERY);

const placed = change(delivery, [put("stock", 1), put("restock", 4)]).model;

describe("set_module", () => {
    test("puts a Component and a Policy into a Module, changes that and takes it back", () => {
        expect(element(placed, "stock").module).toBe(1);
        expect(element(placed, "restock").module).toBe(4);
        const moved = change(placed, [put("stock", 4), put("restock", 0)]).model;
        expect(element(moved, "stock").module).toBe(4);
        expect(moved).toEqual(change(delivery, [put("stock", 4)]).model);
        expect(change(placed, [put("stock", 0), put("restock", 0)]).model).toEqual({
            ...delivery,
            dictationLanguage: "en",
        });
    });

    test("is refused for any other Element", () => {
        expect(() => change(delivery, [put("add", 1)])).toThrow(
            'only a Component or a Policy can belong to a Module, and "add" is a Command; leave this change out',
        );
    });

    test("is refused for a Module that isn't in the Bounded Context of the Model", () => {
        for (const number of [5, 9]) {
            expect(() => change(delivery, [put("stock", number)])).toThrow(
                new RegExp(
                    `no Module ${number} in the Bounded Context "Warehouse".*Hot Spot.*on the Bounded Contexts page`,
                ),
            );
        }
        expect(() => applyChanges(delivery, [put("stock", 1)])).toThrow(/no Module 1/);
    });
});

describe("a Module", () => {
    test("shows by its current name", () => {
        expect(element(shown(placed), "stock").moduleName).toBe("Storage");
        const renamed = { ...WAREHOUSE, modules: [{ number: 1, name: "Shelves" }, INBOUND] };
        expect(element(shown(placed, renamed), "stock").moduleName).toBe("Shelves");
    });

    test("shows no longer once it is removed, or the Model gets another Bounded Context", () => {
        const removed: BoundedContext = { ...WAREHOUSE, modules: [INBOUND] };
        for (const context of [removed, ORDERING, { number: 2, name: "Warehouse" }]) {
            expect(element(shown(placed, context), "stock")).toEqual(element(delivery, "stock"));
            expect(element(withModulesOf(context, placed), "stock")).toEqual(element(delivery, "stock"));
        }
        expect(element(shown(placed, removed), "restock").moduleName).toBe("Inbound");
    });

    test("depends on the Room, also for a Policy in a Model without a Component", () => {
        const policy = applyChanges(emptyModel(), [{ op: "add_element", id: "p", kind: "policy", label: "Restock" }]);
        expect(dependsOnRoom(policy)).toBe(false);
        expect(dependsOnRoom(change(policy, [put("p", 1)]).model)).toBe(true);
    });

    test("changes no diagram and adds no Gap", () => {
        const [without, within] = [shown(delivery), shown(placed)];
        expect(generatePuml(within, [])).toBe(generatePuml(without, []));
        for (const id of ["stock", "restock"]) {
            expect(generateInsidePuml(within, element(within, id), [])).toBe(
                generateInsidePuml(without, element(without, id), []),
            );
        }
        expect(gapsOf(within)).toEqual(gapsOf(without));
    });
});

describe("a Component with a reference", () => {
    const REFER: Change = { op: "set_reference", id: "item", model: DELIVERY, original: "stock" };
    const both = (own: Model, its = placed): RoomModel[] => [
        ...room(its),
        { number: ORDERS, boundedContext: WAREHOUSE, model: own },
    ];
    const inOrders = (own: Model, changes: Change[]) => change(own, changes, both(own), ORDERS);
    const described = applyChanges(emptyModel(), [
        { op: "add_element", id: "item", kind: "component", label: "Stock Item" },
    ]);
    const referring = inOrders(described, [REFER]).model;

    test("belongs to the Module of its original", () => {
        expect(element(resolveReferences(referring, both(referring), ORDERS), "item")).toMatchObject({
            module: 1,
            moduleName: "Storage",
        });
        expect(element(referring, "item").module).toBeUndefined();
        const none = resolveReferences(referring, both(referring, delivery), ORDERS);
        expect(element(none, "item").module).toBeUndefined();
    });

    test("can be put into a Module only at its original", () => {
        for (const number of [4, 0]) {
            expect(() => inOrders(referring, [put("item", number)])).toThrow(
                /"item" has its original in Model 1, and only there it is dictated to which Module it belongs.*leave this change out/,
            );
        }
    });

    test("loses its own Module when it gets the reference, which the summary says", () => {
        const own = inOrders(described, [put("item", 4)]).model;
        const { model, notes } = inOrders(own, [REFER]);
        expect(model).toEqual(referring);
        expect(withNotes("Done.", notes, false, "en")).toContain("its Module “Inbound”");
        expect(withNotes("Fertig.", notes, false, "de")).toContain("Module „Inbound“");
    });
});

describe("the Blueprint", () => {
    const blueprint = (own: Model, context?: BoundedContext) => blueprintOf(choose([DELIVERY], room(own, context)));

    test("lists the Modules of each Bounded Context, and says to which one a Component or a Policy belongs", () => {
        const { boundedContexts, models } = blueprint(placed);
        expect(boundedContexts[0]).toEqual({
            id: "b2",
            name: "Warehouse",
            modules: [
                { id: "b2/mod1", name: "Storage" },
                { id: "b2/mod4", name: "Inbound" },
            ],
            models: ["m1"],
        });
        expect(models[0]!.ddd.components[0]).toMatchObject({ from: "m1/stock", module: "b2/mod1" });
        expect(models[0]!.ddd.policies[0]).toMatchObject({ from: "m1/restock", module: "b2/mod4" });
    });

    test("has an empty list without Modules, and names none that is gone", () => {
        const { boundedContexts, models } = blueprint(placed, { number: 2, name: "Warehouse" });
        expect(boundedContexts[0]!.modules).toEqual([]);
        expect(JSON.stringify(models)).not.toContain('"module"');
    });

    test("explains what a Module is", () => {
        const about = blueprint(placed).about;
        expect(about).toContain("no rules of its own");
        expect(about).toContain("whether a Module becomes a folder");
    });
});
