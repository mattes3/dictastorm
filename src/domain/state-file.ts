// The State as `DATA_DIR/state.json` kept it, before Rooms, and the State it becomes as Model 1 of
// the Room "First Room Ever" (#46). Pure.

import type { Model } from "./model";
import { requeueInterrupted, type State, type Statement } from "./state";

/** The Modeler of a Statement dictated before Modelers had names (#19). */
export const UNKNOWN_MODELER = "Unknown";

/**
 * A Statement as `state.json` kept it: a file written before Modeler names has none, and none has
 * the kind of its failure, the place it was dictated in, or since when it has its status.
 */
export type StatementInFile = Omit<Statement, "modeler" | "inside" | "failure" | "since"> & { modeler?: string };

/** What `state.json` holds. `beforeNew` is what New kept for Undo, before New hung a new Model. */
export interface StateFile {
    model: Model;
    statements: StatementInFile[];
    beforeNew?: unknown;
}

/**
 * The State to keep as Model 1. What New kept for Undo is dropped: New no longer clears a Model.
 * A Statement without a Modeler gets the Modeler "Unknown", and one that was being processed is
 * queued again. A failed Statement failed for its own reason: before Rooms, the host's API Key
 * paid for every Statement.
 */
export function stateFromFile(file: StateFile): State {
    return requeueInterrupted({
        model: file.model,
        statements: file.statements.map((s) => ({
            ...s,
            modeler: s.modeler ?? UNKNOWN_MODELER,
            inside: null,
            failure: s.status === "failed" ? "statement" : null,
            since: null,
        })),
        agentQuestions: [],
    });
}
