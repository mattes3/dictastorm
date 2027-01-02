import { describe, expect, test } from "bun:test";
import {
    type AgentQuestion,
    mayAskAnother,
    openQuestions,
    placeOfQuestion,
    questionText,
    subjectOfQuestion,
} from "./agent-questions";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import type { RoomModel } from "./references";

const CHANGES: Change[] = [
    { op: "add_element", id: "stock", kind: "component", label: "Stock Item" },
    { op: "add_element", id: "reserve", kind: "command", label: "Reserve Stock" },
    { op: "add_element", id: "levels", kind: "read_model", label: "Stock Levels" },
    { op: "add_element", id: "refill", kind: "policy", label: "Refill" },
    { op: "add_element", id: "low", kind: "domain_event", label: "Stock Ran Low" },
    { op: "add_element", id: "why", kind: "hot_spot", label: "Who refills?", attachedTo: "refill" },
    { op: "add_link", from: "reserve", to: "stock" },
    { op: "add_link", from: "low", to: "levels" },
    { op: "add_ddd_element", id: "batch", kind: "entity", name: "Batch", belongsTo: "stock" },
    { op: "add_operation", id: "split", of: "batch", name: "Split" },
];
const MODEL = applyChanges(emptyModel(), CHANGES);

describe("the text of an Agent Question", () => {
    test("stays exactly as the agent wrote it", () => {
        expect(questionText("  Who issues\nthis Command? ").unwrap()).toBe("  Who issues\nthis Command? ");
    });

    test("has 1 to 200 characters, and the error names the limit", () => {
        expect(questionText("x".repeat(200)).isOk()).toBe(true);
        // What a reader sees as one character may take two in memory.
        expect(questionText("🍕".repeat(200)).isOk()).toBe(true);
        for (const text of ["", "   ", "x".repeat(201)]) {
            const error = questionText(text).unwrapErr();
            expect(error.kind).toBe("agentQuestionRefused");
            expect(error.reason).toContain("1 to 200 characters");
        }
        expect(questionText("x".repeat(201)).unwrapErr().reason).toContain("201");
    });
});

describe("what an Agent Question is about", () => {
    const place = (id: string | null) => placeOfQuestion(id, { number: 3, model: MODEL });

    test("is an Element, by its ID in the Blueprint, or the whole Model", () => {
        expect(place("m3/reserve").unwrap()).toBe("reserve");
        expect(place("m3/stock").unwrap()).toBe("stock");
        expect(place("reserve").unwrap()).toBe("reserve");
        expect(place(null).unwrap()).toBeNull();
    });

    test.each([
        ["an aggregate", "m3/stock/aggregate", "Component", "Stock Item", "m3/stock"],
        ["an operation of an aggregate", "m3/stock/aggregate/reserve", "Component", "Stock Item", "m3/stock"],
        ["an operation of an Application Service", "m3/reserve/operation", "Command", "Reserve Stock", "m3/reserve"],
        ["an Application Service", "m3/stock/service", "Component", "Stock Item", "m3/stock"],
        ["a repository", "m3/stock/repository", "Component", "Stock Item", "m3/stock"],
        ["a Lookup", "m3/levels/lookup", "Read Model", "Stock Levels", "m3/levels"],
        ["a Projection", "m3/levels/on-low", "Read Model", "Stock Levels", "m3/levels"],
        ["an Entity", "m3/batch", "Component", "Stock Item", "m3/stock"],
        ["an operation of an Entity", "m3/split", "Component", "Stock Item", "m3/stock"],
    ])("can't be %s: the error names the Element it belongs to", (_, id, kind, name, element) => {
        const { reason } = place(id).unwrapErr();
        expect(reason).toContain(`${kind} "${name}" (ID "${element}")`);
        expect(reason).toContain("name the detail in the text");
    });

    test("can't be another Hot Spot: the error says not to ask again", () => {
        const { reason } = place("m3/why").unwrapErr();
        expect(reason).toContain("Who refills?");
        expect(reason).toContain("Don't ask again what is already asked");
    });

    test("can't be an Element that is gone, or that is in another Model", () => {
        expect(place("m3/unregister").unwrapErr().reason).toContain('no Element with the ID "m3/unregister"');
        expect(place("m3/unregister").unwrapErr().reason).toContain("Read the Blueprint again");
        expect(place("m9/reserve").unwrapErr().reason).toContain("another Model");
    });
});

describe("at most 5 open questions of an agent", () => {
    const model = (number: number, hotSpots: string[], takenOff = false): RoomModel => ({
        number,
        boundedContext: DEFAULT_CONTEXT,
        model: {
            ...emptyModel(),
            elements: hotSpots.map((id): Model["elements"][number] => ({
                id,
                kind: "hot_spot",
                label: id,
                role: null,
            })),
        },
        takenOff,
    });
    const asked = (
        model: number,
        number: number,
        more: Partial<AgentQuestion> = {},
    ): { model: number } & AgentQuestion => ({
        model,
        number,
        agent: { id: "a1", name: "Anna's Claude" },
        text: "Who?",
        hotSpot: `q${number}`,
        statementsBefore: 0,
        removed: false,
        ...more,
    });

    test("counts those whose Hot Spot is in a Model that isn't taken off", () => {
        const room = [model(1, ["q1", "q2"]), model(2, ["q1"]), model(3, ["q1"], true)];
        const questions = [
            asked(1, 1),
            // A Modeler removed its Hot Spot, and another Element has the ID now.
            asked(1, 2, { removed: true }),
            asked(1, 3),
            asked(2, 1),
            asked(3, 1),
            asked(4, 1),
        ];
        expect(openQuestions(questions, room)).toBe(2);
    });

    test("the next one is refused from 5 on, and the error says how many are open", () => {
        expect(mayAskAnother(4).isOk()).toBe(true);
        expect(mayAskAnother(5).unwrapErr().reason).toContain("5 Agent Questions are open");
        // Undo or hanging back a Model may have brought some back.
        expect(mayAskAnother(7).unwrapErr().reason).toContain("7 Agent Questions are open");
    });
});

describe("what an Agent Question is about", () => {
    test("is a Model or an Element of one, by its ID in the Blueprint", () => {
        expect(subjectOfQuestion("m3").unwrap()).toEqual({ model: 3, element: null });
        expect(subjectOfQuestion("m3/stock/aggregate").unwrap()).toEqual({ model: 3, element: "m3/stock/aggregate" });
    });

    test.each(["", "stock", "3", "m0", "m3x", "m03", "m12345678901", " m3", "m3/"])(
        "is not %p, and the error shows what an ID looks like",
        (about) => {
            const { reason } = subjectOfQuestion(about).unwrapErr();
            expect(reason).toContain(`"${about}"`);
            for (const example of ['"m3/unregister-agent"', '"m3"']) expect(reason).toContain(example);
        },
    );
});
