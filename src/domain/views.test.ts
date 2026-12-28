import { describe, expect, test } from "bun:test";
import { applyChanges } from "./model";
import { emptyState, type State } from "./state";
import {
    diagramFileName,
    diagramPuml,
    diagramsOf,
    drawingSource,
    drawsNothing,
    hasDiagram,
    insideDiagram,
    VIEWS,
} from "./views";

const withElements = (state: State, ...changes: Parameters<typeof applyChanges>[1]): State => ({
    ...state,
    model: applyChanges(state.model, changes),
});

const oneEvent = withElements(emptyState(), {
    op: "add_element",
    id: "booked",
    kind: "domain_event",
    label: "Ticket Booked",
});

describe("the Views", () => {
    test("are the Time-based View and the Responsibility-based View", () => {
        expect(VIEWS).toEqual(["time", "responsibility"]);
    });

    test("draw nothing for an empty Model", () => {
        expect(drawsNothing(emptyState().model, "time")).toBe(true);
        expect(drawsNothing(emptyState().model, "responsibility")).toBe(true);
    });

    test("draw a Model with a Title or an Element in the Time-based View", () => {
        expect(drawsNothing(oneEvent.model, "time")).toBe(false);
        const titled = withElements(emptyState(), { op: "set_title", title: "Ticket Booking" });
        expect(drawsNothing(titled.model, "time")).toBe(false);
    });

    test("draw the Responsibility-based View only once there is a Component", () => {
        expect(drawsNothing(oneEvent.model, "responsibility")).toBe(true);
        const withComponent = withElements(oneEvent, {
            op: "add_element",
            id: "cart",
            kind: "component",
            label: "Cart",
        });
        expect(drawsNothing(withComponent.model, "responsibility")).toBe(false);
    });

    test("each have their own .puml", () => {
        expect(diagramPuml(oneEvent, "time")).toContain("@startuml");
        expect(diagramPuml(oneEvent, "time")).not.toBe(diagramPuml(oneEvent, "responsibility"));
    });
});

describe("the inside of an Element", () => {
    const pizza = withElements(
        emptyState(),
        { op: "set_title", title: "Pizza Online" },
        { op: "add_element", id: "time", kind: "component", label: "Größter Warenkorb" },
        { op: "add_element", id: "bank", kind: "system", label: "Bank" },
        { op: "add_element", id: "thanks", kind: "policy", label: "Thank for Every Order" },
        { op: "add_element", id: "order", kind: "command", label: "Place Order" },
        { op: "add_link", from: "order", to: "time" },
    ).model;

    test("is a diagram of its own for each Component, Policy and System, whatever its ID", () => {
        expect(diagramsOf(pizza)).toEqual(["time", "responsibility", "inside/time", "inside/bank", "inside/thanks"]);
        expect(drawingSource(pizza, insideDiagram("time")).puml).toContain("<<Aggregate>>");
        expect(drawingSource(pizza, "time").puml).not.toContain("<<Aggregate>>");
    });

    test("downloads under the name of the Model and the Element", () => {
        expect(diagramFileName(pizza, insideDiagram("time"))).toBe("pizza-online-grosster-warenkorb.puml");
    });

    test("draws nothing for a System that no Command goes to, but always something for the others", () => {
        expect(drawsNothing(pizza, insideDiagram("bank"))).toBe(true);
        expect(drawsNothing(pizza, insideDiagram("time"))).toBe(false);
        expect(drawsNothing(pizza, insideDiagram("thanks"))).toBe(false);
    });

    test("is not there for an Element that the Model doesn't have, or that has no inside", () => {
        for (const id of ["gone", "order"]) {
            expect(hasDiagram(pizza, insideDiagram(id))).toBe(false);
            expect(drawsNothing(pizza, insideDiagram(id))).toBe(true);
        }
        expect(hasDiagram(pizza, insideDiagram("bank"))).toBe(true);
        expect(hasDiagram(pizza, "time")).toBe(true);
    });
});
