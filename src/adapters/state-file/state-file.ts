// Moves `DATA_DIR/state.json`, kept from before Rooms, into First Room Ever: a start-up step
// (#46). The file is renamed, never deleted, so the host still has it. A `state.json` that shows
// up once First Room Ever exists, or did until it was erased, is left where it is.

import { rename } from "node:fs/promises";
import { join } from "node:path";
import { None, type Option, Some } from "ts-results-es";
import type { RoomService } from "../../application/room-service";
import type { StateFile } from "../../domain/state-file";

/**
 * Moves `state.json` in `dataDir`, if there is one, and renames it `state.json.moved-to-<room>`.
 * Gives the Room when this process moved it, also if the file can't be renamed. Gives None when there was no file, or when First Room
 * Ever existed already: then the file was not imported, stays as it is, and the log says so.
 */
export async function moveStateFile(
    dataDir: string,
    rooms: Pick<RoomService, "importFirstRoom">,
): Promise<Option<string>> {
    const path = join(dataDir, "state.json");
    const file = Bun.file(path);
    if (!(await file.exists())) return None;
    // Moved once only, however many processes get here (RoomService.importFirstRoom).
    const first = (await rooms.importFirstRoom((await file.json()) as StateFile)).unwrap();
    if (!first.moved) {
        // Another process starting at the same moment moved it and renamed the file: nothing to say.
        if (!(await file.exists())) return None;
        const why = first.room ? "already exists" : "existed already and was erased";
        console.warn(`${path} was not imported, because First Room Ever ${why}. It stays where it is.`);
        return None;
    }
    const { room } = first;
    try {
        await rename(path, `${path}.moved-to-${room}`);
    } catch (thrown) {
        const { code } = thrown as NodeJS.ErrnoException;
        if (code === "ENOENT") return None;
        // The error itself names the Room's ID. The next start finds the file again, and leaves it where it is.
        console.warn(`${path} was moved into First Room Ever, but can't be renamed: ${code}`);
    }
    return Some(room);
}
