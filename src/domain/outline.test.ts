import { describe, expect, test } from "bun:test";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { type Outline, outlineOf } from "./outline";
import { resolveReferences } from "./references";
import { complete, emptyState, type State, startProcessing, submit } from "./state";
import { type Diagram, insideDiagram } from "./views";

const add = (id: string, kind: Extract<Change, { op: "add_element" }>["kind"], label = id): Change => ({
    op: "add_element",
    id,
    kind,
    label,
});
const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });

/**
 * The Cart handles Add and results in Added, which the Cart View shows. The Policy Bake reacts to it
 * and issues Heat, which goes to the Kitchen.
 */
const PIZZA = applyChanges(emptyModel(), [
    add("cart", "component", "Shopping Cart"),
    add("kitchen", "component", "Kitchen"),
    add("bank", "system", "Bank"),
    add("bake", "policy", "Bake"),
    add("add", "command", "Add"),
    add("heat", "command", "Heat"),
    add("added", "domain_event", "Added"),
    add("view", "read_model", "Cart View"),
    link("add", "cart"),
    link("cart", "added", "add"),
    link("added", "view"),
    link("added", "bake"),
    link("bake", "heat"),
    link("heat", "kitchen"),
]);

/** The State after one Statement turned `before` into `after`. */
function processed(before: Model, after: Model): State {
    const s = submit({ ...emptyState(), model: before }, { id: "s1", text: "x", modeler: "Ann" });
    return complete(startProcessing(s, "s1"), "s1", after, "summary");
}
const after = (...changes: Change[]) => processed(PIZZA, applyChanges(PIZZA, changes));

const NOTHING: Outline = { aliases: [], insides: [] };
const inside = (id: string, state: State) => outlineOf(state, insideDiagram(id));
const view = (diagram: Diagram, state: State) => outlineOf(state, diagram).aliases;

describe("inside the changed Component", () => {
    test("a changed Command, Domain Event or Read Model is outlined", () => {
        const field = (of: string): Change => ({
            op: "add_field",
            id: `${of}.f`,
            of,
            name: "price",
            type: "amount_of_money",
        });
        expect(inside("cart", after(field("add"))).aliases).toEqual(["e1"]);
        expect(inside("cart", after(field("added"))).aliases).toEqual(["e2"]);
        expect(inside("cart", after(field("view"))).aliases).toEqual(["e3"]);
    });

    test("the Storage Style and an implied field outline the aggregate", () => {
        const style: Change = { op: "set_storage_style", id: "cart", storageStyle: "event_sourced" };
        expect(inside("cart", after(style)).aliases).toEqual(["aggregate"]);
        const before = applyChanges(PIZZA, [
            style,
            { op: "add_field", id: "open", of: "cart", name: "open", type: "yes_no" },
        ]);
        const said: Change = { op: "set_implied_field", domainEvent: "added", text: "It becomes yes.", field: "open" };
        expect(inside("cart", processed(before, applyChanges(before, [said]))).aliases).toEqual(["aggregate"]);
    });

    test("a new Command also outlines the Application Service that gets its operation", () => {
        const state = after(add("empty", "command", "Empty Cart"), link("empty", "cart"));
        expect(inside("cart", state).aliases).toEqual(["e2", "service"]);
    });

    test("a renamed Command also outlines the Application Service, whose operation has a new name", () => {
        const state = after({ op: "rename_element", id: "add", label: "Add Pizza" });
        expect(inside("cart", state).aliases).toEqual(["e1", "service"]);
    });

    test("a removed Command outlines the Application Service that loses its operation", () => {
        expect(inside("cart", after({ op: "remove_element", id: "add" })).aliases).toEqual(["service"]);
    });

    test("a new name of the Component outlines every box that is named after it", () => {
        const state = after({ op: "rename_element", id: "cart", label: "Basket" });
        expect(inside("cart", state).aliases).toEqual(["module", "service", "aggregate", "repository"]);
    });

    test("so it is inside a Policy and a System, which has no Application Service", () => {
        const reacts = after(add("paid", "domain_event", "Paid"), link("paid", "bake"));
        expect(inside("bake", reacts).aliases).toEqual(["e2", "service"]);
        const charges = after(add("charge", "command", "Charge"), link("charge", "bank"));
        expect(inside("bank", charges).aliases).toEqual(["e1"]);
    });
});

describe("in a View", () => {
    test("the Component is outlined if only its inside changed", () => {
        // The Responsibility-based View doesn't show Read Models. There e1 is the Cart, or the first Command.
        const state = after({ op: "add_field", id: "f", of: "view", name: "total", type: "amount_of_money" });
        expect(view("time", state)).toHaveLength(1);
        expect(view("responsibility", state)).toEqual(["e1"]);
        const cart = after({ op: "rename_element", id: "cart", label: "Basket" });
        expect(view("responsibility", state)).toEqual(view("responsibility", cart));
    });

    test("it is outlined when it loses a Command, which is no longer there to outline", () => {
        const removed = after({ op: "remove_element", id: "add" });
        // e1 is the Cart. The Time-based View also shows Added (e6), which no longer results from a Command.
        expect(view("responsibility", removed)).toEqual(["e1"]);
        expect(view("time", removed)).toEqual(["e6", "e1"]);
    });

    test("a changed Element that the View shows is outlined alone, without its Component", () => {
        const state = after({ op: "rename_element", id: "add", label: "Add Pizza" });
        expect(view("time", state)).toHaveLength(1);
        expect(view("responsibility", state)).toHaveLength(1);
        expect(view("responsibility", state)).not.toEqual(["e1"]);
    });
});

describe("inside another Component", () => {
    test("nothing is outlined, and the changed Component is marked in the bar", () => {
        const state = after(add("empty", "command", "Empty Cart"), link("empty", "cart"));
        expect(inside("kitchen", state)).toEqual({ aliases: [], insides: ["cart"] });
        expect(inside("cart", state).insides).toEqual([]);
    });

    test("everything that shows the changed Element is marked", () => {
        const state = after({ op: "add_field", id: "f", of: "added", name: "price", type: "amount_of_money" });
        expect(inside("kitchen", state)).toEqual({ aliases: [], insides: ["cart", "bake"] });
    });

    test("a new System is marked, although it has nothing inside yet", () => {
        expect(inside("kitchen", after(add("post", "system", "Post"))).insides).toEqual(["post"]);
    });
});

describe("nothing is outlined", () => {
    const everywhere: Diagram[] = ["time", "responsibility", insideDiagram("cart"), insideDiagram("gone")];

    test.each(everywhere)("in %s before the first Statement, nor after one that changed nothing", (diagram) => {
        expect(outlineOf({ ...emptyState(), model: PIZZA }, diagram)).toEqual(NOTHING);
        expect(outlineOf(after(), diagram)).toEqual(NOTHING);
    });

    test("for a new name of an original in another Model, which no Statement here dictated", () => {
        const order = applyChanges(emptyModel(), [add("placed", "domain_event", "Order Placed")]);
        const options = { room: { number: 1, models: [{ number: 2, boundedContext: DEFAULT_CONTEXT, model: order }] } };
        const stored = applyChanges(
            PIZZA,
            [{ op: "set_reference", id: "added", model: 2, original: "placed" } as Change],
            options,
        );
        const renamed = applyChanges(order, [{ op: "rename_element", id: "placed", label: "Order Sent" }]);
        const now = applyChanges(stored, [{ op: "rename_element", id: "kitchen", label: "Oven" }]);
        const state = processed(
            stored,
            resolveReferences(now, [{ number: 2, boundedContext: DEFAULT_CONTEXT, model: renamed }], 1),
        );
        expect(inside("bake", state)).toEqual({ aliases: [], insides: ["kitchen"] });
    });
});
