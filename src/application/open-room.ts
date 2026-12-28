// The way into a Room for the application services: a closed Room lets nobody in (#115). Every change
// comes through here in its own transaction, and so does every read of a Room, a Wall or a Model. What a page
// reads besides, such as the Walls or a drawing, it reads after one of these.

import { type AsyncResult, Ok } from "ts-results-es";
import { NOT_FOUND, type NotFound, type RoomRepository } from "../domain/repositories";
import { opened, type Room, type RoomClosed } from "../domain/room";

/** Why nobody can enter a Room: there is none, or the Admin closed it. */
export type NotOpen = NotFound | RoomClosed;

/** The Room, for reading. */
export const openRoom = (rooms: Pick<RoomRepository, "find">, id: string): AsyncResult<Room, NotOpen> =>
    rooms.find(id).andThen((found) => found.toResult(NOT_FOUND).andThen(opened));

/** The Room, for a change in it: it stays open until the transaction ends. */
export const enter = (rooms: RoomRepository, id: string): AsyncResult<Room, NotOpen> =>
    rooms.enter(id).andThen((found) => found.toResult(NOT_FOUND).andThen(opened));

/**
 * The Room, for a change to the Room itself or to what other Models refer to: it stays open until the
 * transaction ends, and no other transaction has a turn in it meanwhile.
 */
export const enterInTurn = (rooms: RoomRepository, id: string): AsyncResult<Room, NotOpen> =>
    Ok.EMPTY.toAsyncResult()
        .map(() => rooms.takeTurn(id))
        .andThen(() => openRoom(rooms, id));
