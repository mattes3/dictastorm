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
        ]);
        expect(gapsOf(model)).toEqual([]);
    });
});
