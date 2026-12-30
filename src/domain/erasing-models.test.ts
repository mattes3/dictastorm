import { describe, expect, test } from "bun:test";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { mayEraseModel, modelToErase } from "./erasing-models";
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
                    { number: 1, boundedContext: DEFAULT_CONTEXT, model: order },
                    { number, boundedContext: DEFAULT_CONTEXT, model: emptyModel() },
                ],
            },
        },
    ).model;

const room = ({ takenOff }: { takenOff: boolean }): ModelInRoom[] => [
    { number: 1, boundedContext: DEFAULT_CONTEXT, model: order, takenOff },
    { number: 2, boundedContext: DEFAULT_CONTEXT, model: startedByOrder(2, "Kitchen"), takenOff: false },
    { number: 3, boundedContext: DEFAULT_CONTEXT, model: emptyModel(), takenOff: false },
    { number: 4, boundedContext: DEFAULT_CONTEXT, model: startedByOrder(4, null), takenOff: true },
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

describe("the Admin may erase a Model", () => {
    const WRONG_TITLE = { kind: "wrongTitle" } as const;
    const titled = (title: string | null, takenOff = true): ModelInRoom[] => [
        { number: 1, boundedContext: DEFAULT_CONTEXT, model: { ...emptyModel(), title }, takenOff },
    ];

    test("by typing its Title, whatever its case and spaces, because a phone changes those", () => {
        const models = titled("Order a Pizza");
        expect(mayEraseModel(1, models, " order a  PIZZA ")).toEqual(modelToErase(1, models));
        expect(mayEraseModel(1, models, "Order").unwrapErr()).toEqual(WRONG_TITLE);
        expect(mayEraseModel(1, models, "").unwrapErr()).toEqual(WRONG_TITLE);
    });

    test("by typing “Untitled” if it has no Title, as the page shows it", () => {
        expect(mayEraseModel(1, titled(null), "untitled").isOk()).toBe(true);
        expect(mayEraseModel(1, titled(null), "").unwrapErr()).toEqual(WRONG_TITLE);
    });

    test("never while it hangs on its Wall, or if there is none with that number", () => {
        expect(mayEraseModel(1, titled("Order", false), "Order").unwrapErr()).toEqual({ kind: "onItsWall" });
        expect(mayEraseModel(2, titled("Order"), "Order").unwrapErr()).toEqual({ kind: "notFound" });
    });
});
