import { describe, expect, test } from "bun:test";
import {
    API_KEY_UNUSED_DAYS,
    apiKeyHint,
    apiKeyUnusedSince,
    dueAt,
    erasedAt,
    hangBack,
    inWallOrder,
    isDue,
    isRoomId,
    mayErase,
    mayReopen,
    newRoom,
    newWall,
    opened,
    pastedApiKey,
    roomName,
    takeOff,
    type Wall,
    wallName,
    wallOrder,
    wallRename,
} from "./room";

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
        expect(created.walls).toEqual([{ number: 1, name: "default", position: 1, order: "alphabetic" }]);
    });

    test("has one Bounded Context, the Default context", () => {
        expect(created.boundedContexts).toEqual([{ number: 1, name: "Default context" }]);
    });

    test("has no Model yet, and hands out Wall 2 and Model 1 next", () => {
        expect(created).not.toHaveProperty("firstModel");
        expect(created.room).toEqual({
            id: "AbCdEfGhIjKlMnOpQr-_09",
            name: "Pizza Shop",
            nextWall: 2,
            nextModel: 1,
            nextBoundedContext: 2,
            nextModule: 1,
            apiKey: { hint: null, deletedAt: null, refused: false },
            closedAt: null,
            restricted: false,
        });
    });
});

const WALLS: Wall[] = [
    { number: 1, name: "default", position: 1, order: "alphabetic" },
    { number: 3, name: "Ideas", position: 2, order: "newestFirst" },
];

describe("a Wall name", () => {
    test("is trimmed, and may have 1 to 80 characters", () => {
        expect(wallName("  Payments ", WALLS).unwrap()).toBe("Payments");
        expect(wallName("x".repeat(80), WALLS).unwrap()).toHaveLength(80);
    });

    test("is not empty, and not longer than 80 characters", () => {
        expect(wallName("  ", WALLS).unwrapErr()).toEqual({ kind: "invalidWallName", reason: "empty" });
        expect(wallName("x".repeat(81), WALLS).unwrapErr()).toEqual({ kind: "invalidWallName", reason: "tooLong" });
    });

    test("is not one the Room has already, in any case", () => {
        expect(wallName(" ideas ", WALLS).unwrapErr()).toEqual({ kind: "invalidWallName", reason: "taken" });
        expect(wallName("DEFAULT", WALLS).unwrapErr()).toEqual({ kind: "invalidWallName", reason: "taken" });
    });
});

describe("renaming a Wall", () => {
    const [first, ideas] = WALLS as [Wall, Wall];

    test("gives it the new name, trimmed", () => {
        expect(wallRename(first, "  Payments ", WALLS).unwrap()).toBe("Payments");
    });

    test("may keep its own name, or change only its case", () => {
        expect(wallRename(ideas, "Ideas", WALLS).unwrap()).toBe("Ideas");
        expect(wallRename(first, "Default", WALLS).unwrap()).toBe("Default");
    });

    test("is refused for another Wall's name, in any case", () => {
        expect(wallRename(first, " IDEAS ", WALLS).unwrapErr()).toEqual({ kind: "invalidWallName", reason: "taken" });
    });

    test("can't make its name empty, or longer than 80 characters", () => {
        expect(wallRename(first, "  ", WALLS).unwrapErr()).toEqual({ kind: "invalidWallName", reason: "empty" });
        expect(wallRename(first, "x".repeat(81), WALLS).unwrapErr()).toEqual({
            kind: "invalidWallName",
            reason: "tooLong",
        });
    });
});

describe("a new Wall", () => {
    test("stands last among the Room's Walls, with its Models in alphabetic order", () => {
        expect(newWall(4, "Payments", WALLS)).toEqual({
            number: 4,
            name: "Payments",
            position: 3,
            order: "alphabetic",
        });
    });
});

describe("a Wall order", () => {
    test("is alphabetic, oldest first or newest first", () => {
        expect(wallOrder("alphabetic").unwrap()).toBe("alphabetic");
        expect(wallOrder("oldestFirst").unwrap()).toBe("oldestFirst");
        expect(wallOrder("newestFirst").unwrap()).toBe("newestFirst");
        expect(wallOrder("byColour").unwrapErr()).toEqual({ kind: "invalidWallOrder" });
    });
});

describe("the Models on a Wall, in its order", () => {
    /** A Model on the Wall: its number, which says how old it is, and its Title. */
    const m = (number: number, title: string | null) => ({ number, model: { title } });
    const numbers = (models: { number: number }[]) => models.map((x) => x.number);
    const models = [
        m(1, "pizza delivery"),
        m(2, null),
        m(3, "Ärger"),
        m(4, "Baking"),
        m(5, null),
        m(6, "Pizza Delivery"),
    ];

    test("alphabetic: by Title, ignoring case, aware of the locale; untitled last, oldest first; equal Titles oldest first", () => {
        expect(numbers(inWallOrder(models, "alphabetic"))).toEqual([3, 4, 1, 6, 2, 5]);
    });

    test("oldest first: in the order they were made", () => {
        expect(numbers(inWallOrder([m(3, "a"), m(1, "c"), m(2, null)], "oldestFirst"))).toEqual([1, 2, 3]);
    });

    test("newest first: the latest made first", () => {
        expect(numbers(inWallOrder([m(3, "a"), m(1, "c"), m(2, null)], "newestFirst"))).toEqual([3, 2, 1]);
    });

    test("leaves the given list as it was", () => {
        const given = [m(2, "b"), m(1, "a")];
        inWallOrder(given, "alphabetic");
        expect(numbers(given)).toEqual([2, 1]);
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

describe("a pasted API Key", () => {
    test("loses the white space around and inside it, as copying from a page may add", () => {
        expect(pastedApiKey("  sk-ant-api03-abc\n def  ").unwrap()).toBe("sk-ant-api03-abcdef");
    });

    test("is not empty", () => {
        expect(pastedApiKey(" \n ").unwrapErr()).toEqual({ kind: "invalidApiKey", reason: "empty" });
    });
});

describe("the API Key hint", () => {
    const KEY = `sk-ant-api03-R2D${"x".repeat(84)}igAA`;

    test("shows the key as the Claude Console does: its start and its last four characters", () => {
        expect(apiKeyHint(KEY)).toBe("sk-ant-api03-R2D…igAA");
    });

    test("of a short key never shows the whole key", () => {
        expect(apiKeyHint("sk-ant-abcdefgh")).toBe("sk-a…");
    });
});

describe("an API Key unused for 30 days", () => {
    test("is one last used before 30 days ago", () => {
        const now = new Date("2026-12-31T12:00:00Z");
        expect(API_KEY_UNUSED_DAYS).toBe(30);
        expect(apiKeyUnusedSince(now)).toEqual(new Date("2026-12-01T12:00:00Z"));
    });
});

describe("a closed Room", () => {
    const CLOSED_AT = new Date(Date.UTC(2026, 11, 8, 10));
    const { room } = newRoom("AbCdEfGhIjKlMnOpQr-_09", "Pizza  Shop");

    test("lets nobody in, and says when it was closed", () => {
        expect(opened(room).unwrap()).toBe(room);
        expect(opened({ ...room, closedAt: CLOSED_AT }).unwrapErr()).toEqual({
            kind: "roomClosed",
            closedAt: CLOSED_AT,
        });
    });

    test("is due for erasing 30 days after it was closed, and not a moment earlier", () => {
        const due = Date.UTC(2027, 0, 7, 10);
        expect(dueAt(CLOSED_AT)).toEqual(new Date(due));
        expect(isDue(CLOSED_AT, new Date(due - 1))).toBe(false);
        expect(isDue(CLOSED_AT, new Date(due))).toBe(true);
        expect(isDue(CLOSED_AT, new Date(due + 1))).toBe(true);
    });

    test("is erased by the first daily run after it is due, which starts at 03:00 UTC", () => {
        const erased = (closedAt: string) => erasedAt(new Date(closedAt), new Date(closedAt)).toISOString();
        expect(erased("2026-12-08T02:59:59Z")).toBe("2027-01-07T03:00:00.000Z");
        expect(erased("2026-12-08T03:00:00Z")).toBe("2027-01-07T03:00:00.000Z");
        expect(erased("2026-12-08T03:00:01Z")).toBe("2027-01-08T03:00:00.000Z");
        expect(erased("2026-12-01T10:00:00Z")).toBe("2027-01-01T03:00:00.000Z");
    });

    test("that a daily run missed is erased by the next one, not in the past", () => {
        const now = new Date("2027-02-01T10:00:00Z");
        expect(erasedAt(CLOSED_AT, now)).toEqual(new Date("2027-02-02T03:00:00Z"));
    });

    test("can be reopened until it is due, and not from then on", () => {
        const closed = { ...room, closedAt: CLOSED_AT };
        const due = Date.UTC(2027, 0, 7, 10);
        expect(mayReopen(room, new Date(due)).isOk()).toBe(true);
        expect(mayReopen(closed, new Date(due - 1)).isOk()).toBe(true);
        expect(mayReopen(closed, new Date(due)).unwrapErr()).toEqual({ kind: "tooLateToReopen" });
    });

    test("can be erased by typing its name, ignoring case and extra spaces", () => {
        const closed = { ...room, closedAt: CLOSED_AT };
        expect(mayErase(closed, " pizza Shop ").isOk()).toBe(true);
        expect(mayErase(closed, "Pizza").unwrapErr()).toEqual({ kind: "wrongName" });
        expect(mayErase(closed, "").unwrapErr()).toEqual({ kind: "wrongName" });
    });

    test("only: one that isn't closed can't be erased", () => {
        expect(mayErase(room, "Pizza Shop").unwrapErr()).toEqual({ kind: "roomNotClosed" });
    });
});
