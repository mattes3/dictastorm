// The application service for Rooms: create a Room, read it and its Walls, and New (ADR 0007).

import { type AsyncResult, Ok } from "ts-results-es";
import { type ModelRef, NOT_FOUND, type NotFound, type WallRef } from "../domain/repositories";
import { newRoom, type Room, type RoomNameError, roomName, type Wall } from "../domain/room";
import { emptyState } from "../domain/state";
import type { Transactions } from "./ports";

export interface RoomServiceDeps {
    transactions: Transactions;
    /** A fresh Room ID: 22 base64url characters from 128 random bits. */
    newRoomId: () => string;
}

export type RoomService = ReturnType<typeof roomService>;

export function roomService({ transactions, newRoomId }: RoomServiceDeps) {
    return {
        /** Creates a Room with its first Wall, "default", empty; the Room opens there. */
        create(rawName: string): AsyncResult<WallRef, RoomNameError> {
            return roomName(rawName)
                .toAsyncResult()
                .andThen((name) => {
                    const { room, walls } = newRoom(newRoomId(), name);
                    return transactions.run(({ rooms }) =>
                        Ok({ room: room.id, wall: walls[0].number })
                            .toAsyncResult()
                            .map(async (ref) => {
                                await rooms.create(room, walls);
                                return ref;
                            }),
                    );
                });
        },

        read(id: string): AsyncResult<Room, NotFound> {
            return transactions.read(({ rooms }) => rooms.find(id).andThen((room) => room.toResult(NOT_FOUND)));
        },

        /** The Wall and the Room it is in. */
        wall(ref: WallRef): AsyncResult<{ room: Room; wall: Wall }, NotFound> {
            return transactions.read(({ rooms }) =>
                rooms
                    .find(ref.room)
                    .andThen((room) => room.toResult(NOT_FOUND))
                    .andThen((room) =>
                        rooms
                            .findWall(ref.room, ref.wall)
                            .andThen((wall) => wall.toResult(NOT_FOUND))
                            .map((wall) => ({ room, wall })),
                    ),
            );
        },

        /** New: hangs a new, empty Model on the Wall. */
        newModel(wall: WallRef): AsyncResult<ModelRef, NotFound> {
            return transactions.run(({ rooms, models }) =>
                rooms
                    .findWall(wall.room, wall.wall)
                    .andThen((found) => found.toResult(NOT_FOUND))
                    .map(async () => {
                        const ref = { room: wall.room, model: await rooms.takeModelNumber(wall.room) };
                        await models.create(ref, wall.wall, emptyState());
                        return ref;
                    }),
            );
        },
    };
}
