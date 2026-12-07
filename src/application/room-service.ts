// The application service for Rooms: create a Room, read it, and New (ADR 0007).

import { Err, Ok, type Result } from "ts-results-es";
import type { ModelRef, NotFound } from "../domain/repositories";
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
        async create(rawName: string): Promise<Result<ModelRef, RoomNameError>> {
            const name = roomName(rawName);
            if (name.isErr()) return name;
            const { room, walls, firstModel } = newRoom(newRoomId(), name.value);
            return transactions.run(async ({ rooms, models }) => {
                await rooms.create(room, walls);
                await models.create({ room: room.id, model: firstModel.number }, firstModel.wall, emptyState());
                return Ok({ room: room.id, model: firstModel.number });
            });
        },

        async read(id: string): Promise<Result<Room, NotFound>> {
            const room = await transactions.read(({ rooms }) => rooms.find(id));
            return room ? Ok(room) : Err({ kind: "notFound" });
        },

        /** New: hangs a new, empty Model on the Wall. */
        async newModel(room: string, wall: number): Promise<Result<ModelRef, NotFound>> {
            return transactions.run(async ({ rooms, models }) => {
                if (!(await rooms.findWall(room, wall))) return Err({ kind: "notFound" as const });
                const ref = { room, model: await rooms.takeModelNumber(room) };
                await models.create(ref, wall, emptyState());
                return Ok(ref);
            });
        },
    };
}
