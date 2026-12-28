import { describe, expect, test } from "bun:test";
import { isTitleTyped, modelToErase } from "./erasing-models";
import { applyChanges, applyWithNotes, emptyModel } from "./model";
import type { ModelInRoom } from "./repositories";

const order = applyChanges(emptyModel(), [
    { op: "set_title", title: "Order" },
    { op: "add_element", id: "placed", kind: "domain_event", label: "Order Placed" },
]);

/** A Model that starts with "Order Placed" from the order Model, which is Model 1. */
const startedByOrder = (number: number, title: string | null) =>
    applyWithNotes(
        emptyModel(),
        [
            { op: "set_title", title },
            { op: "add_element", id: "start", kind: "domain_event", label: "Order Placed", role: "trigger" },
            { op: "set_reference", id: "start", model: 1, original: "placed" },
        ],
        {
            language: "en",
            room: {
                number,
                models: [
                    { number: 1, model: order },
                    { number, model: emptyModel() },
                ],
            },
        },
    ).model;

const room = ({ takenOff }: { takenOff: boolean }): ModelInRoom[] => [
    { number: 1, model: order, takenOff },
    { number: 2, model: startedByOrder(2, "Kitchen"), takenOff: false },
    { number: 3, model: emptyModel(), takenOff: false },
    { number: 4, model: startedByOrder(4, null), takenOff: true },
];

describe("a Model to erase", () => {
    test("is one that is taken off, with its Title and the other Models that refer to it", () => {
        expect(modelToErase(1, room({ takenOff: true })).unwrap()).toEqual({
            number: 1,
            title: "Order",
            referring: [
                { number: 2, name: "Kitchen" },
                { number: 4, name: "Model 4" },
            ],
        });
    });

    test("is never one that hangs on its Wall", () => {
        expect(modelToErase(1, room({ takenOff: false })).unwrapErr()).toEqual({ kind: "onItsWall" });
    });

    test("is not found if the Room has none with that number", () => {
        expect(modelToErase(9, room({ takenOff: true })).unwrapErr()).toEqual({ kind: "notFound" });
    });
});

describe("the Title typed to erase a Model", () => {
    test("is the Model's, whatever its case and spaces, because a phone changes those", () => {
        expect(isTitleTyped(" order a  PIZZA ", "Order a Pizza")).toBe(true);
        expect(isTitleTyped("Order", "Order a Pizza")).toBe(false);
        expect(isTitleTyped("", "Order a Pizza")).toBe(false);
    });

    test("is “Untitled” for a Model without one, as the page shows it", () => {
        expect(isTitleTyped("untitled", null)).toBe(true);
        expect(isTitleTyped("", null)).toBe(false);
    });
});
