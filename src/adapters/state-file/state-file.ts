// Moves `DATA_DIR/state.json`, kept from before Rooms, into First Room Ever: a start-up step
// (#46). The file is renamed, never deleted, so the host still has it.

import { rename } from "node:fs/promises";
import { join } from "node:path";
import { None, type Option, Some } from "ts-results-es";
import type { RoomService } from "../../application/room-service";
import type { StateFile } from "../../domain/state-file";

/**
 * Moves `state.json` in `dataDir`, if there is one, and renames it `state.json.moved-to-<room>`.
 * Gives the Room when this process renamed it; None when there was no file, or another process
 * starting at the same moment renamed it first.
 */
export async function moveStateFile(
    dataDir: string,
    rooms: Pick<RoomService, "importFirstRoom">,
): Promise<Option<string>> {
    const path = join(dataDir, "state.json");
    const file = Bun.file(path);
    if (!(await file.exists())) return None;
    // Moved once only, however many processes get here (RoomService.importFirstRoom).
    const { room } = (await rooms.importFirstRoom((await file.json()) as StateFile)).unwrap();
    try {
        await rename(path, `${path}.moved-to-${room}`);
        return Some(room);
    } catch (thrown) {
        if ((thrown as NodeJS.ErrnoException).code === "ENOENT") return None;
        throw thrown;
    }
}
