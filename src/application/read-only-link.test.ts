// The read-only link of a Room (#159).

import { describe, expect, test } from "bun:test";
import { None, Some } from "ts-results-es";
import { adminService } from "./admin-service";
import { fakeChangeProposer, fakeDatabase } from "./fakes";
import { roomService } from "./room-service";

const [ANN, BEN, EVE] = ["login-of-ann", "login-of-ben", "login-of-eve"];
const SHOP = "shopshopshopshopshop01";
const RESTRICTED = { kind: "roomRestricted" } as const;
const NO_LINK = { kind: "noReadOnlyLink" } as const;
const NOW = new Date(Date.UTC(2026, 11, 8, 10));

/** A service with the open Room "Pizza Shop". Each new read-only link has the next secret. */
async function setUp() {
    const modelers = new Map([ANN, BEN, EVE].map((id) => [id, { id, name: Some(id) }]));
    const db = fakeDatabase(() => NOW, modelers);
    let [invites, secrets] = [0, 0];
    const rooms = roomService({
        transactions: db.transactions,
        newRoomId: () => SHOP,
        newInviteSecret: () => `invite${++invites}`,
        newReadOnlySecret: () => `read${++secrets}`,
        now: () => NOW,
        changeProposer: fakeChangeProposer([]).proposer,
    });
    (await rooms.create("Pizza Shop")).unwrap();
    const shown = async (login = Some(ANN)) => (await rooms.access(SHOP, login)).unwrap();
    const secret = async () => (await shown()).readOnlySecret;
    return { db, modelers, rooms, admin: adminService({ transactions: db.transactions }), shown, secret };
}

/** The Room restricted by Ann, with Ben invited too, and with the read-only link `read1`. */
async function restricted() {
    const set = await setUp();
    (await set.rooms.restrict(SHOP, ANN)).unwrap();
    (await set.rooms.openInviteLink((await set.shown()).inviteSecret, Some(BEN))).unwrap();
    (await set.rooms.createReadOnlyLink(SHOP, Some(ANN))).unwrap();
    return set;
}

describe("the read-only link", () => {
    test("isn't there until a Modeler creates it, and then leads to the Room", async () => {
        const { rooms, secret } = await setUp();
        expect(await secret()).toEqual(None);
        expect((await rooms.openReadOnlyLink("read1")).unwrapErr()).toEqual(NO_LINK);
        (await rooms.createReadOnlyLink(SHOP, None)).unwrap();
        expect(await secret()).toEqual(Some("read1"));
        expect((await rooms.openReadOnlyLink("read1")).unwrap()).toMatchObject({ id: SHOP, name: "Pizza Shop" });
    });

    test("stays when somebody creates one who didn't see it yet, because it may be on its way to others", async () => {
        const { rooms, secret } = await setUp();
        for (const login of [None, Some(ANN)]) (await rooms.createReadOnlyLink(SHOP, login)).unwrap();
        expect(await secret()).toEqual(Some("read1"));
    });

    test("stops working when it is replaced or removed", async () => {
        const { rooms, secret } = await setUp();
        (await rooms.createReadOnlyLink(SHOP, None)).unwrap();
        (await rooms.replaceReadOnlyLink(SHOP, None)).unwrap();
        expect((await rooms.openReadOnlyLink("read1")).unwrapErr()).toEqual(NO_LINK);
        expect((await rooms.openReadOnlyLink("read2")).isOk()).toBe(true);
        (await rooms.removeReadOnlyLink(SHOP, None)).unwrap();
        expect((await rooms.openReadOnlyLink("read2")).unwrapErr()).toEqual(NO_LINK);
        expect(await secret()).toEqual(None);
    });

    test("isn't there again when somebody replaces it who didn't see yet that it was removed", async () => {
        const { rooms, secret } = await setUp();
        (await rooms.createReadOnlyLink(SHOP, None)).unwrap();
        (await rooms.restrict(SHOP, ANN)).unwrap();
        (await rooms.replaceReadOnlyLink(SHOP, Some(ANN))).unwrap();
        expect(await secret()).toEqual(None);
    });

    test("works for a restricted Room, where only invited Modelers create, replace and remove it", async () => {
        const { rooms, secret } = await restricted();
        for (const login of [Some(EVE), None]) {
            expect((await rooms.createReadOnlyLink(SHOP, login)).unwrapErr()).toEqual(RESTRICTED);
            expect((await rooms.replaceReadOnlyLink(SHOP, login)).unwrapErr()).toEqual(RESTRICTED);
            expect((await rooms.removeReadOnlyLink(SHOP, login)).unwrapErr()).toEqual(RESTRICTED);
        }
        expect((await rooms.openReadOnlyLink("read1")).unwrap().id).toBe(SHOP);
        (await rooms.replaceReadOnlyLink(SHOP, Some(BEN))).unwrap();
        expect(await secret()).toEqual(Some("read2"));
    });

    test("goes when an open Room is restricted, but not when it is restricted already or open again", async () => {
        const { rooms, secret } = await setUp();
        (await rooms.createReadOnlyLink(SHOP, None)).unwrap();
        (await rooms.restrict(SHOP, ANN)).unwrap();
        expect((await rooms.openReadOnlyLink("read1")).unwrapErr()).toEqual(NO_LINK);
        (await rooms.createReadOnlyLink(SHOP, Some(ANN))).unwrap();
        (await rooms.restrict(SHOP, ANN)).unwrap();
        (await rooms.liftRestriction(SHOP, ANN)).unwrap();
        expect(await secret()).toEqual(Some("read2"));
    });

    test("stays when restricting the Room fails", async () => {
        const { rooms, modelers } = await setUp();
        (await rooms.createReadOnlyLink(SHOP, None)).unwrap();
        modelers.delete(EVE);
        expect((await rooms.restrict(SHOP, EVE)).isErr()).toBe(true);
        expect((await rooms.openReadOnlyLink("read1")).isOk()).toBe(true);
    });

    test("goes when an invited Modeler is removed, and only then", async () => {
        const { rooms, shown, secret } = await restricted();
        const ben = (await shown()).invited.find((i) => !i.isYou)!.number;
        const ann = (await shown()).invited.find((i) => i.isYou)!.number;
        expect((await rooms.removeInvited(SHOP, ANN, ann)).isErr()).toBe(true);
        (await rooms.removeInvited(SHOP, ANN, 99)).unwrap();
        expect(await secret()).toEqual(Some("read1"));
        (await rooms.removeInvited(SHOP, ANN, ben)).unwrap();
        expect(await secret()).toEqual(None);
        expect((await rooms.openReadOnlyLink("read1")).unwrapErr()).toEqual(NO_LINK);
    });

    test("says that a closed Room is closed, works again once it is reopened, and goes with an erased one", async () => {
        const { rooms, admin } = await restricted();
        (await admin.closeRoom(1, NOW)).unwrap();
        expect((await rooms.openReadOnlyLink("read1")).unwrapErr().kind).toBe("roomClosed");
        (await admin.reopenRoom(1, NOW)).unwrap();
        expect((await rooms.openReadOnlyLink("read1")).isOk()).toBe(true);
        (await admin.closeRoom(1, NOW)).unwrap();
        (await admin.eraseRoom(1, "Pizza Shop")).unwrap();
        expect((await rooms.openReadOnlyLink("read1")).unwrapErr()).toEqual(NO_LINK);
    });

    test("is no invite link and no Room's ID, and neither of them is a read-only link", async () => {
        const { rooms, shown } = await setUp();
        (await rooms.createReadOnlyLink(SHOP, None)).unwrap();
        expect((await rooms.openInviteLink("read1", Some(EVE))).unwrapErr()).toEqual({ kind: "noInviteLink" });
        expect((await rooms.read("read1")).unwrapErr()).toEqual({ kind: "notFound" });
        for (const other of [SHOP, (await shown()).inviteSecret]) {
            expect((await rooms.openReadOnlyLink(other)).unwrapErr()).toEqual(NO_LINK);
        }
    });
});
