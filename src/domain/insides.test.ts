import { describe, expect, test } from "bun:test";
import { gapsOf } from "./gaps";
import { type Inside, insideOfElement, insidesOf } from "./insides";
import { applyChanges, type Change, emptyModel, type Model } from "./model";

const build = (...changes: Change[]): Model => applyChanges(emptyModel(), changes);

/** Two Components, a Policy, another System, and a Read Model that both Components' Domain Events update. */
const PIZZA = build(
    { op: "add_element", id: "k1", kind: "component", label: "Shopping Cart" },
    { op: "add_element", id: "k2", kind: "component", label: "Order" },
    { op: "add_element", id: "s1", kind: "system", label: "Kitchen" },
    { op: "add_element", id: "c1", kind: "command", label: "Add Pizza" },
    { op: "add_element", id: "c2", kind: "command", label: "Empty Cart" },
    { op: "add_element", id: "c3", kind: "command", label: "Place Order" },
    { op: "add_element", id: "c4", kind: "command", label: "Bake Pizza" },
    { op: "add_element", id: "e1", kind: "domain_event", label: "Pizza Added" },
    { op: "add_element", id: "e2", kind: "domain_event", label: "Order Placed" },
    { op: "add_element", id: "e3", kind: "domain_event", label: "Pizza Baked" },
    { op: "add_element", id: "p1", kind: "policy", label: "Bake Every Ordered Pizza" },
    { op: "add_element", id: "r1", kind: "read_model", label: "Overview" },
    { op: "add_element", id: "r2", kind: "read_model", label: "Oven Load" },
    { op: "add_link", from: "c1", to: "k1" },
    { op: "add_link", from: "c2", to: "k1" },
    { op: "add_link", from: "c3", to: "k2" },
    { op: "add_link", from: "c4", to: "s1" },
    { op: "add_link", from: "k1", to: "e1", command: "c1" },
    { op: "add_link", from: "k2", to: "e2", command: "c3" },
    { op: "add_link", from: "s1", to: "e3", command: "c4" },
    { op: "add_link", from: "e2", to: "p1" },
    { op: "add_link", from: "p1", to: "c4" },
    { op: "add_link", from: "e2", to: "r1" },
    { op: "add_link", from: "e1", to: "r1" },
    { op: "add_link", from: "e3", to: "r1" },
    { op: "add_link", from: "e3", to: "r2" },
    { op: "add_field", id: "f1", of: "c1", name: "pizza ID", type: "id", identifies: "Pizza" },
    { op: "add_field", id: "f2", of: "c1", name: "extras", type: "group" },
    { op: "add_field", id: "f3", of: "c1", parent: "f2", name: "cheese", type: "yes_no" },
    { op: "set_carries_no_data", id: "c2", carriesNoData: true },
);

const insideFrom = (model: Model, id: string): Inside => insidesOf(model).find((m) => m.from.id === id)!;

/** Every ID and every name in the insides, apart from the Elements they were computed from. */
function computed(model: Model) {
    const ids: string[] = [];
    const names: string[] = [];
    const visit = (value: unknown): void => {
        if (Array.isArray(value)) return value.forEach(visit);
        if (!value || typeof value !== "object" || "kind" in value) return;
        for (const [key, inside] of Object.entries(value)) {
            if (key === "id") ids.push(inside);
            else if (key === "name") names.push(inside);
            else if (key !== "field") visit(inside);
        }
    };
    visit(insidesOf(model));
    return { ids, names };
}

describe("the insides of a Model", () => {
    test("are one per Component and one per Policy, in the order of the Model, and none for a System", () => {
        expect(insidesOf(PIZZA).map((m) => [m.id, m.name])).toEqual([
            ["k1/inside", "Shopping Cart"],
            ["k2/inside", "Order"],
            ["p1/inside", "Bake Every Ordered Pizza"],
        ]);
    });

    test("are none without a Component, and the Commands stay Gaps", () => {
        const model = build(
            { op: "add_element", id: "c1", kind: "command", label: "Place Order" },
            { op: "add_element", id: "e1", kind: "domain_event", label: "Order Placed" },
            { op: "add_element", id: "p1", kind: "policy", label: "Confirm Every Order" },
            { op: "add_link", from: "e1", to: "p1" },
        );
        expect(insidesOf(model)).toEqual([]);
        expect(gapsOf(model)).toContainEqual({ element: "c1", reason: "not assigned to a Component" });
    });

    test("can be asked for one by one, a Policy's also in a Model without Components", () => {
        const element = (id: string) => PIZZA.elements.find((e) => e.id === id)!;
        expect(insideOfElement(PIZZA, element("k1"))).toEqual(insideFrom(PIZZA, "k1"));
        expect(insideOfElement(PIZZA, element("s1"))).toBeUndefined();
        const processLevel = build(
            { op: "add_element", id: "e1", kind: "domain_event", label: "Order Placed" },
            { op: "add_element", id: "p1", kind: "policy", label: "Confirm Every Order" },
            { op: "add_link", from: "e1", to: "p1" },
        );
        const policy = processLevel.elements.find((e) => e.id === "p1")!;
        expect(insideOfElement(processLevel, policy)?.application.services[0]?.operations).toMatchObject([
            { name: "On Order Placed", input: { id: "e1" } },
        ]);
    });

    test("keep their IDs when a Component, Command, Policy or Domain Event is renamed, and take the new names", () => {
        const renamed = applyChanges(PIZZA, [
            { op: "rename_element", id: "k1", label: "Basket" },
            { op: "rename_element", id: "c1", label: "Put Pizza in Basket" },
            { op: "rename_element", id: "p1", label: "Start Baking" },
            { op: "rename_element", id: "e2", label: "Order Accepted" },
        ]);
        expect(computed(renamed).ids).toEqual(computed(PIZZA).ids);
        const { names } = computed(renamed);
        for (const name of [
            "Basket",
            "Basket Service",
            "Basket Repository",
            "Put Pizza in Basket",
            "Start Baking Service",
            "On Order Accepted",
        ]) {
            expect(names).toContain(name);
        }
        expect(names.filter((n) => /Shopping Cart|Add Pizza|Bake Every|Order Placed/.test(n))).toEqual([]);
    });

    test("have IDs of their own, each once", () => {
        const { ids } = computed(PIZZA);
        expect(new Set(ids).size).toBe(ids.length);
    });
});

describe("the inside of a Component", () => {
    const cart = insideFrom(PIZZA, "k1");

    test("has an Application Service with one operation per Command, which calls the aggregate", () => {
        expect(cart.application.services).toMatchObject([
            {
                id: "k1/service",
                from: { id: "k1" },
                name: "Shopping Cart Service",
                operations: [
                    {
                        id: "c1/operation",
                        from: { id: "c1" },
                        name: "Add Pizza",
                        input: { id: "c1" },
                        calls: ["k1/aggregate/c1"],
                        resultingEvents: [{ id: "e1" }],
                    },
                    { id: "c2/operation", name: "Empty Cart", calls: ["k1/aggregate/c2"], resultingEvents: [] },
                ],
            },
        ]);
    });

    test("has an aggregate whose operations take the fields of the Command, not the Command", () => {
        expect(cart.domain.aggregate).toMatchObject({
            id: "k1/aggregate",
            from: { id: "k1" },
            name: "Shopping Cart",
            operations: [
                {
                    id: "k1/aggregate/c1",
                    from: { id: "c1" },
                    name: "Add Pizza",
                    inputs: [
                        { field: { name: "pizza ID" }, from: { id: "c1" } },
                        { field: { name: "extras" }, from: { id: "c1" } },
                    ],
                    handsOver: [{ id: "e1" }],
                },
                { id: "k1/aggregate/c2", name: "Empty Cart", inputs: [], handsOver: [] },
            ],
        });
    });

    test("leaves the inputs unknown while nobody has described the Command's fields", () => {
        const [placeOrder] = insideFrom(PIZZA, "k2").domain.aggregate!.operations;
        expect(placeOrder!.name).toBe("Place Order");
        expect(placeOrder!.inputs).toBeUndefined();
    });

    test("has a repository with Find by ID and Store", () => {
        expect(cart.domain.repository).toMatchObject({
            id: "k1/repository",
            from: { id: "k1" },
            name: "Shopping Cart Repository",
            operations: ["Find by ID", "Store"],
        });
    });

    test("has a Read Model of several Components only if its Domain Event was linked to it first", () => {
        const readModels = (model: Model, id: string) => insideFrom(model, id).application.readModels.map((r) => r.id);
        // Order Placed was linked first, although Shopping Cart stands before Order in the Model.
        expect(readModels(PIZZA, "k1")).toEqual([]);
        expect(readModels(PIZZA, "k2")).toEqual(["r1"]);
        const orderLeftOut = applyChanges(PIZZA, [{ op: "remove_link", from: "e2", to: "r1" }]);
        expect(readModels(orderLeftOut, "k1")).toEqual(["r1"]);
    });
});

describe("the inside of a Policy", () => {
    test("has an Application Service that reacts to each Domain Event, and no aggregate or repository", () => {
        const model = applyChanges(PIZZA, [{ op: "add_link", from: "e1", to: "p1" }]);
        const policy = insideFrom(model, "p1");
        expect(policy.application.services).toMatchObject([
            {
                id: "p1/service",
                from: { id: "p1" },
                name: "Bake Every Ordered Pizza Service",
                operations: [
                    { id: "p1/on-e1", name: "On Pizza Added", input: { id: "e1" }, issues: [{ id: "c4" }] },
                    {
                        id: "p1/on-e2",
                        from: { id: "p1" },
                        name: "On Order Placed",
                        input: { id: "e2" },
                        issues: [{ id: "c4" }],
                    },
                ],
            },
        ]);
        expect(policy.application.readModels).toEqual([]);
        expect(policy.domain).toEqual({ entities: [], valueObjects: [], services: [], factories: [] });
    });
});
