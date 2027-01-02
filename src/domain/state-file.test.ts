import { describe, expect, test } from "bun:test";
import { emptyModel } from "./model";
import { type StateFile, stateFromFile } from "./state-file";

const PIZZA_SHOP = { ...emptyModel(), title: "Pizza Shop" };

/** A Statement as `state.json` kept it: without a Modeler. */
const inFile = (id: string, status: "pending" | "processing" | "done" | "failed") => ({
    id,
    text: `Statement ${id}`,
    status,
    summary: status === "done" ? `Did ${id}` : null,
    error: status === "failed" ? "Claude said no" : null,
    modelBefore: status === "done" ? emptyModel() : null,
});

describe("the State from state.json", () => {
    test("keeps the Model, the Statements in order and their Undo snapshots, each from the Modeler Unknown", () => {
        const file: StateFile = { model: PIZZA_SHOP, statements: [inFile("a", "done"), inFile("b", "failed")] };

        expect(stateFromFile(file)).toEqual({
            model: PIZZA_SHOP,
            statements: [
                { ...inFile("a", "done"), modeler: "Unknown", inside: null, failure: null, since: null },
                { ...inFile("b", "failed"), modeler: "Unknown", inside: null, failure: "statement", since: null },
            ],
            agentQuestions: [],
        });
    });

    test("keeps the Modeler of a Statement that has one", () => {
        const file: StateFile = { model: PIZZA_SHOP, statements: [{ ...inFile("a", "done"), modeler: "Ann" }] };

        expect(stateFromFile(file).statements[0]?.modeler).toBe("Ann");
    });

    test("drops what New kept for Undo", () => {
        const file: StateFile = {
            model: PIZZA_SHOP,
            statements: [],
            beforeNew: { model: emptyModel(), statements: [inFile("old", "done")] },
        };

        expect(stateFromFile(file)).toEqual({ model: PIZZA_SHOP, statements: [], agentQuestions: [] });
    });

    test("queues a Statement that was being processed again", () => {
        const file: StateFile = { model: PIZZA_SHOP, statements: [inFile("a", "done"), inFile("b", "processing")] };

        expect(stateFromFile(file).statements.map((s) => s.status)).toEqual(["done", "pending"]);
    });
});
