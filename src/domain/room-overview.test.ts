import { describe, expect, test } from "bun:test";
import { closedRooms, inActivityOrder, namedLike, type RoomOverview } from "./room-overview";

const day = (d: number) => new Date(Date.UTC(2026, 11, d));

const overview = (number: number, more: Partial<RoomOverview> = {}): RoomOverview => ({
    number,
    name: `Room ${number}`,
    createdAt: day(1),
    closedAt: null,
    restricted: false,
    lastActivity: null,
    wallCount: 1,
    modelCount: 1,
    statementCount: 1,
    hasApiKey: false,
    ...more,
});

describe("the order of the Rooms", () => {
    const quiet = overview(1, { lastActivity: day(3) });
    const busy = overview(2, { lastActivity: day(20) });
    const old = overview(3, { createdAt: day(2) });
    const older = overview(4, { createdAt: day(1) });
    const numbers = (rooms: RoomOverview[]) => rooms.map((r) => r.number);

    test("begins with those longest without activity, those without recorded times first of all", () => {
        expect(numbers(inActivityOrder([busy, old, quiet, older], "longestWithout"))).toEqual([4, 3, 1, 2]);
    });

    test("can be turned round, with the newest activity first", () => {
        expect(numbers(inActivityOrder([old, quiet, older, busy], "newest"))).toEqual([2, 1, 3, 4]);
    });

    test("counts a Room without any Statement from its creation, so that a new Room does not look abandoned", () => {
        const fresh = overview(5, { createdAt: day(10), statementCount: 0 });
        expect(numbers(inActivityOrder([fresh, busy, quiet], "longestWithout"))).toEqual([1, 5, 2]);
    });
});

describe("searching Rooms by name", () => {
    const rooms = [overview(1, { name: "Pizza Shop" }), overview(2, { name: "Cinema" })];

    test("finds a part of the name, ignoring case and spaces around it", () => {
        expect(namedLike(rooms, " pizza ").map((r) => r.name)).toEqual(["Pizza Shop"]);
        expect(namedLike(rooms, "tea")).toEqual([]);
    });

    test("for nothing finds all", () => {
        expect(namedLike(rooms, "  ")).toEqual(rooms);
    });
});

describe("the closed Rooms", () => {
    test("are apart from the others, and the one erased next comes first", () => {
        const rooms = [overview(1, { closedAt: day(9) }), overview(2), overview(3, { closedAt: day(4) })];
        expect(closedRooms(rooms).map((r) => r.number)).toEqual([3, 1]);
    });
});
