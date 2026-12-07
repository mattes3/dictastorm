import { describe, expect, test } from "bun:test";
import { isRoomId, newRoom, roomName } from "./room";

describe("a Room name", () => {
    test("is trimmed", () => {
        expect(roomName("  Pizza Shop  ").unwrap()).toBe("Pizza Shop");
    });

    test("may have 1 to 80 characters", () => {
        expect(roomName("P").unwrap()).toBe("P");
        expect(roomName("x".repeat(80)).unwrap()).toHaveLength(80);
    });

    test("is not empty", () => {
        expect(roomName("   ").unwrapErr()).toEqual({ kind: "invalidRoomName", reason: "empty" });
    });

    test("is not longer than 80 characters", () => {
        expect(roomName("x".repeat(81)).unwrapErr()).toEqual({ kind: "invalidRoomName", reason: "tooLong" });
    });
});

describe("a Room ID", () => {
    test("has 22 base64url characters", () => {
        expect(isRoomId("AbCdEfGhIjKlMnOpQr-_09")).toBe(true);
    });

    test("of another length or with other characters is malformed", () => {
        expect(isRoomId("AbCdEfGhIjKlMnOpQr-_0")).toBe(false);
        expect(isRoomId("AbCdEfGhIjKlMnOpQr-_090")).toBe(false);
        expect(isRoomId("AbCdEfGhIjKlMnOpQr+/09")).toBe(false);
        expect(isRoomId("../../etc/passwd/xxxxxx")).toBe(false);
    });
});

describe("a new Room", () => {
    const created = newRoom("AbCdEfGhIjKlMnOpQr-_09", "Pizza Shop");

    test("has Wall 1, named default", () => {
        expect(created.walls).toEqual([{ number: 1, name: "default", position: 1 }]);
    });

    test("has Model 1 on Wall 1, and hands out Wall 2 and Model 2 next", () => {
        expect(created.firstModel).toEqual({ number: 1, wall: 1 });
        expect(created.room).toEqual({ id: "AbCdEfGhIjKlMnOpQr-_09", name: "Pizza Shop", nextWall: 2, nextModel: 2 });
    });
});
