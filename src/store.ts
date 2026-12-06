// Keeps the State in a JSON file on the data volume (SPEC §5.6).

import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { emptyState, requeueInterrupted, type State } from "./state";

const DATA_DIR = process.env.DATA_DIR || "./data";
const FILE = join(DATA_DIR, "state.json");

export async function loadState(): Promise<State> {
    const file = Bun.file(FILE);
    if (!(await file.exists())) return emptyState();
    return requeueInterrupted((await file.json()) as State);
}

let writing: Promise<void> = Promise.resolve();

/** Saves atomically; saves are serialized so the file always holds the latest State. */
export function saveState(state: State): Promise<void> {
    writing = writing
        .catch(() => {})
        .then(async () => {
            await mkdir(DATA_DIR, { recursive: true });
            const tmp = `${FILE}.tmp`;
            await Bun.write(tmp, JSON.stringify(state));
            await rename(tmp, FILE);
        });
    return writing;
}
