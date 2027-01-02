// Who may enter a Room (#151, ADR 0031): restricting it, its invite link, and the invited Modelers. RoomService has
// these. `login` is the ID of a Modeler's Login, and `None` is somebody who isn't logged in. The Room comes first, then
// the Login.
//
// Everything that changes who may enter takes the Room's turn and looks again after that. So of two Modelers who
// remove each other, only one succeeds, and an invite link that is opened while it is replaced either works before
// that, or not at all.

import { type AsyncResult, Err, Ok, type Option, Some } from "ts-results-es";
import {
    admitted,
    type Invitation,
    mayRemoveInvited,
    NO_INVITE_LINK,
    NOT_LOGGED_IN,
    type NoInviteLink,
    type NotLoggedIn,
    type NotRemoved,
    type RoomRestricted,
} from "../domain/invitations";
import type { InvitationRepository } from "../domain/repositories";
import type { Room, RoomClosed } from "../domain/room";
import { enterInTurn, type NotOpen, openRoom } from "./open-room";
import type { InTransaction, Transactions } from "./ports";

/** An invited Modeler, as the others in the Room see them: never with their email address. */
export interface InvitedModeler extends Pick<Invitation, "number" | "name" | "at"> {
    isYou: boolean;
}

/** What the Room dialog shows of who may enter the Room. */
export interface RoomAccess {
    isRestricted: boolean;
    inviteSecret: string;
    /** None while the Room has no read-only link. */
    readOnlySecret: Option<string>;
    invited: InvitedModeler[];
    /** The names of the other visitors who are not invited; none for one without a name. */
    wouldLoseAccess: Option<string>[];
}

export interface InvitationsDeps {
    transactions: Transactions;
    /** A fresh secret for an invite link: 22 base64url characters from 128 random bits. */
    newInviteSecret: () => string;
    now: () => Date;
}

/** The Room, if the Modeler may enter it as it is now. */
export function admit(
    invitations: Pick<InvitationRepository, "isInvited">,
    room: Room,
    login: Option<string>,
): AsyncResult<Room, RoomRestricted> {
    if (!room.restricted || login.isNone()) return admitted(room, false).toAsyncResult();
    return invitations.isInvited(room.id, login.value).andThen((isInvited) => admitted(room, isInvited));
}

/**
 * The Room, for a change by a Modeler who may enter it as it is now. No other transaction changes who may until this
 * one ends.
 */
export const admitInTurn = (
    tx: Pick<InTransaction, "rooms" | "invitations">,
    room: string,
    login: Option<string>,
): AsyncResult<Room, NotOpen | RoomRestricted> =>
    enterInTurn(tx.rooms, room).andThen((found) => admit(tx.invitations, found, login));

/**
 * The Room, if its link still has this secret, or else `gone`. Asked once the Room is entered: the link may have been
 * replaced or removed while that waited.
 */
export const ifStillLinked = <E>(
    links: { secretOf(room: string): AsyncResult<Option<string>, never> },
    room: Room,
    secret: string,
    gone: E,
): AsyncResult<Room, E> =>
    links.secretOf(room.id).andThen((current) => (current.unwrapOr(null) === secret ? Ok(room) : Err(gone)));

export function invitations({ transactions, newInviteSecret, now }: InvitationsDeps) {
    const replaceSecret = (tx: InTransaction, room: string) => tx.invitations.setSecret(room, newInviteSecret());

    return {
        /** The Room, if the Modeler may enter it. */
        admit(room: string, login: Option<string>): AsyncResult<Room, NotOpen | RoomRestricted> {
            return transactions.read(({ rooms, invitations }) =>
                openRoom(rooms, room).andThen((found) => admit(invitations, found, login)),
            );
        },

        /**
         * What the Room dialog shows of who may enter. Whether the Modeler may is asked last: whoever was removed
         * meanwhile gets nothing, least of all a new link.
         */
        access(room: string, login: Option<string>): AsyncResult<RoomAccess, NotOpen | RoomRestricted> {
            return transactions.read(({ rooms, invitations, readOnlyLinks }) =>
                invitations.secretOf(room).andThen((secret) =>
                    readOnlyLinks.secretOf(room).andThen((readOnlySecret) =>
                        invitations.invited(room).andThen((invited) =>
                            invitations.visitorsNotInvited(room).andThen((visitors) =>
                                openRoom(rooms, room)
                                    .andThen((found) => admit(invitations, found, login))
                                    .map((found) => ({
                                        isRestricted: found.restricted,
                                        inviteSecret: secret.expect("every Room has an invite link"),
                                        readOnlySecret,
                                        invited: invited.map(({ login: id, number, name, at }) => ({
                                            number,
                                            name,
                                            at,
                                            isYou: login.isSome() && login.value === id,
                                        })),
                                        wouldLoseAccess: visitors
                                            .filter((v) => login.isNone() || login.value !== v.login)
                                            .map((v) => v.name),
                                    })),
                            ),
                        ),
                    ),
                ),
            );
        },

        /**
         * Opens an invite link and gives the ID of its Room. A logged-in Modeler is invited from then on. Without a
         * login, it only leads into an open Room.
         */
        openInviteLink(
            secret: string,
            login: Option<string>,
        ): AsyncResult<string, NoInviteLink | RoomClosed | RoomRestricted> {
            const roomOf = (invitations: Pick<InvitationRepository, "roomOf">) =>
                invitations.roomOf(secret).andThen((found) => found.toResult(NO_INVITE_LINK));
            const entered: AsyncResult<Room, NoInviteLink | NotOpen | RoomRestricted> = login.isNone()
                ? transactions.read(({ rooms, invitations }) =>
                      roomOf(invitations)
                          .andThen((id) => openRoom(rooms, id))
                          .andThen((room) => admitted(room, false)),
                  )
                : transactions.run((tx) =>
                      roomOf(tx.invitations)
                          .andThen((id) => enterInTurn(tx.rooms, id))
                          .andThen((room) => ifStillLinked(tx.invitations, room, secret, NO_INVITE_LINK))
                          .andThen((room) =>
                              tx.invitations
                                  .invite(room.id, login.value, now())
                                  // A Login that was deleted meanwhile is none.
                                  .andThen((isInvited) => admitted(room, isInvited)),
                          ),
                  );
            return entered
                .map((room) => room.id)
                .mapErr((error) => (error.kind === "notFound" ? NO_INVITE_LINK : error));
        },

        /** Replaces the invite link: the old one stops working. Whoever is invited stays so. */
        newInviteLink(room: string, login: Option<string>): AsyncResult<void, NotOpen | RoomRestricted> {
            return transactions.run((tx) => admitInTurn(tx, room, login).map(() => replaceSecret(tx, room)));
        },

        /**
         * Restricts the Room to invited Modelers, whoever does it being one of them, and replaces the invite link,
         * which anybody in the open Room could copy. In a Room that is restricted already, the link stays: others may
         * just have got it. The read-only link goes in the same way, for the same reason.
         * So do the agents of Modelers who aren't invited.
         */
        restrict(
            room: string,
            login: string,
        ): AsyncResult<{ isInviteLinkNew: boolean }, NotOpen | RoomRestricted | NotLoggedIn> {
            return transactions.run((tx) =>
                admitInTurn(tx, room, Some(login))
                    .andThen((found) =>
                        tx.invitations
                            .invite(room, login, now())
                            .andThen((isInvited) => (isInvited ? Ok(found.restricted) : Err(NOT_LOGGED_IN))),
                    )
                    .map(async (wasRestricted) => {
                        if (wasRestricted) return { isInviteLinkNew: false };
                        await tx.rooms.setRestricted(room, true);
                        await replaceSecret(tx, room);
                        await tx.readOnlyLinks.remove(room);
                        await tx.agents.removeOfNotInvited(room);
                        return { isInviteLinkNew: true };
                    }),
            );
        },

        /** Lets everybody who has a link enter again. The invitations stay, for when the Room is restricted again. */
        liftRestriction(room: string, login: string): AsyncResult<void, NotOpen | RoomRestricted> {
            return transactions.run((tx) =>
                admitInTurn(tx, room, Some(login)).map(() => tx.rooms.setRestricted(room, false)),
            );
        },

        /**
         * Removes the invited Modeler with this number from the restricted Room, and replaces the invite link, so that
         * they can't come back with it. The read-only link goes too, because they may have copied it, and so do their agents. If they are not invited any more, nothing changes.
         */
        removeInvited(
            room: string,
            by: string,
            number: number,
        ): AsyncResult<void, NotOpen | RoomRestricted | NotRemoved> {
            return transactions.run((tx) =>
                admitInTurn(tx, room, Some(by)).andThen((found) =>
                    tx.invitations.invited(room).andThen((invited) => {
                        const invitation = invited.find((i) => i.number === number);
                        if (!invitation) return Ok.EMPTY;
                        return mayRemoveInvited(found, by, invitation)
                            .toAsyncResult()
                            .map(async () => {
                                await tx.invitations.remove(room, number);
                                await replaceSecret(tx, room);
                                await tx.readOnlyLinks.remove(room);
                                await tx.agents.removeOfLogin(room, invitation.login);
                            });
                    }),
                ),
            );
        },
    };
}
