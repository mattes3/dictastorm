import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyChanges } from "./model";
import { canUndo, emptyState, startNew, submit, undo } from "./state";

const dir = await mkdtemp(join(tmpdir(), "dictastorm-store-"));
process.env.DATA_DIR = dir;
// Imported after DATA_DIR is set, because the store reads it once.
const { loadState, saveState } = await import("./store");

afterAll(() => rm(dir, { recursive: true, force: true }));

describe("the state file", () => {
    test("from before New was undoable still loads", async () => {
        const old = { model: { title: "T", elements: [], links: [] }, statements: [] };
        await Bun.write(join(dir, "state.json"), JSON.stringify(old));
        const s = await loadState();
        expect(s.model.title).toBe("T");
        expect(canUndo(s)).toBe(false);
    });

    test("keeps the State from before New across a restart", async () => {
        const state = {
            ...emptyState(),
            model: applyChanges(emptyState().model, [{ op: "set_title", title: "Ticket Booking" }]),
        };
        await saveState(startNew(submit(state, "the customer books a ticket")));
        const restored = undo(await loadState());
        expect(restored.model.title).toBe("Ticket Booking");
        expect(restored.statements.map((s) => [s.text, s.status])).toEqual([
            ["the customer books a ticket", "pending"],
        ]);
    });
});
