// Restricting a Room to invited Modelers, and its invite link (#151).

import { describe, expect, test } from "bun:test";
import { None, Ok, Some } from "ts-results-es";
import { adminService } from "./admin-service";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "./fakes";
import { modelService } from "./model-service";
import { roomService } from "./room-service";

const [ANN, BEN, EVE] = ["login-of-ann", "login-of-ben", "login-of-eve"];
const SHOP = "shopshopshopshopshop01";
const RESTRICTED = { kind: "roomRestricted" } as const;
const NO_LINK = { kind: "noInviteLink" } as const;
const minute = (m: number) => new Date(Date.UTC(2026, 11, 8, 10, m));

/** A service with the open Room "Pizza Shop", which nobody is invited to. Each new invite link has the next secret. */
async function setUp() {
    const modelers = new Map(
        [
            [ANN, Some("Ann")] as const,
            [BEN, Some("Ben")] as const,
            // Eve has not given a name yet.
            [EVE, None] as const,
        ].map(([id, name]) => [id, { id, name }]),
    );
    const db = fakeDatabase(() => minute(0), modelers);
    let [secrets, minutes, rooms] = [0, 0, 0];
    const changeProposer = fakeChangeProposer([
        Ok({ summary: "Set the Title", language: "en", changes: [{ op: "set_title", title: "Order" }] }),
    ]).proposer;
    const service = roomService({
        transactions: db.transactions,
        newRoomId: () => `shopshopshopshopshop0${++rooms}`,
        newInviteSecret: () => `secret${++secrets}`,
        now: () => minute(++minutes),
        changeProposer,
    });
    const models = modelService({
        transactions: db.transactions,
        changeProposer,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => "s1",
    });
    (await service.create("Pizza Shop")).unwrap();
    const secret = async () => (await service.access(SHOP, Some(ANN))).unwrap().inviteSecret;
    /** Who may enter now. */
    const mayEnter = async () => {
        const all = await Promise.all(
            [ANN, BEN, EVE].map(async (m) => [m, await service.admit(SHOP, Some(m))] as const),
        );
        return all.filter(([, admitted]) => admitted.isOk()).map(([m]) => m);
    };
    return {
        db,
        modelers,
        rooms: service,
        models,
        changeProposer,
        admin: adminService({ transactions: db.transactions }),
        secret,
        mayEnter,
    };
}

/** The Room restricted by Ann, with Ben invited too. */
async function restricted() {
    const set = await setUp();
    (await set.rooms.restrict(SHOP, ANN)).unwrap();
    const old = await set.secret();
    (await set.rooms.openInviteLink(old, Some(BEN))).unwrap();
    const numberOf = async (name: string, by = ANN) =>
        (await set.rooms.access(SHOP, Some(by))).unwrap().invited.find((i) => i.name.unwrapOr("") === name)?.number ??
        0;
    return { ...set, old, numberOf };
}

describe("a restricted Room", () => {
    test("lets in only invited Modelers, whoever restricted it being one", async () => {
        const { rooms, mayEnter } = await setUp();
        expect(await mayEnter()).toEqual([ANN, BEN, EVE]);
        expect((await rooms.admit(SHOP, None)).isOk()).toBe(true);
        (await rooms.restrict(SHOP, ANN)).unwrap();
        expect(await mayEnter()).toEqual([ANN]);
        expect((await rooms.admit(SHOP, None)).unwrapErr()).toEqual(RESTRICTED);
    });

    test("doesn't let in a Modeler who only visited it, and records no visit of who is refused", async () => {
        const { rooms, mayEnter } = await setUp();
        (await rooms.visit(SHOP, BEN)).unwrap();
        (await rooms.restrict(SHOP, ANN)).unwrap();
        (await rooms.rename(SHOP, "Secret Plans")).unwrap();
        expect(await mayEnter()).toEqual([ANN]);
        for (const login of [BEN, EVE]) expect((await rooms.visit(SHOP, login)).unwrapErr()).toEqual(RESTRICTED);
        expect((await rooms.visited(BEN)).unwrap()).toEqual([
            { entry: expect.any(String), name: "Pizza Shop", closed: false, wayBack: { kind: "needsInvite" } },
        ]);
        expect((await rooms.visited(EVE)).unwrap()).toEqual([]);
        (await rooms.visit(SHOP, ANN)).unwrap();
        expect((await rooms.visited(ANN)).unwrap()[0]).toMatchObject({
            name: "Secret Plans",
            wayBack: { kind: "room", room: SHOP },
        });
    });

    test("lets in whoever started it while logged in", async () => {
        const { rooms } = await setUp();
        const { room } = (await rooms.create("Bank", BEN)).unwrap();
        (await rooms.openInviteLink((await rooms.access(room, None)).unwrap().inviteSecret, Some(ANN))).unwrap();
        (await rooms.restrict(room, ANN)).unwrap();
        expect((await rooms.admit(room, Some(BEN))).isOk()).toBe(true);
    });

    test("still has the Statements processed that were waiting", async () => {
        const { db, rooms, models } = await setUp();
        const ref = (await rooms.newModel({ room: SHOP, wall: 1 })).unwrap();
        (await rooms.setApiKey(SHOP, None, "sk-ant-api03-key")).unwrap();
        (await models.dictate(ref, "the customer orders", "Eve")).unwrap();
        (await rooms.restrict(SHOP, ANN)).unwrap();
        (await models.processModel(ref)).unwrap();
        (await models.drawModel(ref, { lastAttempt: true })).unwrap();
        expect(db.model(ref)?.state.statements.map((s) => s.status)).toEqual(["done"]);
        expect(db.model(ref)?.state.model.title).toBe("Order");
    });

    test("keeps no API Key of a Modeler who was removed while Claude checked it, and its Statements go on", async () => {
        const { db, rooms, models, changeProposer, numberOf } = await restricted();
        const ref = (await rooms.newModel({ room: SHOP, wall: 1 })).unwrap();
        (await rooms.setApiKey(SHOP, Some(ANN), "sk-ant-api03-key")).unwrap();
        (await models.dictate(ref, "the customer orders", "Ben")).unwrap();
        const ben = await numberOf("Ben");
        changeProposer.checkApiKey = () =>
            rooms.removeInvited(SHOP, ANN, ben).mapErr((): never => expect.unreachable());
        expect((await rooms.setApiKey(SHOP, Some(BEN), "sk-ant-api03-bens")).unwrapErr()).toEqual(RESTRICTED);
        expect(db.apiKey(SHOP)?.key).toBe("sk-ant-api03-key");
        (await models.processModel(ref)).unwrap();
        expect(db.model(ref)?.state.statements.map((s) => s.status)).toEqual(["done"]);
    });

    test("is open again once an invited Modeler lifts the restriction, and the invitations stay", async () => {
        const { rooms, mayEnter } = await restricted();
        expect((await rooms.liftRestriction(SHOP, EVE)).unwrapErr()).toEqual(RESTRICTED);
        expect(await mayEnter()).toEqual([ANN, BEN]);
        (await rooms.liftRestriction(SHOP, BEN)).unwrap();
        expect(await mayEnter()).toEqual([ANN, BEN, EVE]);
        (await rooms.restrict(SHOP, EVE)).unwrap();
        expect(await mayEnter()).toEqual([ANN, BEN, EVE]);
    });

    test("can't be taken over by restricting it again", async () => {
        const { rooms, mayEnter } = await restricted();
        expect((await rooms.restrict(SHOP, EVE)).unwrapErr()).toEqual(RESTRICTED);
        expect(await mayEnter()).toEqual([ANN, BEN]);
    });

    test("isn't restricted by a login that is gone, so that somebody can still get in", async () => {
        const { rooms, modelers } = await setUp();
        modelers.delete(ANN);
        expect((await rooms.restrict(SHOP, ANN)).unwrapErr()).toEqual({ kind: "notLoggedIn" });
        expect((await rooms.admit(SHOP, None)).isOk()).toBe(true);
    });

    test("is opened by the Admin when nobody can get in any more, also while it is closed", async () => {
        const { rooms, admin } = await restricted();
        expect((await admin.room(1)).unwrap().room.restricted).toBe(true);
        (await admin.closeRoom(1, minute(1))).unwrap();
        (await admin.liftRestriction(1)).unwrap();
        (await admin.reopenRoom(1, minute(2))).unwrap();
        expect((await admin.room(1)).unwrap().room.restricted).toBe(false);
        expect((await rooms.admit(SHOP, None)).isOk()).toBe(true);
        expect((await admin.liftRestriction(9)).unwrapErr()).toEqual({ kind: "notFound" });
    });
});

describe("the invite link", () => {
    test("invites a logged-in Modeler, once, with the date of the first time", async () => {
        const { rooms, secret } = await setUp();
        const link = await secret();
        for (const login of [BEN, BEN]) {
            expect((await rooms.openInviteLink(link, Some(login))).unwrap()).toBe(SHOP);
        }
        const { invited } = (await rooms.access(SHOP, Some(BEN))).unwrap();
        expect(invited).toEqual([{ number: 1, name: Some("Ben"), at: minute(1), isYou: true }]);
    });

    test("leads into an open Room without a login too, and invites nobody", async () => {
        const { rooms, secret } = await setUp();
        expect((await rooms.openInviteLink(await secret(), None)).unwrap()).toBe(SHOP);
        expect((await rooms.access(SHOP, None)).unwrap().invited).toEqual([]);
    });

    test("of a restricted Room wants a login", async () => {
        const { rooms, old, modelers } = await restricted();
        expect((await rooms.openInviteLink(old, None)).unwrapErr()).toEqual(RESTRICTED);
        modelers.delete(EVE);
        expect((await rooms.openInviteLink(old, Some(EVE))).unwrapErr()).toEqual(RESTRICTED);
    });

    test("is replaced when the Room is restricted, but not again while it is restricted", async () => {
        const { rooms, secret } = await setUp();
        const old = await secret();
        (await rooms.openInviteLink(old, Some(BEN))).unwrap();
        expect((await rooms.restrict(SHOP, ANN)).unwrap()).toEqual({ isInviteLinkNew: true });
        expect((await rooms.openInviteLink(old, Some(EVE))).unwrapErr()).toEqual(NO_LINK);
        expect((await rooms.admit(SHOP, Some(BEN))).isOk()).toBe(true);
        const current = await secret();
        // Someone pressed it in a dialog that still showed the Room open. The new link may be on its way to others.
        expect((await rooms.restrict(SHOP, BEN)).unwrap()).toEqual({ isInviteLinkNew: false });
        expect(await secret()).toBe(current);
    });

    test("stops working when it is replaced, and whoever is invited stays so", async () => {
        const { rooms, old, secret, mayEnter } = await restricted();
        expect((await rooms.newInviteLink(SHOP, Some(EVE))).unwrapErr()).toEqual(RESTRICTED);
        expect((await rooms.newInviteLink(SHOP, None)).unwrapErr()).toEqual(RESTRICTED);
        expect(await secret()).toBe(old);
        (await rooms.newInviteLink(SHOP, Some(BEN))).unwrap();
        expect(await secret()).not.toBe(old);
        for (const login of [Some(EVE), Some(BEN), None]) {
            expect((await rooms.openInviteLink(old, login)).unwrapErr()).toEqual(NO_LINK);
        }
        expect(await mayEnter()).toEqual([ANN, BEN]);
        (await rooms.openInviteLink(await secret(), Some(EVE))).unwrap();
        expect(await mayEnter()).toEqual([ANN, BEN, EVE]);
    });

    test("of a closed Room lets nobody in, and that of an erased one is gone", async () => {
        const { rooms, admin, secret } = await setUp();
        const link = await secret();
        (await admin.closeRoom(1, minute(1))).unwrap();
        for (const login of [Some(ANN), None]) {
            expect((await rooms.openInviteLink(link, login)).unwrapErr().kind).toBe("roomClosed");
        }
        (await admin.eraseRoom(1, "Pizza Shop")).unwrap();
        for (const login of [Some(ANN), None]) {
            expect((await rooms.openInviteLink(link, login)).unwrapErr()).toEqual(NO_LINK);
        }
    });
});

describe("what the Room dialog shows of who may enter", () => {
    test("is who is invited, and which other visitors would lose access", async () => {
        const { rooms, secret } = await setUp();
        for (const login of [ANN, BEN, EVE]) (await rooms.visit(SHOP, login)).unwrap();
        (await rooms.openInviteLink(await secret(), Some(BEN))).unwrap();
        const { invited, wouldLoseAccess } = (await rooms.access(SHOP, Some(ANN))).unwrap();
        expect(invited.map((i) => [i.name, i.isYou])).toEqual([[Some("Ben"), false]]);
        // Ann isn't invited yet, but would be by restricting the Room.
        expect(wouldLoseAccess).toEqual([None]);
    });

    test("goes to nobody who may not enter", async () => {
        const { rooms } = await restricted();
        for (const login of [None, Some(EVE)]) {
            expect((await rooms.access(SHOP, login)).unwrapErr()).toEqual(RESTRICTED);
        }
    });
});

describe("removing an invited Modeler", () => {
    test("shuts them out, and replaces the invite link so that they can't come back", async () => {
        const { rooms, old, numberOf, mayEnter, secret } = await restricted();
        (await rooms.removeInvited(SHOP, BEN, await numberOf("Ann"))).unwrap();
        expect(await mayEnter()).toEqual([BEN]);
        expect((await rooms.openInviteLink(old, Some(ANN))).unwrapErr()).toEqual(NO_LINK);
        expect((await rooms.access(SHOP, Some(BEN))).unwrap().inviteSecret).not.toBe(old);
        expect((await rooms.access(SHOP, Some(ANN))).unwrapErr()).toEqual(RESTRICTED);
        await expect(secret()).rejects.toThrow();
    });

    test("is for invited Modelers only, for others than themselves, and only while the Room is restricted", async () => {
        const { rooms, old, numberOf, mayEnter, secret } = await restricted();
        const [ann, ben] = [await numberOf("Ann"), await numberOf("Ben")];
        expect((await rooms.removeInvited(SHOP, EVE, ann)).unwrapErr()).toEqual(RESTRICTED);
        expect((await rooms.removeInvited(SHOP, BEN, ben)).unwrapErr()).toEqual({
            kind: "notRemoved",
            reason: "yourself",
        });
        // Somebody else removed them already: there is nothing to do.
        (await rooms.removeInvited(SHOP, BEN, 99)).unwrap();
        expect([await mayEnter(), await secret()]).toEqual([[ANN, BEN], old]);
        (await rooms.liftRestriction(SHOP, ANN)).unwrap();
        expect((await rooms.removeInvited(SHOP, EVE, ann)).unwrapErr()).toEqual({
            kind: "notRemoved",
            reason: "roomIsOpen",
        });
    });
});
