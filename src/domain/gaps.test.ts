import { describe, expect, test } from "bun:test";
import { gapsOf } from "./gaps";
import { applyChanges, emptyModel } from "./model";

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
            { element: "cancel", reason: "not assigned to a Component" },
        ]);
    });

    test("are no Commands that go to a Component or to another System", () => {
        const model = applyChanges(emptyModel(), [
            { op: "add_element", id: "shop", kind: "system", label: "Pizza Shop", systemUnderDesign: true },
            { op: "add_element", id: "order", kind: "command", label: "Place Order" },
            { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
            { op: "add_link", from: "order", to: "cart" },
            { op: "add_element", id: "charge", kind: "command", label: "Charge Card" },
            { op: "add_element", id: "psp", kind: "system", label: "Payment Provider" },
            { op: "add_link", from: "charge", to: "psp" },
        ]);
        expect(gapsOf(model)).toEqual([]);
    });
});
