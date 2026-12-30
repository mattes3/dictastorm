// Rooms and their Walls (#18). All functions here are pure: the Room ID comes in as an argument.

import { Err, Ok, type Result } from "ts-results-es";
import { type BoundedContext, DEFAULT_CONTEXT } from "./bounded-contexts";
import { isTyped } from "./words";

export interface Room {
    /** 22 base64url characters, from 128 random bits: whoever has the link may enter. */
    id: string;
    name: string;
    /** The number the next new Wall gets. */
    nextWall: number;
    /** The number the next new Model gets. */
    nextModel: number;
    /** The number the next new Bounded Context gets. */
    nextBoundedContext: number;
    /** The number the next new Module gets, in whichever Bounded Context. */
    nextModule: number;
    apiKey: RoomApiKey;
    /** Since when the Room is closed, or null while Modelers may enter it. */
    closedAt: Date | null;
}

/** What a Room shows of its API Key: never the key itself (ADR 0004). */
export interface RoomApiKey {
    /** The key as the Claude Console shows it, or null when the Room has none. */
    hint: string | null;
    /** When the key was deleted after 30 days without use, until a Modeler pastes a new one. */
    deletedAt: Date | null;
    /** Whether Claude refused the key when a Statement used it, until a Modeler sets or removes one. */
    refused: boolean;
}

/** A Room that never had an API Key, or whose key a Modeler removed. */
export const NO_API_KEY: RoomApiKey = { hint: null, deletedAt: null, refused: false };

export interface Wall {
    number: number;
    name: string;
    /** Where the Wall stands among the Room's Walls, from 1. */
    position: number;
    /** How the Models on the Wall are ordered, the same for everyone in the Room. */
    order: WallOrder;
}

/** How the Models on a Wall are ordered: by Title, or by when they were made. */
export type WallOrder = "alphabetic" | "oldestFirst" | "newestFirst";

/** Every Wall order, the default first. */
export const WALL_ORDERS: readonly WallOrder[] = ["alphabetic", "oldestFirst", "newestFirst"];

export type RoomNameError = { kind: "invalidRoomName"; reason: "empty" | "tooLong" };

export type WallNameError = { kind: "invalidWallName"; reason: "empty" | "tooLong" } | WallNameTaken;

/** The Room has a Wall of that name already, ignoring case. */
export type WallNameTaken = { kind: "invalidWallName"; reason: "taken" };

export const WALL_NAME_TAKEN: WallNameTaken = { kind: "invalidWallName", reason: "taken" };

export type InvalidWallOrder = { kind: "invalidWallOrder" };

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

/** The name of the Room that `state.json`, kept from before Rooms, is moved into. */
export const FIRST_ROOM_EVER = "First Room Ever";

/**
 * A new Room, without an API Key: its first Wall, named "default", empty, and its first Bounded Context, the
 * "Default context". New hangs the first Model on that Wall.
 */
export function newRoom(id: string, name: string): { room: Room; walls: [Wall]; boundedContexts: [BoundedContext] } {
    return {
        room: {
            id,
            name,
            nextWall: FIRST_WALL + 1,
            nextModel: 1,
            nextBoundedContext: DEFAULT_CONTEXT.number + 1,
            nextModule: 1,
            apiKey: NO_API_KEY,
            closedAt: null,
        },
        walls: [{ number: FIRST_WALL, name: DEFAULT_WALL, position: 1, order: "alphabetic" }],
        boundedContexts: [DEFAULT_CONTEXT],
    };
}

export const WALL_NAME_MAX = 80;

/** The Wall name as kept: trimmed, 1 to 80 characters, and unique in the Room, ignoring case. */
export function wallName(raw: string, walls: Wall[]): Result<string, WallNameError> {
    const name = raw.trim();
    if (!name) return Err({ kind: "invalidWallName", reason: "empty" });
    if (name.length > WALL_NAME_MAX) return Err({ kind: "invalidWallName", reason: "tooLong" });
    const lower = name.toLowerCase();
    if (walls.some((w) => w.name.toLowerCase() === lower)) return Err(WALL_NAME_TAKEN);
    return Ok(name);
}

/**
 * The new name of a Wall, under the rules of `wallName`. Only the other Walls' names are taken:
 * a Wall may keep its own name, or change only its case.
 */
export function wallRename(wall: Wall, raw: string, walls: Wall[]): Result<string, WallNameError> {
    return wallName(
        raw,
        walls.filter((w) => w.number !== wall.number),
    );
}

/** A new Wall: last among the Room's Walls, with its Models in alphabetic order. */
export function newWall(number: number, name: string, walls: Wall[]): Wall {
    const position = Math.max(0, ...walls.map((w) => w.position)) + 1;
    return { number, name, position, order: "alphabetic" };
}

/** A Wall order as a form sends it; anything else is refused. */
export function wallOrder(raw: string): Result<WallOrder, InvalidWallOrder> {
    const order = WALL_ORDERS.find((o) => o === raw);
    return order ? Ok(order) : Err({ kind: "invalidWallOrder" });
}

/** Compares Titles by the locale's rules, ignoring case. */
const titles = new Intl.Collator(undefined, { sensitivity: "accent" });

/** Compares two Models by Title. Those without one come last, and equal Titles stand oldest first. */
export function byTitle(a: { number: number; title: string | null }, b: typeof a): number {
    const oldestFirst = a.number - b.number;
    if (a.title === null && b.title === null) return oldestFirst;
    if (a.title === null) return 1;
    if (b.title === null) return -1;
    return titles.compare(a.title, b.title) || oldestFirst;
}

/**
 * The Models on a Wall in the Wall's order. A Model's number tells how old it is. Alphabetic
 * orders them by Title. Models without a Title come last, and equal Titles stand oldest first.
 */
export function inWallOrder<M extends { number: number; model: { title: string | null } }>(
    models: readonly M[],
    order: WallOrder,
): M[] {
    const oldestFirst = (a: M, b: M) => a.number - b.number;
    switch (order) {
        case "oldestFirst":
            return models.toSorted(oldestFirst);
        case "newestFirst":
            return models.toSorted((a, b) => b.number - a.number);
        case "alphabetic":
            return models.toSorted((a, b) =>
                byTitle({ number: a.number, title: a.model.title }, { number: b.number, title: b.model.title }),
            );
        default:
            return order satisfies never;
    }
}

/**
 * Where a Model hangs: its Wall, its position there, and since when it is taken off, if it is.
 * A Model taken off keeps its Wall and its position, so that it can be hung back there. Modelers
 * never erase it (#18), but the Admin can (#116).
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

export type ApiKeyError = { kind: "invalidApiKey"; reason: "empty" };

/** The API Key as pasted, without the white space that copying from a page may bring along. */
export function pastedApiKey(raw: string): Result<string, ApiKeyError> {
    const key = raw.replace(/\s+/g, "");
    return key ? Ok(key) : Err({ kind: "invalidApiKey", reason: "empty" });
}

/** How much of the key's start the hint shows: `sk-ant-api03-` and three more characters. */
const HINT_START = 16;
const HINT_END = 4;

/**
 * The API Key as the Claude Console shows it, e.g. `sk-ant-api03-R2D…igAA`, so that whoever pasted
 * it can recognize it there. A key too short for that shows only its first four characters: the
 * hint never shows the whole key.
 */
export function apiKeyHint(key: string): string {
    if (key.length < HINT_START + HINT_END + 8) return `${key.slice(0, 4)}…`;
    return `${key.slice(0, HINT_START)}…${key.slice(-HINT_END)}`;
}

/** An API Key unused for this many days is deleted (#24). Fixed, with no setting. */
export const API_KEY_UNUSED_DAYS = 30;

/** The time before which an API Key's last use makes it unused for 30 days, at `now`. */
export function apiKeyUnusedSince(now: Date): Date {
    return new Date(now.getTime() - API_KEY_UNUSED_DAYS * 24 * 60 * 60 * 1000);
}

/** The Admin closed the Room at `closedAt`: nobody may enter it. */
export type RoomClosed = { kind: "roomClosed"; closedAt: Date };

/** The Room, if Modelers may enter it. */
export const opened = (room: Room): Result<Room, RoomClosed> =>
    room.closedAt ? Err({ kind: "roomClosed", closedAt: room.closedAt }) : Ok(room);

/** A closed Room is erased after this many days, unless the Admin reopens it (#113). Fixed, with no setting. */
export const ERASED_AFTER_DAYS = 30;

const ERASED_AFTER_MS = ERASED_AFTER_DAYS * 24 * 60 * 60 * 1000;

/** From when a Room closed at `closedAt` is due for erasing, and can't be reopened any more. */
export const dueAt = (closedAt: Date): Date => new Date(closedAt.getTime() + ERASED_AFTER_MS);

/** The hour, in UTC, at which the daily jobs run. One of them erases the Rooms that are due. */
export const DAILY_JOBS_HOUR = 3;

/**
 * When a Room closed at `closedAt` will be erased: when the daily job runs next, once the Room is due. The
 * job may have missed a Room that is due at `now` already, e.g. while Dictastorm was down.
 */
export function erasedAt(closedAt: Date, now: Date): Date {
    const from = new Date(Math.max(dueAt(closedAt).getTime(), now.getTime()));
    const run = new Date(from);
    run.setUTCHours(DAILY_JOBS_HOUR, 0, 0, 0);
    if (run < from) run.setUTCDate(run.getUTCDate() + 1);
    return run;
}

/** The Rooms closed at this time or earlier are due for erasing at `now`. */
export const dueIfClosedBy = (now: Date): Date => new Date(now.getTime() - ERASED_AFTER_MS);

/** Whether a Room closed at `closedAt` is due for erasing at `now`. */
export const isDue = (closedAt: Date, now: Date): boolean => closedAt <= dueIfClosedBy(now);

/** The Room was closed for 30 days: it is due for erasing. */
export type TooLateToReopen = { kind: "tooLateToReopen" };

/** Whether the Admin may reopen the Room at `now`. One that is open stays so. */
export const mayReopen = (room: Room, now: Date): Result<Room, TooLateToReopen> =>
    room.closedAt && isDue(room.closedAt, now) ? Err({ kind: "tooLateToReopen" }) : Ok(room);

export type NotErasable = { kind: "roomNotClosed" } | { kind: "wrongName" };

/** Whether the Admin may erase the Room now: it is closed, and they typed its name. */
export function mayErase(room: Room, typedName: string): Result<Room, NotErasable> {
    if (!room.closedAt) return Err({ kind: "roomNotClosed" });
    return isTyped(typedName, room.name) ? Ok(room) : Err({ kind: "wrongName" });
}
