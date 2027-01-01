import { describe, expect, test } from "bun:test";
import {
    type BoundedContextInRoom,
    boundedContextName,
    boundedContextRename,
    forNewModel,
    mayRemove,
    withTheirModels,
} from "./bounded-contexts";
import { applyWithNotes, type Change, emptyModel, type Model } from "./model";
import type { RoomModel } from "./references";

const ORDERING: BoundedContextInRoom = { number: 2, name: "Ordering", modelCount: 3 };
const WAREHOUSE: BoundedContextInRoom = { number: 5, name: "Warehouse", modelCount: 0 };
const BOTH = [ORDERING, WAREHOUSE];

describe("the name of a Bounded Context", () => {
    test("is kept trimmed, with up to 80 characters", () => {
        expect(boundedContextName("  Payments ", BOTH).unwrap()).toBe("Payments");
        expect(boundedContextName("x".repeat(80), BOTH).unwrap()).toBe("x".repeat(80));
    });

    test("is refused if it is empty, too long, or taken in the Room in any case", () => {
        const refused = (raw: string) => boundedContextName(raw, BOTH).unwrapErr();
        expect(refused("  ")).toEqual({ kind: "invalidBoundedContextName", reason: "empty" });
        expect(refused("x".repeat(81))).toEqual({ kind: "invalidBoundedContextName", reason: "tooLong" });
        expect(refused(" WAREHOUSE ")).toEqual({ kind: "invalidBoundedContextName", reason: "taken" });
    });

    test("may change only its case, but not become another one's", () => {
        expect(boundedContextRename(WAREHOUSE, "WareHouse", BOTH).unwrap()).toBe("WareHouse");
        expect(boundedContextRename(WAREHOUSE, "ordering", BOTH).unwrapErr().reason).toBe("taken");
    });
});

describe("removing a Bounded Context", () => {
    test("works while no Model belongs to it", () => {
        expect(mayRemove(WAREHOUSE, BOTH).isOk()).toBe(true);
    });

    test("is refused while a Model belongs to it", () => {
        expect(mayRemove(ORDERING, BOTH).unwrapErr()).toEqual({ kind: "notRemovable", reason: "hasModels" });
    });

    test("is refused for the last one of the Room, also without Models", () => {
        expect(mayRemove(WAREHOUSE, [WAREHOUSE]).unwrapErr()).toEqual({ kind: "notRemovable", reason: "last" });
    });
});

test("a new Model belongs to the Bounded Context with the lowest number", () => {
    expect(forNewModel([WAREHOUSE, ORDERING])).toBe(ORDERING);
});

test("a Bounded Context is listed with its Models, those taken off too, which are the ones that count", () => {
    const model = (number: number, boundedContext: number, title: string | null, takenOff = false) => ({
        number,
        boundedContext: { number: boundedContext, name: "as read with the Model" },
        model: { ...emptyModel(), title },
        takenOff,
    });
    const listed = withTheirModels(
        [ORDERING, WAREHOUSE],
        [model(1, 5, "Restock"), model(2, 2, null), model(4, 5, "Count Stock", true)],
    );
    expect(listed).toEqual([
        {
            number: 2,
            name: "Ordering",
            modelCount: 1,
            models: [{ number: 2, title: null, takenOff: false }],
            modules: [],
            inNoModule: [],
        },
        {
            number: 5,
            name: "Warehouse",
            modelCount: 2,
            models: [
                { number: 1, title: "Restock", takenOff: false },
                { number: 4, title: "Count Stock", takenOff: true },
            ],
            modules: [],
            inNoModule: [],
        },
    ]);
});

describe("what belongs to the Modules of a Bounded Context", () => {
    const STORAGE = { number: 1, name: "Storage" };
    const OUTBOUND = { number: 4, name: "Outbound" };
    const IN_WAREHOUSE: BoundedContextInRoom = { ...WAREHOUSE, modules: [STORAGE, OUTBOUND] };
    const DELIVERY = 1;
    const ORDERS = 2;

    const inRoom = (number: number, model: Model, boundedContext = IN_WAREHOUSE, takenOff = false) => ({
        number,
        boundedContext,
        model,
        takenOff,
    });
    const dictated = (number: number, changes: Change[], others: RoomModel[] = []) =>
        applyWithNotes(emptyModel(), changes, {
            language: "en",
            room: { number, models: [...others, inRoom(number, emptyModel())] },
        }).model;
    const delivery = dictated(DELIVERY, [
        { op: "add_element", id: "stock", kind: "component", label: "Stock Item" },
        { op: "add_element", id: "restock", kind: "policy", label: "Restock" },
        { op: "add_element", id: "unnamed", kind: "component", label: "Component" },
        { op: "add_element", id: "notify", kind: "policy", label: "Notify Buyer" },
        { op: "add_element", id: "add", kind: "command", label: "Add Stock" },
        { op: "set_module", id: "stock", module: 1 },
        { op: "set_module", id: "restock", module: 1 },
    ]);
    /** The names listed for the Warehouse: below each Module, and in none. */
    const names = (models: ReturnType<typeof inRoom>[], context = IN_WAREHOUSE): Record<string, string[]> => {
        const { modules, inNoModule } = withTheirModels([ORDERING, context], models)[1]!;
        return {
            ...Object.fromEntries(modules.map((m) => [m.name, m.elements.map((e) => e.name)])),
            none: inNoModule.map((e) => e.name),
        };
    };

    test("is listed below each Module, and the rest apart", () => {
        expect(withTheirModels([IN_WAREHOUSE], [inRoom(DELIVERY, delivery)])[0]).toMatchObject({
            modules: [
                {
                    ...STORAGE,
                    elements: [
                        { model: DELIVERY, id: "stock", kind: "component", name: "Stock Item" },
                        { model: DELIVERY, id: "restock", kind: "policy", name: "Restock" },
                    ],
                },
                { ...OUTBOUND, elements: [] },
            ],
            inNoModule: [
                { model: DELIVERY, id: "unnamed", kind: "component", name: "Component" },
                { model: DELIVERY, id: "notify", kind: "policy", name: "Notify Buyer" },
            ],
        });
    });

    test("has a Component that two Models show once, from the Model with its Original", () => {
        const orders = dictated(
            ORDERS,
            [
                { op: "add_element", id: "item", kind: "component", label: "Stock Item" },
                { op: "set_reference", id: "item", model: DELIVERY, original: "stock" },
            ],
            [inRoom(DELIVERY, delivery)],
        );
        const [warehouse] = withTheirModels([IN_WAREHOUSE], [inRoom(DELIVERY, delivery), inRoom(ORDERS, orders)]);
        const all = [...warehouse!.modules.flatMap((m) => m.elements), ...warehouse!.inNoModule];
        expect(all.filter((e) => e.name === "Stock Item")).toEqual([
            { model: DELIVERY, id: "stock", kind: "component", name: "Stock Item" },
        ]);
    });

    test("is in no Module once that one is removed", () => {
        const left = { ...IN_WAREHOUSE, modules: [OUTBOUND] };
        expect(names([inRoom(DELIVERY, delivery, left)], left)).toEqual({
            Outbound: [],
            none: ["Stock Item", "Restock", "Component", "Notify Buyer"],
        });
    });

    test("is in no Module after its Model got another Bounded Context", () => {
        const ordering = { ...ORDERING, modules: [{ number: 5, name: "Basket" }] };
        const [before, after] = withTheirModels([IN_WAREHOUSE, ordering], [inRoom(DELIVERY, delivery, ordering)]);
        expect([...before!.modules.flatMap((m) => m.elements), ...before!.inNoModule]).toEqual([]);
        expect(after!.modules[0]!.elements).toEqual([]);
        expect(after!.inNoModule.map((e) => e.name)).toEqual(["Stock Item", "Restock", "Component", "Notify Buyer"]);
    });

    test("leaves out a Model that is taken off", () => {
        expect(names([inRoom(DELIVERY, delivery, IN_WAREHOUSE, true)])).toEqual({
            Storage: [],
            Outbound: [],
            none: [],
        });
    });

    test("isn't listed at all without a Module", () => {
        expect(names([inRoom(DELIVERY, delivery, WAREHOUSE)], WAREHOUSE)).toEqual({ none: [] });
    });
});
