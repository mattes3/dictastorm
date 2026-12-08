// The application service for Rooms: create a Room, read it and its Walls, add a Wall, set a
// Wall's order, New, and take a Model off its Wall and hang it back (ADR 0007).

import { type AsyncResult, Ok } from "ts-results-es";
import {
    type ModelRef,
    type ModelTakenOff,
    NOT_FOUND,
    type NotFound,
    type WallInRoom,
    type WallRef,
} from "../domain/repositories";
import {
    type Hanging,
    hangBack,
    newRoom,
    newWall,
    type Room,
    type RoomNameError,
    roomName,
    takeOff,
    type Wall,
    type WallNameError,
    type WallOrder,
    wallName,
} from "../domain/room";
import { emptyState } from "../domain/state";
import type { Transactions } from "./ports";

export interface RoomServiceDeps {
    transactions: Transactions;
    /** A fresh Room ID: 22 base64url characters from 128 random bits. */
    newRoomId: () => string;
    /** The time a Model is taken off its Wall. */
    now?: () => Date;
}

export type RoomService = ReturnType<typeof roomService>;

export function roomService({ transactions, newRoomId, now = () => new Date() }: RoomServiceDeps) {
    /**
     * Moves the Model on or off its Wall and gives the Wall. It fires no `modelChanged`: the Model
     * itself, its version and its drawings stay as they were.
     */
    function rehang(ref: ModelRef, move: (hanging: Hanging) => Hanging): AsyncResult<WallRef, NotFound> {
        return transactions.run(({ models }) =>
            models
                .hanging(ref)
                .andThen((found) => found.toResult(NOT_FOUND))
                .map(async (hanging) => {
                    await models.hang(ref, move(hanging));
                    return { room: ref.room, wall: hanging.wall };
                }),
        );
    }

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

        /** The Room's Walls, in the order they stand, each with how many Models hang on it. */
        walls(room: string): AsyncResult<WallInRoom[], never> {
            return transactions.read(({ rooms }) => rooms.walls(room));
        },

        /** Adds a named Wall, last among the Room's Walls, under the Room's next Wall number. */
        addWall(room: string, rawName: string): AsyncResult<WallRef, NotFound | WallNameError> {
            return transactions.run(({ rooms }) =>
                rooms
                    .find(room)
                    .andThen((found) => found.toResult(NOT_FOUND))
                    .andThen(() => rooms.walls(room))
                    .andThen((walls) => wallName(rawName, walls).map((name) => ({ name, walls })))
                    .map(async ({ name, walls }) => {
                        const wall = newWall(await rooms.takeWallNumber(room), name, walls);
                        await rooms.createWall(room, wall);
                        return { room, wall: wall.number };
                    }),
            );
        },

        /** Sets how the Models on the Wall are ordered, for everyone in the Room. */
        setWallOrder(ref: WallRef, order: WallOrder): AsyncResult<Wall, NotFound> {
            return transactions.run(({ rooms }) =>
                rooms
                    .findWall(ref.room, ref.wall)
                    .andThen((found) => found.toResult(NOT_FOUND))
                    .map(async (wall) => {
                        await rooms.setWallOrder(ref, order);
                        return { ...wall, order };
                    }),
            );
        },

        /** Takes the Model off its Wall. Nothing is deleted, and its link keeps working (#18). */
        takeOff(ref: ModelRef): AsyncResult<WallRef, NotFound> {
            return rehang(ref, (hanging) => takeOff(hanging, now()));
        },

        /** Hangs a Model taken off back on its Wall, where it hung before. */
        hangBack(ref: ModelRef): AsyncResult<WallRef, NotFound> {
            return rehang(ref, hangBack);
        },

        /** Every Model ever taken off the Wall and not hung back, newest first. */
        takenOff(ref: WallRef): AsyncResult<ModelTakenOff[], never> {
            return transactions.read(({ models }) => models.takenOff(ref));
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
