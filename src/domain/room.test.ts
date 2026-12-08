import { describe, expect, test } from "bun:test";
import { hangBack, isRoomId, newRoom, roomName, takeOff } from "./room";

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

    test("has no Model yet, and hands out Wall 2 and Model 1 next", () => {
        expect(created).not.toHaveProperty("firstModel");
        expect(created.room).toEqual({ id: "AbCdEfGhIjKlMnOpQr-_09", name: "Pizza Shop", nextWall: 2, nextModel: 1 });
    });
});

describe("taking a Model off its Wall", () => {
    const hanging = { wall: 1, position: 3, takenOffAt: null };
    const at = new Date("2026-12-08T10:00:00Z");

    test("keeps its Wall and its position, and notes when", () => {
        expect(takeOff(hanging, at)).toEqual({ wall: 1, position: 3, takenOffAt: at });
    });

    test("a second time keeps the first time", () => {
        const later = new Date("2026-12-08T11:00:00Z");
        expect(takeOff(takeOff(hanging, at), later)).toEqual({ wall: 1, position: 3, takenOffAt: at });
    });

    test("and hanging it back puts it where it hung before", () => {
        expect(hangBack(takeOff(hanging, at))).toEqual(hanging);
    });

    test("hanging back a Model that hangs changes nothing", () => {
        expect(hangBack(hanging)).toEqual(hanging);
    });
});
