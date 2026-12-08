// Rooms and their Walls (#18). All functions here are pure: the Room ID comes in as an argument.

import { Err, Ok, type Result } from "ts-results-es";

export interface Room {
    /** 22 base64url characters, from 128 random bits: whoever has the link may enter. */
    id: string;
    name: string;
    /** The number the next new Wall gets. */
    nextWall: number;
    /** The number the next new Model gets. */
    nextModel: number;
}

export interface Wall {
    number: number;
    name: string;
    /** Where the Wall stands among the Room's Walls, from 1. */
    position: number;
}

export type RoomNameError = { kind: "invalidRoomName"; reason: "empty" | "tooLong" };

export const ROOM_NAME_MAX = 80;

/** The Room name as kept: trimmed, 1 to 80 characters. */
export function roomName(raw: string): Result<string, RoomNameError> {
    const name = raw.trim();
    if (!name) return Err({ kind: "invalidRoomName", reason: "empty" });
    if (name.length > ROOM_NAME_MAX) return Err({ kind: "invalidRoomName", reason: "tooLong" });
    return Ok(name);
}

/** Whether a string can be a Room ID; anything else is not looked up. */
export function isRoomId(id: string): boolean {
    return /^[A-Za-z0-9_-]{22}$/.test(id);
}

const DEFAULT_WALL = "default";

/** The number of a Room's first Wall, "default". Every Room has it. */
export const FIRST_WALL = 1;

/** A new Room: its first Wall, named "default", empty. New hangs the first Model on it. */
export function newRoom(id: string, name: string): { room: Room; walls: [Wall] } {
    return {
        room: { id, name, nextWall: FIRST_WALL + 1, nextModel: 1 },
        walls: [{ number: FIRST_WALL, name: DEFAULT_WALL, position: 1 }],
    };
}

/**
 * Where a Model hangs: its Wall, its position there, and since when it is taken off, if it is.
 * A Model taken off keeps its Wall and its position, so that it can be hung back there. Nothing
 * is ever deleted (#18).
 */
export interface Hanging {
    wall: number;
    position: number;
    takenOffAt: Date | null;
}

/** Takes a Model off its Wall at `at`. A Model taken off already keeps the time it was taken off first. */
export function takeOff(hanging: Hanging, at: Date): Hanging {
    return hanging.takenOffAt ? hanging : { ...hanging, takenOffAt: at };
}

/** Hangs a Model back on its Wall, at its former position. */
export function hangBack(hanging: Hanging): Hanging {
    return { ...hanging, takenOffAt: null };
}
