import { describe, expect, test } from "bun:test";
import { applyChanges } from "./model";
import { emptyState, type State } from "./state";
import { drawsNothing, VIEWS, viewPuml } from "./views";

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
        expect(viewPuml(oneEvent, "time")).toContain("@startuml");
        expect(viewPuml(oneEvent, "time")).not.toBe(viewPuml(oneEvent, "responsibility"));
    });
});
