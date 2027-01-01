// The Rooms that a logged-in Modeler visited (#150), and how each of them leads back into its Room: by the Room's own
// link, or by the read-only link that they used (#160, ADR 0034). Pure.

import type { Option } from "ts-results-es";

/** Where a Modeler was: what is known of their visits to one Room. */
export interface Visit {
    room: string;
    /** Whether they ever entered the Room, and didn't only read it. */
    hasEntered: boolean;
    /** The secret of the read-only link that they used last, if it is still that of the Room. */
    readOnlySecret: Option<string>;
}

/**
 * How a Room on the list leads back into it. Only `room` has the Room's ID, which gives write access to an open Room.
 * So whoever only read the Room never gets it from here.
 */
export type WayBack =
    | { kind: "room"; room: string }
    | { kind: "readOnlyLink"; secret: string }
    /** There is none: the Room is restricted, and the Modeler, who entered it before, is not invited. */
    | { kind: "needsInvite" }
    /** There is none: the read-only link that they used was replaced or removed. */
    | { kind: "readOnlyLinkGone" };

/** The way back for a Modeler who may enter the Room now or not. A visit alone never lets them in. */
export function wayBack({ room, hasEntered, readOnlySecret }: Visit, mayEnter: boolean): WayBack {
    if (hasEntered && mayEnter) return { kind: "room", room };
    if (readOnlySecret.isSome()) return { kind: "readOnlyLink", secret: readOnlySecret.value };
    return { kind: hasEntered ? "needsInvite" : "readOnlyLinkGone" };
}

/** A Room on the list of a Modeler who visited it. That it is there says nothing about whether they may enter it. */
export interface VisitedRoom {
    /** What the list knows this entry by, a UUID. It leads nowhere, unlike the Room's ID. */
    entry: string;
    /** The Room's name at their last visit. It may have another one by now. */
    name: string;
    /** Whether the Admin closed the Room. */
    closed: boolean;
    wayBack: WayBack;
}

/** Whether a string can be the `entry` of a visited Room; anything else is not looked up. */
export const isVisitEntry = (entry: string): boolean => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(entry);
