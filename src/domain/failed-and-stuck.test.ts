import { describe, expect, test } from "bun:test";
import { failedAndStuck, type UnfinishedStatement } from "./failed-and-stuck";
import type { RoomOverview } from "./room-overview";

const NOW = new Date(Date.UTC(2026, 11, 8, 10));
const TEN_MINUTES = 600_000;
const ago = (ms: number) => new Date(NOW.getTime() - ms);

const room = (number: number, name: string): RoomOverview => ({
    number,
    name,
    createdAt: ago(9 * TEN_MINUTES),
    closedAt: null,
    restricted: false,
    lastActivity: null,
    wallCount: 1,
    modelCount: 1,
    statementCount: 1,
    hasApiKey: false,
});
const ROOMS = [room(1, "Pizza Shop"), room(2, "Cinema")];

const waiting = (more: Partial<UnfinishedStatement> = {}): UnfinishedStatement => ({
    room: 1,
    model: 1,
    title: "Order a Pizza",
    status: "pending",
    failure: null,
    since: ago(2 * TEN_MINUTES),
    ...more,
});
const failed = (more: Partial<UnfinishedStatement> = {}) =>
    waiting({ status: "failed", failure: "claudeBusy", since: ago(1), ...more });

const whys = (...statements: UnfinishedStatement[]) => failedAndStuck(ROOMS, statements, NOW).map((s) => s.why);

describe("a Statement is stuck", () => {
    test.each(["pending", "processing"] as const)("when it is %s for more than 10 minutes", (status) => {
        expect(whys(waiting({ status, since: ago(TEN_MINUTES - 1) }))).toEqual([]);
        expect(whys(waiting({ status, since: ago(TEN_MINUTES) }))).toEqual([]);
        expect(whys(waiting({ status, since: ago(TEN_MINUTES + 1) }))).toEqual(["stuck"]);
    });

    test("when it was queued before that was recorded", () => {
        expect(whys(waiting({ since: null }))).toEqual(["stuck"]);
    });

    test("not when a failed one stops its Model's queue, but still when one of another Model failed", () => {
        expect(whys(failed(), waiting(), waiting({ since: null }))).toEqual(["claudeBusy"]);
        expect(whys(failed({ model: 2 }), waiting())).toEqual(["stuck", "claudeBusy"]);
        expect(whys(failed({ room: 2 }), waiting())).toEqual(["stuck", "claudeBusy"]);
    });
});

describe("the failed and stuck Statements", () => {
    test("name their Room and Model, and come longest since first, those without a recorded time before all", () => {
        const list = failedAndStuck(
            ROOMS,
            [failed({ room: 2, title: null }), failed({ model: 3, failure: "noApiKey", since: null }), waiting()],
            NOW,
        );
        expect(list).toEqual([
            { room: { number: 1, name: "Pizza Shop" }, title: "Order a Pizza", why: "noApiKey", since: null },
            {
                room: { number: 1, name: "Pizza Shop" },
                title: "Order a Pizza",
                why: "stuck",
                since: ago(2 * TEN_MINUTES),
            },
            { room: { number: 2, name: "Cinema" }, title: null, why: "claudeBusy", since: ago(1) },
        ]);
    });

    test("leave out those of a Room that is not listed", () => {
        expect(whys(failed({ room: 7 }), waiting({ room: 7 }))).toEqual([]);
    });

    test("leave out those of a closed Room, where nobody can do anything about them", () => {
        const closed = { ...room(3, "Theatre"), closedAt: ago(TEN_MINUTES) };
        const statements = [failed({ room: 3 }), waiting({ room: 3 }), failed()];
        expect(failedAndStuck([...ROOMS, closed], statements, NOW).map((s) => s.room.number)).toEqual([1]);
    });
});
