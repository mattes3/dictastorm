// Who may enter a Room (#151, ADR 0031): everybody who has a link into it, or only invited Modelers while it is
// restricted. Whoever has its read-only link may read it in both cases (#159, ADR 0032). Pure.

import { Err, Ok, type Option, type Result } from "ts-results-es";
import { isRoomId, type Room } from "./room";

/** The Room is restricted, and whoever asks is not invited, or not logged in. */
export type RoomRestricted = { kind: "roomRestricted" };

export const ROOM_RESTRICTED: RoomRestricted = { kind: "roomRestricted" };

/** No Room has this invite link, or not any more. */
export type NoInviteLink = { kind: "noInviteLink" };

export const NO_INVITE_LINK: NoInviteLink = { kind: "noInviteLink" };

/** No Room has this read-only link, or not any more. */
export type NoReadOnlyLink = { kind: "noReadOnlyLink" };

export const NO_READ_ONLY_LINK: NoReadOnlyLink = { kind: "noReadOnlyLink" };

/** The Login is gone, so nobody can be invited with it. */
export type NotLoggedIn = { kind: "notLoggedIn" };

export const NOT_LOGGED_IN: NotLoggedIn = { kind: "notLoggedIn" };

export type NotRemoved = { kind: "notRemoved"; reason: "roomIsOpen" | "yourself" };

/** A Modeler who is invited to a Room. */
export interface Invitation {
    /** What the Room dialog knows the invitation by. A Modeler who is invited again gets a new one. */
    number: number;
    /** The ID of their Login. */
    login: string;
    /** The name kept with their Login, or none until they give one. */
    name: Option<string>;
    /** When they were invited. */
    at: Date;
}

/** The Room, if a Modeler may enter it who is invited to it or not. A visit never counts. */
export const admitted = <R extends Pick<Room, "restricted">>(room: R, isInvited: boolean): Result<R, RoomRestricted> =>
    room.restricted && !isInvited ? Err(ROOM_RESTRICTED) : Ok(room);

/**
 * Whether the Modeler with the Login `by`, who may enter the Room, may remove this invited Modeler. Nobody removes
 * themselves, so a restricted Room keeps somebody who can get in.
 */
export function mayRemoveInvited(room: Room, by: string, invitation: Invitation): Result<Invitation, NotRemoved> {
    if (!room.restricted) return Err({ kind: "notRemoved", reason: "roomIsOpen" });
    if (invitation.login === by) return Err({ kind: "notRemoved", reason: "yourself" });
    return Ok(invitation);
}

/**
 * Whether a string can be the secret of an invite link or a read-only link, which has the form of a Room's ID; anything
 * else is not looked up.
 */
export const isLinkSecret = isRoomId;
