import { describe, expect, test } from "bun:test";
import { GAP_EXAMPLES, gapIn } from "./gap-examples";
import { findGap, gapId, gapsOf } from "./gaps";
import { applyChanges, emptyModel, type Model } from "./model";
import { ORDER, pizzaRoom, resolvedIn } from "./pizza-models";
import { diagramPuml, drawingSource, elementsWithInside, insideDiagram } from "./views";

describe("the Gaps of a Model", () => {
    test("are none in an empty Model", () => {
        expect(gapsOf(emptyModel())).toEqual([]);
    });

    test("are the Commands that go to the System under Design, in the order of the Model", () => {
        const model = applyChanges(emptyModel(), [
            { op: "add_element", id: "order", kind: "command", label: "Place Order" },
            { op: "add_element", id: "cancel", kind: "command", label: "Cancel Order" },
        ]);
        expect(gapsOf(model)).toEqual([
            { element: "order", reason: "not assigned to a Component" },
            { element: "order", reason: "no fields described" },
            { element: "cancel", reason: "not assigned to a Component" },
            { element: "cancel", reason: "no fields described" },
        ]);
    });

    test("are the Commands without described fields, and each field without a type", () => {
        const model = applyChanges(emptyModel(), [
            { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
            { op: "add_element", id: "add", kind: "command", label: "Add Pizza" },
            { op: "add_link", from: "add", to: "cart" },
            { op: "add_field", id: "q", of: "add", name: "quantity", type: "whole_number" },
            { op: "add_field", id: "x", of: "add", name: "extras" },
            { op: "add_element", id: "empty", kind: "command", label: "Empty Cart" },
            { op: "add_link", from: "empty", to: "cart" },
        ]);
        expect(gapsOf(model)).toEqual([
            { element: "add", field: "x", reason: "type undecided" },
            { element: "empty", reason: "no fields described" },
            { element: "cart/aggregate", reason: "no fields described" },
        ]);
    });

    test("are the fields of an Actor without a type, but not an Actor without fields", () => {
        const actor = applyChanges(emptyModel(), [{ op: "add_element", id: "a", kind: "actor", label: "Customer" }]);
        expect(gapsOf(actor)).toEqual([]);
        const model = applyChanges(actor, [
            { op: "add_field", id: "cid", of: "a", name: "customer ID", type: "id", identifies: "Customer" },
            { op: "add_field", id: "tier", of: "a", name: "tier" },
            { op: "add_field", id: "name", of: "a", name: "name", type: "group" },
        ]);
        expect(gapsOf(model)).toEqual([
            { element: "a", field: "tier", reason: "type undecided" },
            { element: "a", field: "name", reason: "no fields described" },
        ]);
    });

    test("are the Domain Events and Read Models without described fields, and what is undecided inside a group", () => {
        const model = applyChanges(emptyModel(), [
            { op: "add_element", id: "added", kind: "domain_event", label: "Pizza Added" },
            { op: "add_element", id: "month", kind: "domain_event", label: "End of Month Reached" },
            { op: "set_carries_no_data", id: "month", carriesNoData: true },
            { op: "add_element", id: "menu", kind: "read_model", label: "Menu" },
            { op: "add_element", id: "cart", kind: "read_model", label: "Shopping Cart" },
            { op: "add_field", id: "l", of: "cart", name: "lines", type: "group", list: true },
            { op: "add_field", id: "n", of: "cart", parent: "l", name: "pizza name", type: "text" },
            { op: "add_field", id: "x", of: "cart", parent: "l", name: "extras" },
            { op: "add_field", id: "a", of: "cart", name: "address", type: "group" },
        ]);
        expect(gapsOf(model)).toEqual([
            { element: "added", reason: "origin undecided" },
            { element: "added", reason: "no fields described" },
            { element: "month", reason: "origin undecided" },
            { element: "menu", reason: "no fields described" },
            { element: "menu/lookup", reason: "lookup undecided" },
            { element: "cart", field: "x", reason: "type undecided" },
            { element: "cart", field: "a", reason: "no fields described" },
            // No Domain Event updates it, so nobody knows where its data comes from.
            { element: "cart", field: "l", reason: "origin unknown" },
            { element: "cart/lookup", reason: "lookup undecided" },
        ]);
    });

    test("are no Commands that go to a Component or to another System and carry no data", () => {
        const model = applyChanges(emptyModel(), [
            { op: "add_element", id: "shop", kind: "system", label: "Pizza Shop", systemUnderDesign: true },
            { op: "add_element", id: "order", kind: "command", label: "Place Order" },
            { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
            { op: "add_link", from: "order", to: "cart" },
            { op: "add_element", id: "charge", kind: "command", label: "Charge Card" },
            { op: "add_element", id: "psp", kind: "system", label: "Payment Provider" },
            { op: "add_link", from: "charge", to: "psp" },
            { op: "set_carries_no_data", id: "order", carriesNoData: true },
            { op: "set_carries_no_data", id: "charge", carriesNoData: true },
            { op: "set_keeps_data", id: "cart", keepsData: false },
        ]);
        expect(gapsOf(model)).toEqual([]);
    });
});

describe("the ID of a Gap", () => {
    const MODELS = GAP_EXAMPLES.map((e): [string, Model] => [e.about, gapIn(e).model]);
    /** The IDs that the red texts inside each Element of the Model link to. */
    const linked = (model: Model) =>
        elementsWithInside(model).flatMap((e) =>
            [...drawingSource(model, insideDiagram(e.id)).puml.matchAll(/\[\[#(gap-[0-9a-f]+)\{/g)].map((m) => m[1]!),
        );

    test.each([...MODELS, ["the pizza example", resolvedIn(pizzaRoom(), ORDER)] as [string, Model]])(
        "is found for every red text of a drawing: %s",
        (_, model) => {
            for (const id of linked(model)) expect(gapId(findGap(model, id)!)).toBe(id);
        },
    );

    test("stays the same while the Gap is there, and is found no more once it is closed", () => {
        const { model, gap } = gapIn(GAP_EXAMPLES.find((e) => e.about === "a field without a type")!);
        const id = gapId(gap);
        const renamed = applyChanges(model, [{ op: "rename_element", id: "place", label: "Submit Order" }]);
        expect(findGap(renamed, id)).toEqual(gap);
        const closed = applyChanges(model, [
            { op: "change_field", id: gap.field!, name: "special wishes", type: "text" },
        ]);
        expect(findGap(closed, id)).toBeUndefined();
    });

    test("stands in the drawing only, not in the `.puml` to download", () => {
        const { model } = gapIn(GAP_EXAMPLES.find((e) => e.about === "a field without a type")!);
        expect(linked(model).length).toBeGreaterThan(0);
        const download = diagramPuml({ model, statements: [] }, insideDiagram("order"));
        expect(download).toContain("special wishes: <color:#B00020>undecided</color>");
        expect(download).not.toMatch(/\[\[|hyperlink/);
    });
});
