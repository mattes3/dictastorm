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

/** A new Room: Wall 1 named "default", with Model 1 hanging on it. */
export function newRoom(
    id: string,
    name: string,
): { room: Room; walls: Wall[]; firstModel: { number: number; wall: number } } {
    return {
        room: { id, name, nextWall: 2, nextModel: 2 },
        walls: [{ number: 1, name: DEFAULT_WALL, position: 1 }],
        firstModel: { number: 1, wall: 1 },
    };
}
