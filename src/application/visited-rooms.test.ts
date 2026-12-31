// The Rooms that a logged-in Modeler visited (#150).

import { describe, expect, test } from "bun:test";
import { adminService } from "./admin-service";
import { fakeChangeProposer, fakeDatabase } from "./fakes";
import { roomService } from "./room-service";

const [ANN, BEN] = ["login-of-ann", "login-of-ben"];
const [SHOP, BANK] = ["shopshopshopshopshop01", "bankbankbankbankbank02"];

/** A service with the Rooms "Pizza Shop" and "Bank". They have the numbers 1 and 2 on the admin pages. */
async function setUp() {
    const db = fakeDatabase();
    const ids = [SHOP, BANK];
    let minutes = 0;
    const rooms = roomService({
        transactions: db.transactions,
        newRoomId: () => ids.shift() ?? "",
        // Each call is one minute later than the one before.
        now: () => new Date(Date.UTC(2026, 11, 8, 10, minutes++)),
        changeProposer: fakeChangeProposer([]).proposer,
    });
    for (const name of ["Pizza Shop", "Bank"]) (await rooms.create(name)).unwrap();
    const visited = async (login: string) => (await rooms.visited(login)).unwrap();
    const names = async (login: string) => (await visited(login)).map((r) => r.name);
    return { rooms, admin: adminService({ transactions: db.transactions }), visited, names };
}

describe("the Rooms a Modeler visited", () => {
    test("has the Room visited last first, each once", async () => {
        const { rooms, visited } = await setUp();
        expect(await visited(ANN)).toEqual([]);
        for (const room of [SHOP, BANK, SHOP]) (await rooms.visit(ANN, room)).unwrap();
        expect(await visited(ANN)).toEqual([
            { room: SHOP, name: "Pizza Shop", closed: false, needsInvite: false },
            { room: BANK, name: "Bank", closed: false, needsInvite: false },
        ]);
    });

    test("are nobody else's", async () => {
        const { rooms, names } = await setUp();
        (await rooms.visit(ANN, SHOP)).unwrap();
        (await rooms.visit(BEN, BANK)).unwrap();
        expect([await names(ANN), await names(BEN)]).toEqual([["Pizza Shop"], ["Bank"]]);
    });

    test("have the name of the last visit, until the next one", async () => {
        const { rooms, names } = await setUp();
        (await rooms.visit(ANN, SHOP)).unwrap();
        (await rooms.rename(SHOP, "Secret Plans")).unwrap();
        expect(await names(ANN)).toEqual(["Pizza Shop"]);
        (await rooms.visit(ANN, SHOP)).unwrap();
        expect(await names(ANN)).toEqual(["Secret Plans"]);
    });

    test("can be taken off the list, which changes nothing else, and come back with the next visit", async () => {
        const { rooms, names } = await setUp();
        for (const login of [ANN, BEN]) (await rooms.visit(login, SHOP)).unwrap();
        (await rooms.visit(ANN, BANK)).unwrap();
        (await rooms.forgetVisit(ANN, SHOP)).unwrap();
        expect([await names(ANN), await names(BEN)]).toEqual([["Bank"], ["Pizza Shop"]]);
        expect((await rooms.read(SHOP)).isOk()).toBe(true);
        (await rooms.visit(ANN, SHOP)).unwrap();
        expect(await names(ANN)).toEqual(["Pizza Shop", "Bank"]);
    });

    test("still have a closed one, marked, and it can be taken off", async () => {
        const { rooms, admin, visited } = await setUp();
        (await rooms.visit(ANN, SHOP)).unwrap();
        (await admin.closeRoom(1, new Date())).unwrap();
        expect(await visited(ANN)).toEqual([{ room: SHOP, name: "Pizza Shop", closed: true, needsInvite: false }]);
        (await rooms.forgetVisit(ANN, SHOP)).unwrap();
        expect(await visited(ANN)).toEqual([]);
    });

    test("don't get a Room that lets nobody in", async () => {
        const { rooms, admin, visited } = await setUp();
        (await admin.closeRoom(1, new Date())).unwrap();
        expect((await rooms.visit(ANN, SHOP)).unwrapErr().kind).toBe("roomClosed");
        expect((await rooms.visit(ANN, "nononononononononono03")).unwrapErr().kind).toBe("notFound");
        expect(await visited(ANN)).toEqual([]);
    });

    test("lose an erased Room", async () => {
        const { rooms, admin, names } = await setUp();
        for (const room of [SHOP, BANK]) (await rooms.visit(ANN, room)).unwrap();
        (await admin.closeRoom(1, new Date())).unwrap();
        (await admin.eraseRoom(1, "Pizza Shop")).unwrap();
        expect(await names(ANN)).toEqual(["Bank"]);
    });
});
