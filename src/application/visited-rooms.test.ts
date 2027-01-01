// The Rooms that a logged-in Modeler visited (#150), also by a read-only link (#160).

import { describe, expect, test } from "bun:test";
import { None, Some } from "ts-results-es";
import { adminService } from "./admin-service";
import { fakeChangeProposer, fakeDatabase } from "./fakes";
import { roomService } from "./room-service";

const [ANN, BEN] = ["login-of-ann", "login-of-ben"];
const [SHOP, BANK] = ["shopshopshopshopshop01", "bankbankbankbankbank02"];

/** A service with the Rooms "Pizza Shop" and "Bank". They have the numbers 1 and 2 on the admin pages. */
async function setUp() {
    const db = fakeDatabase();
    const ids = [SHOP, BANK];
    let links = 0;
    let minutes = 0;
    const rooms = roomService({
        transactions: db.transactions,
        newRoomId: () => ids.shift() ?? "",
        newReadOnlySecret: () => `read${++links}`,
        // Each call is one minute later than the one before.
        now: () => new Date(Date.UTC(2026, 11, 8, 10, minutes++)),
        changeProposer: fakeChangeProposer([]).proposer,
    });
    for (const name of ["Pizza Shop", "Bank"]) (await rooms.create(name)).unwrap();
    const visited = async (login: string) => (await rooms.visited(login)).unwrap();
    const names = async (login: string) => (await visited(login)).map((r) => r.name);
    /** The way back into the Room that the Modeler visited last. */
    const wayBack = async (login: string) => (await visited(login))[0]?.wayBack;
    /** Takes the Room that the Modeler visited last off their list. */
    const takeOff = async (login: string) =>
        (await rooms.forgetVisit((await visited(login))[0]!.entry, login)).unwrap();
    return { rooms, admin: adminService({ transactions: db.transactions }), visited, names, wayBack, takeOff };
}

describe("the Rooms a Modeler visited", () => {
    test("has the Room visited last first, each once", async () => {
        const { rooms, visited } = await setUp();
        expect(await visited(ANN)).toEqual([]);
        for (const room of [SHOP, BANK, SHOP]) (await rooms.visit(room, ANN)).unwrap();
        expect(await visited(ANN)).toEqual([
            { entry: expect.any(String), name: "Pizza Shop", closed: false, wayBack: { kind: "room", room: SHOP } },
            { entry: expect.any(String), name: "Bank", closed: false, wayBack: { kind: "room", room: BANK } },
        ]);
    });

    test("are nobody else's", async () => {
        const { rooms, names } = await setUp();
        (await rooms.visit(SHOP, ANN)).unwrap();
        (await rooms.visit(BANK, BEN)).unwrap();
        expect([await names(ANN), await names(BEN)]).toEqual([["Pizza Shop"], ["Bank"]]);
    });

    test("have the name of the last visit, until the next one", async () => {
        const { rooms, names } = await setUp();
        (await rooms.visit(SHOP, ANN)).unwrap();
        (await rooms.rename(SHOP, "Secret Plans")).unwrap();
        expect(await names(ANN)).toEqual(["Pizza Shop"]);
        (await rooms.visit(SHOP, ANN)).unwrap();
        expect(await names(ANN)).toEqual(["Secret Plans"]);
    });

    test("can be taken off the list, which changes nothing else, and come back with the next visit", async () => {
        const { rooms, names, visited, takeOff } = await setUp();
        for (const login of [ANN, BEN]) (await rooms.visit(SHOP, login)).unwrap();
        // Nobody takes a Room off the list of somebody else.
        (await rooms.forgetVisit((await visited(BEN))[0]!.entry, ANN)).unwrap();
        expect([await names(ANN), await names(BEN)]).toEqual([["Pizza Shop"], ["Pizza Shop"]]);
        await takeOff(ANN);
        (await rooms.visit(BANK, ANN)).unwrap();
        expect([await names(ANN), await names(BEN)]).toEqual([["Bank"], ["Pizza Shop"]]);
        expect((await rooms.read(SHOP)).isOk()).toBe(true);
        (await rooms.visit(SHOP, ANN)).unwrap();
        expect(await names(ANN)).toEqual(["Pizza Shop", "Bank"]);
    });

    test("still have a closed one, marked, and it can be taken off", async () => {
        const { rooms, admin, visited, takeOff } = await setUp();
        (await rooms.visit(SHOP, ANN)).unwrap();
        (await admin.closeRoom(1, new Date())).unwrap();
        expect(await visited(ANN)).toEqual([
            { entry: expect.any(String), name: "Pizza Shop", closed: true, wayBack: { kind: "room", room: SHOP } },
        ]);
        await takeOff(ANN);
        expect(await visited(ANN)).toEqual([]);
    });

    test("don't get a Room that lets nobody in", async () => {
        const { rooms, admin, visited } = await setUp();
        (await admin.closeRoom(1, new Date())).unwrap();
        expect((await rooms.visit(SHOP, ANN)).unwrapErr().kind).toBe("roomClosed");
        expect((await rooms.visit("nononononononononono03", ANN)).unwrapErr().kind).toBe("notFound");
        expect(await visited(ANN)).toEqual([]);
    });

    test("lose an erased Room", async () => {
        const { rooms, admin, names } = await setUp();
        for (const room of [SHOP, BANK]) (await rooms.visit(room, ANN)).unwrap();
        (await admin.closeRoom(1, new Date())).unwrap();
        (await admin.eraseRoom(1, "Pizza Shop")).unwrap();
        expect(await names(ANN)).toEqual(["Bank"]);
    });
});

describe("the way back into a Room that a Modeler read by its read-only link", () => {
    const READ_1 = { kind: "readOnlyLink", secret: "read1" } as const;
    const LINK_GONE = { kind: "readOnlyLinkGone" } as const;
    const NEEDS_INVITE = { kind: "needsInvite" } as const;

    /** The Rooms, where "Pizza Shop" has the read-only link `read1`. */
    async function readable() {
        const set = await setUp();
        (await set.rooms.createReadOnlyLink(SHOP, None)).unwrap();
        const read = async (secret = "read1") => (await set.rooms.visitByReadOnlyLink(secret, BEN)).unwrap();
        return { ...set, read };
    }

    /** "Pizza Shop", which Ben entered before Ann restricted it without him. It has the read-only link `read2`. */
    async function restricted() {
        const set = await readable();
        (await set.rooms.visit(SHOP, BEN)).unwrap();
        (await set.rooms.restrict(SHOP, ANN)).unwrap();
        (await set.rooms.createReadOnlyLink(SHOP, Some(ANN))).unwrap();
        return set;
    }

    test("is the link that they used, and never the Room's ID", async () => {
        const { read, visited } = await readable();
        await read();
        const list = await visited(BEN);
        expect(list).toEqual([{ entry: expect.any(String), name: "Pizza Shop", closed: false, wayBack: READ_1 }]);
        expect(JSON.stringify(list)).not.toContain(SHOP);
    });

    test("is the Room itself once they entered it, before or after they read it", async () => {
        const { rooms, read, wayBack, visited } = await readable();
        await read();
        (await rooms.visit(SHOP, BEN)).unwrap();
        expect(await wayBack(BEN)).toEqual({ kind: "room", room: SHOP });
        await read();
        expect(await wayBack(BEN)).toEqual({ kind: "room", room: SHOP });
        expect(await visited(BEN)).toHaveLength(1);
    });

    test("is gone when the link is replaced or removed, under the old name, until they open the new one", async () => {
        const { rooms, read, wayBack, names } = await readable();
        await read();
        (await rooms.replaceReadOnlyLink(SHOP, None)).unwrap();
        (await rooms.rename(SHOP, "Secret Plans")).unwrap();
        expect([await wayBack(BEN), await names(BEN)]).toEqual([LINK_GONE, ["Pizza Shop"]]);
        expect((await rooms.visitByReadOnlyLink("read1", BEN)).unwrapErr()).toEqual({ kind: "noReadOnlyLink" });
        expect(await names(BEN)).toEqual(["Pizza Shop"]);
        await read("read2");
        expect([await wayBack(BEN), await names(BEN)]).toEqual([{ ...READ_1, secret: "read2" }, ["Secret Plans"]]);
        (await rooms.removeReadOnlyLink(SHOP, None)).unwrap();
        expect(await wayBack(BEN)).toEqual(LINK_GONE);
    });

    test("is the link while they can't enter the restricted Room, and the Room again once they can", async () => {
        const { rooms, read, wayBack } = await restricted();
        expect(await wayBack(BEN)).toEqual(NEEDS_INVITE);
        await read("read2");
        expect(await wayBack(BEN)).toEqual({ ...READ_1, secret: "read2" });
        (await rooms.replaceReadOnlyLink(SHOP, Some(ANN))).unwrap();
        expect(await wayBack(BEN)).toEqual(NEEDS_INVITE);
        await read("read3");
        const invite = (await rooms.access(SHOP, Some(ANN))).unwrap().inviteSecret;
        (await rooms.openInviteLink(invite, Some(BEN))).unwrap();
        expect(await wayBack(BEN)).toEqual({ kind: "room", room: SHOP });
    });

    test("is the Room again when the restriction is lifted, unless they only read it", async () => {
        const { rooms, read, wayBack } = await restricted();
        await read("read2");
        (await rooms.visitByReadOnlyLink("read2", "login-of-eve")).unwrap();
        (await rooms.liftRestriction(SHOP, ANN)).unwrap();
        expect(await wayBack(BEN)).toEqual({ kind: "room", room: SHOP });
        expect(await wayBack("login-of-eve")).toEqual({ ...READ_1, secret: "read2" });
    });

    test("is marked as closed with the Room, and goes with an erased one", async () => {
        const { rooms, admin, read, visited } = await readable();
        await read();
        (await admin.closeRoom(1, new Date())).unwrap();
        expect(await visited(BEN)).toMatchObject([{ closed: true, wayBack: READ_1 }]);
        expect((await rooms.visitByReadOnlyLink("read1", BEN)).unwrapErr().kind).toBe("roomClosed");
        (await admin.eraseRoom(1, "Pizza Shop")).unwrap();
        expect(await visited(BEN)).toEqual([]);
    });

    test("can be taken off the list, and a later visit to read brings back only the link", async () => {
        const { rooms, read, visited, wayBack, takeOff } = await readable();
        (await rooms.visit(SHOP, BEN)).unwrap();
        await takeOff(BEN);
        await read();
        expect(await wayBack(BEN)).toEqual(READ_1);
        await takeOff(BEN);
        expect(await visited(BEN)).toEqual([]);
    });

    test("gives no access, so who only read the Room has none to lose", async () => {
        const { rooms, read } = await readable();
        const losing = async () => (await rooms.access(SHOP, Some(ANN))).unwrap().wouldLoseAccess.length;
        await read();
        expect(await losing()).toBe(0);
        (await rooms.visit(SHOP, BEN)).unwrap();
        await read();
        expect(await losing()).toBe(1);
        (await rooms.restrict(SHOP, ANN)).unwrap();
        expect((await rooms.admit(SHOP, Some(BEN))).isErr()).toBe(true);
    });
});
