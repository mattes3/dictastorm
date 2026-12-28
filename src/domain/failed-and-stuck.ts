// The failed and stuck Statements as the Admin sees them, across all Rooms (#117): Room, Model, why and
// since when, and never the text of a Statement. Pure.

import type { FailureKind } from "./failure";
import type { RoomOverview } from "./room-overview";
import type { StatementStatus } from "./state";

/** A Statement that is not done, without its text. */
export interface UnfinishedStatement {
    /** The Room's number for the admin pages, not its ID. */
    room: number;
    /** The Model's number in the Room, and its Title. */
    model: number;
    title: string | null;
    status: Exclude<StatementStatus, "done">;
    failure: FailureKind | null;
    since: Date | null;
}

/** A Statement that failed, with the kind of its Failure, or one that is stuck. */
export interface FailedOrStuck {
    room: Pick<RoomOverview, "number" | "name">;
    title: string | null;
    why: FailureKind | "stuck";
    /** Since when it failed, or waits or is being processed. Null if that was before Dictastorm recorded it. */
    since: Date | null;
}

/** How long a Statement may wait or be processed before it is stuck. */
const STUCK_AFTER_MS = 10 * 60 * 1000;

/** One queued before Dictastorm recorded the time counts as waiting longer than any other. */
const isOverdue = (since: Date | null, now: Date): boolean =>
    since === null || now.getTime() - since.getTime() > STUCK_AFTER_MS;

/**
 * The failed and stuck Statements of these Rooms, longest since first. One that waits in a Model where a
 * Statement failed is not stuck: it waits for a Modeler to retry or remove that one.
 */
export function failedAndStuck(
    rooms: readonly RoomOverview[],
    unfinished: readonly UnfinishedStatement[],
    now: Date,
): FailedOrStuck[] {
    // The one place that says which Rooms count: Statements of a Room left out here are not listed. In a
    // closed Room nothing is processed, and nobody can retry or remove anything.
    const listed = new Map(rooms.filter((r) => !r.closedAt).map((r) => [r.number, r]));
    const modelOf = (s: UnfinishedStatement) => `${s.room}/${s.model}`;
    const stopped = new Set(unfinished.filter((s) => s.status === "failed").map(modelOf));
    return unfinished
        .flatMap((s): FailedOrStuck[] => {
            const room = listed.get(s.room);
            if (!room) return [];
            const entry = { room: { number: room.number, name: room.name }, title: s.title, since: s.since };
            if (s.status === "failed") return [{ ...entry, why: s.failure ?? "statement" }];
            return !stopped.has(modelOf(s)) && isOverdue(s.since, now) ? [{ ...entry, why: "stuck" }] : [];
        })
        .toSorted((a, b) => (a.since?.getTime() ?? 0) - (b.since?.getTime() ?? 0));
}
