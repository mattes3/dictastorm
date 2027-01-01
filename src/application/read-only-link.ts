// The read-only link of a Room (#159, ADR 0032): whoever has it may read the Room, without a login and also while it is
// restricted. RoomService has these. Whoever may enter the Room may create, replace and remove the link. Restricting the
// Room and removing an invited Modeler, in `invitations.ts`, remove it too.

import { type AsyncResult, Err, Ok, type Option } from "ts-results-es";
import { NO_READ_ONLY_LINK, type NoReadOnlyLink, type RoomRestricted } from "../domain/invitations";
import type { Room, RoomClosed } from "../domain/room";
import { admitInTurn } from "./invitations";
import { enter, type NotOpen, openRoom } from "./open-room";
import type { Transactions } from "./ports";

export interface ReadOnlyLinkDeps {
    transactions: Transactions;
    /** A fresh secret for a read-only link: 22 base64url characters from 128 random bits. */
    newReadOnlySecret: () => string;
    now: () => Date;
}

export function readOnlyLink({ transactions, newReadOnlySecret, now }: ReadOnlyLinkDeps) {
    return {
        /** The Room that the read-only link with this secret leads to now. It invites nobody. */
        openReadOnlyLink(secret: string): AsyncResult<Room, NoReadOnlyLink | RoomClosed> {
            return transactions.read(({ rooms, readOnlyLinks }) =>
                readOnlyLinks
                    .roomOf(secret)
                    .andThen((found) => found.toResult(NO_READ_ONLY_LINK))
                    .andThen((id) => openRoom(rooms, id))
                    .mapErr((error) => (error.kind === "notFound" ? NO_READ_ONLY_LINK : error)),
            );
        },

        /**
         * Records that the Modeler with this Login read the Room by the read-only link with this secret, under the name
         * it has now (#160). A link that leads nowhere any more records nothing. It is looked up again once the Room is
         * read, so that a name given after the link was replaced doesn't get out.
         */
        visitByReadOnlyLink(secret: string, login: string): AsyncResult<void, NoReadOnlyLink | RoomClosed> {
            return transactions.run(({ rooms, readOnlyLinks, visits }) =>
                readOnlyLinks
                    .roomOf(secret)
                    .andThen((found) => found.toResult(NO_READ_ONLY_LINK))
                    .andThen((id) => enter(rooms, id))
                    .andThen((room) =>
                        readOnlyLinks
                            .secretOf(room.id)
                            .andThen((current) =>
                                current.unwrapOr(null) === secret ? Ok(room) : Err(NO_READ_ONLY_LINK),
                            ),
                    )
                    .map((room) => visits.recordReading(room, login, secret, now()))
                    .mapErr((error) => (error.kind === "notFound" ? NO_READ_ONLY_LINK : error)),
            );
        },

        /**
         * Gives the Room a read-only link. One that it has already stays: another Modeler created it at the same
         * moment, and may have sent it to others.
         */
        createReadOnlyLink(room: string, login: Option<string>): AsyncResult<void, NotOpen | RoomRestricted> {
            return transactions.run((tx) =>
                admitInTurn(tx, room, login)
                    .andThen(() => tx.readOnlyLinks.secretOf(room))
                    .andThen((current) =>
                        current.isSome()
                            ? Ok.EMPTY.toAsyncResult()
                            : Ok.EMPTY.toAsyncResult().map(() => tx.readOnlyLinks.setSecret(room, newReadOnlySecret())),
                    ),
            );
        },

        /**
         * Replaces the read-only link: the old one stops working. A Room that has none any more gets none: the link was
         * removed, maybe by restricting the Room, and whoever replaces it hasn't seen that yet.
         */
        replaceReadOnlyLink(room: string, login: Option<string>): AsyncResult<void, NotOpen | RoomRestricted> {
            return transactions.run((tx) =>
                admitInTurn(tx, room, login)
                    .andThen(() => tx.readOnlyLinks.secretOf(room))
                    .andThen((current) =>
                        current.isNone()
                            ? Ok.EMPTY.toAsyncResult()
                            : Ok.EMPTY.toAsyncResult().map(() => tx.readOnlyLinks.setSecret(room, newReadOnlySecret())),
                    ),
            );
        },

        /** Removes the read-only link: it stops working, and the Room has none. */
        removeReadOnlyLink(room: string, login: Option<string>): AsyncResult<void, NotOpen | RoomRestricted> {
            return transactions.run((tx) => admitInTurn(tx, room, login).map(() => tx.readOnlyLinks.remove(room)));
        },
    };
}
