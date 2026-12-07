import { describe, expect, test } from "bun:test";
import { AsyncResult, Ok } from "ts-results-es";
import type { ModelRef } from "../../domain/repositories";
import { inProcessEventBus } from "./event-bus";

const REF: ModelRef = { room: "r", model: 1 };

/** A handler whose runs finish only when told to. */
function slowHandler() {
    const runs: { ref: ModelRef; finish: () => void }[] = [];
    const handle = (ref: ModelRef) =>
        new AsyncResult<void, never>(new Promise<Ok<void>>((done) => runs.push({ ref, finish: () => done(Ok.EMPTY) })));
    return { runs, handle };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the in-process EventBus", () => {
    test("processes the Model only once the transaction has committed", async () => {
        const { runs, handle } = slowHandler();
        const bus = inProcessEventBus(handle);
        const { eventBus, afterCommit } = bus.forTransaction();
        await eventBus.fireStatementDictated(REF);
        await settle();
        expect(runs).toHaveLength(0);
        afterCommit();
        await settle();
        expect(runs.map((r) => r.ref)).toEqual([REF]);
    });

    test("runs one processing per Model at a time, and one more after it for whatever came meanwhile", async () => {
        const { runs, handle } = slowHandler();
        const bus = inProcessEventBus(handle);
        for (let i = 0; i < 3; i++) {
            const { eventBus, afterCommit } = bus.forTransaction();
            await eventBus.fireStatementDictated(REF);
            afterCommit();
        }
        await settle();
        expect(runs).toHaveLength(1);
        runs[0]!.finish();
        await settle();
        expect(runs).toHaveLength(2);
        runs[1]!.finish();
        await settle();
        expect(runs).toHaveLength(2);
    });

    test("does not process the Model for modelChanged", async () => {
        const { runs, handle } = slowHandler();
        const bus = inProcessEventBus(handle);
        const { eventBus, afterCommit } = bus.forTransaction();
        await eventBus.fireModelChanged(REF);
        afterCommit();
        await settle();
        expect(runs).toHaveLength(0);
    });
});
