// The Rooms as the Admin sees them (#113): names, numbers and dates, and never a Room's ID, because
// that is its link. Pure.

import { byTitle } from "./room";

export interface RoomOverview {
    /** The number that the admin pages know the Room by. It says nothing about the Room's ID. */
    number: number;
    name: string;
    createdAt: Date;
    /**
     * When a Statement last got the status it has. Null when no such time was recorded: the Room has no
     * Statement, or only some from before Dictastorm recorded it.
     */
    lastActivity: Date | null;
    /** On a Wall or taken off. */
    modelCount: number;
    /** Those of all Models, whatever their status. */
    statementCount: number;
    /** Whether the Room has an API Key; never the key or its hint. */
    hasApiKey: boolean;
}

/** A Model as the Admin sees it: its number in the Room, its Title, and whether it is taken off. */
export interface ModelOverview {
    number: number;
    title: string | null;
    takenOff: boolean;
}

/** Which Rooms come first: those longest without activity, or those with the newest. */
export type ActivityOrder = "longestWithout" | "newest";

/** The time a Room is ordered by. One without any Statement counts from its creation, so a new Room does not look abandoned. */
const activeAt = (room: RoomOverview): number =>
    (room.lastActivity ?? (room.statementCount === 0 ? room.createdAt : null))?.getTime() ?? Number.NEGATIVE_INFINITY;

/** The Rooms by their activity. One whose activity was never recorded is longer without it than any other. */
export function inActivityOrder(rooms: readonly RoomOverview[], order: ActivityOrder): RoomOverview[] {
    const longestFirst = rooms.toSorted((a, b) => {
        const [x, y] = [activeAt(a), activeAt(b)];
        return x === y ? a.createdAt.getTime() - b.createdAt.getTime() || a.number - b.number : x < y ? -1 : 1;
    });
    return order === "newest" ? longestFirst.reverse() : longestFirst;
}

/** The Rooms whose name contains what the Admin searches for, ignoring case. */
export function namedLike(rooms: readonly RoomOverview[], search: string): RoomOverview[] {
    const wanted = search.trim().toLowerCase();
    return rooms.filter((r) => r.name.toLowerCase().includes(wanted));
}

/** The Models by Title, those without one last. */
export const inTitleOrder = (models: readonly ModelOverview[]): ModelOverview[] => models.toSorted(byTitle);
