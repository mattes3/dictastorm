// The application service for Rooms: create a Room, read it, and New (ADR 0007).

import { type AsyncResult, Ok } from "ts-results-es";
import { type ModelRef, NOT_FOUND, type NotFound } from "../domain/repositories";
import { newRoom, type Room, type RoomNameError, roomName } from "../domain/room";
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
        /** Creates a Room with Wall 1 "default" and an empty Model 1 on it. */
        create(rawName: string): AsyncResult<ModelRef, RoomNameError> {
            return roomName(rawName)
                .toAsyncResult()
                .andThen((name) => {
                    const { room, walls, firstModel } = newRoom(newRoomId(), name);
                    const ref = { room: room.id, model: firstModel.number };
                    return transactions.run(({ rooms, models }) =>
                        Ok(ref)
                            .toAsyncResult()
                            .map(async (ref) => {
                                await rooms.create(room, walls);
                                await models.create(ref, firstModel.wall, emptyState());
                                return ref;
                            }),
                    );
                });
        },

        read(id: string): AsyncResult<Room, NotFound> {
            return transactions.read(({ rooms }) => rooms.find(id).andThen((room) => room.toResult(NOT_FOUND)));
        },

        /** New: hangs a new, empty Model on the Wall. */
        newModel(room: string, wall: number): AsyncResult<ModelRef, NotFound> {
            return transactions.run(({ rooms, models }) =>
                rooms
                    .findWall(room, wall)
                    .andThen((found) => found.toResult(NOT_FOUND))
                    .map(async () => {
                        const ref = { room, model: await rooms.takeModelNumber(room) };
                        await models.create(ref, wall, emptyState());
                        return ref;
                    }),
            );
        },
    };
}
