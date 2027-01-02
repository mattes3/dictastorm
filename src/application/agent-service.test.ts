// Adding, listing and removing the agents of a Room, and which of them may enter (#172).

import { describe, expect, test } from "bun:test";
import { None, Ok, type Option, Some } from "ts-results-es";
import { adminService } from "./admin-service";
import { agentService } from "./agent-service";
import { fakeChangeProposer, fakeDatabase } from "./fakes";
import { roomService } from "./room-service";

const [ANN, BEN, EVE] = ["login-of-ann", "login-of-ben", "login-of-eve"];
const SHOP = "shopshopshopshopshop01";
const BANK = "bankbankbankbankbank02";
const KEY = (agent: string) => `key of ${agent}`;

/** The open Rooms "Pizza Shop" and "Bank". Each connected agent proves itself with its `KEY`. */
async function setUp() {
    const modelers = new Map([ANN, BEN, EVE].map((id) => [id, { id, name: None as Option<string> }]));
    const db = fakeDatabase(undefined, modelers);
    const ids = [SHOP, BANK];
    const rooms = roomService({
        transactions: db.transactions,
        newRoomId: () => ids.shift() ?? "",
        changeProposer: fakeChangeProposer([]).proposer,
    });
    let count = 0;
    const agents = agentService({
        transactions: db.transactions,
        connections: { isOf: (agent, credentials) => Ok(credentials === KEY(agent)).toAsyncResult() },
        newAgentId: () => `agent${++count}`,
    });
    (await rooms.create("Pizza Shop")).unwrap();
    (await rooms.create("Bank")).unwrap();
    const connected = async (login: string, name: string, room = SHOP) => {
        const id = (await agents.add(room, Some(login), name)).unwrap();
        db.connect(id);
        return id;
    };
    const names = async (room = SHOP) => (await agents.inRoom(room, None)).unwrap().map((a) => a.name);
    /** Why the agent is refused at its next call, or null. */
    const refusal = async (id: string) => {
        const checked = await agents.check(id, KEY(id));
        return checked.isErr() ? checked.error.kind : null;
    };
    const invite = async (login: string) => {
        const { inviteSecret } = (await rooms.access(SHOP, Some(ANN))).unwrap();
        (await rooms.openInviteLink(inviteSecret, Some(login))).unwrap();
    };
    const admin = adminService({ transactions: db.transactions });
    return { db, modelers, rooms, agents, admin, connected, names, refusal, invite };
}

describe("adding an agent", () => {
    test("needs a login", async () => {
        const { agents, names } = await setUp();
        expect((await agents.add(SHOP, None, "Anna's laptop")).unwrapErr()).toEqual({ kind: "notLoggedIn" });
        expect((await agents.add(SHOP, Some("gone"), "Anna's laptop")).unwrapErr()).toEqual({ kind: "notLoggedIn" });
        expect(await names()).toEqual([]);
    });

    test("lists it for everyone, as not connected yet, and as theirs only for its Modeler", async () => {
        const { agents, connected } = await setUp();
        await connected(ANN, "Anna's laptop");
        await agents.add(SHOP, Some(ANN), " Anna's desktop ");
        const [laptop, desktop] = [
            { id: "agent1", name: "Anna's laptop", isConnected: true },
            { id: "agent2", name: "Anna's desktop", isConnected: false },
        ];
        for (const [who, isYours] of [[Some(ANN), true] as const, [Some(BEN), false] as const, [None, false] as const])
            expect((await agents.inRoom(SHOP, who)).unwrap()).toEqual([
                { ...laptop, isYours },
                { ...desktop, isYours },
            ]);
    });

    test("refuses a name that another agent of the Room has, until that one is removed", async () => {
        const { agents, connected } = await setUp();
        const id = await connected(ANN, "Claude");
        const again = () => agents.add(SHOP, Some(BEN), "claude");
        expect((await again()).unwrapErr()).toEqual({ kind: "invalidAgentName", reason: "taken" });
        expect((await agents.add(BANK, Some(BEN), "claude")).isOk()).toBe(true);
        (await agents.remove(SHOP, None, id)).unwrap();
        expect((await again()).isOk()).toBe(true);
    });

    test("is refused to whoever may not enter the Room", async () => {
        const { agents, rooms } = await setUp();
        (await rooms.restrict(SHOP, ANN)).unwrap();
        expect((await agents.add(SHOP, Some(EVE), "Eve's")).unwrapErr().kind).toBe("roomRestricted");
    });
});

describe("allowing an agent", () => {
    test("is for the Modeler who added it, and nobody else learns a name", async () => {
        const { agents, connected } = await setUp();
        const id = await connected(ANN, "Anna's laptop");
        const { agent, roomName } = (await agents.toAllow(id, ANN)).unwrap();
        expect([agent.name, agent.isConnected, roomName]).toEqual(["Anna's laptop", true, "Pizza Shop"]);
        expect((await agents.toAllow(id, BEN)).unwrapErr()).toEqual({ kind: "notYourAgent" });
        expect((await agents.toAllow("agent9", ANN)).unwrapErr()).toEqual({ kind: "noAgent" });
    });
});

describe("a call of an agent", () => {
    test("needs the credentials of this agent", async () => {
        const { agents, connected } = await setUp();
        const [laptop, desktop] = [await connected(ANN, "Anna's laptop"), await connected(ANN, "Anna's desktop")];
        expect((await agents.check(laptop, KEY(laptop))).unwrap().room).toBe(SHOP);
        expect((await agents.check(laptop, KEY(desktop))).unwrapErr()).toEqual({ kind: "notConnected" });
        expect((await agents.check("agent9", KEY(laptop))).unwrapErr()).toEqual({ kind: "noAgent" });
    });

    test("is refused once it was removed, which anybody in the Room may do, and the others go on", async () => {
        const { agents, connected, refusal } = await setUp();
        const [anns, bens] = [await connected(ANN, "Anna's"), await connected(BEN, "Ben's")];
        (await agents.remove(BANK, None, anns)).unwrap();
        expect(await refusal(anns)).toBeNull();
        (await agents.remove(SHOP, None, anns)).unwrap();
        expect(await refusal(anns)).toBe("noAgent");
        expect(await refusal(bens)).toBeNull();
    });

    test("is refused while the Room is closed", async () => {
        const { admin, connected, refusal } = await setUp();
        const id = await connected(ANN, "Anna's");
        (await admin.closeRoom(1, new Date())).unwrap();
        expect(await refusal(id)).toBe("roomClosed");
        (await admin.reopenRoom(1, new Date())).unwrap();
        expect(await refusal(id)).toBeNull();
    });
});

describe("a change that an agent makes", () => {
    test("is checked in its own transaction: the agent is still there, and may enter the Room", async () => {
        const { db, rooms, agents, admin, connected } = await setUp();
        const [anns, eves] = [await connected(ANN, "Anna's"), await connected(EVE, "Eve's")];
        const [anna, eve] = [
            (await agents.check(anns, KEY(anns))).unwrap(),
            (await agents.check(eves, KEY(eves))).unwrap(),
        ];
        const refusal = async (agent: typeof anna) => {
            const entered = await db.transactions.run((tx) => agents.mayEnter(agent)(tx));
            return entered.isErr() ? entered.error.kind : null;
        };
        expect([await refusal(anna), await refusal(eve)]).toEqual([null, null]);
        (await rooms.restrict(SHOP, ANN)).unwrap();
        expect([await refusal(anna), await refusal(eve)]).toEqual([null, "noAgent"]);
        (await admin.closeRoom(1, new Date())).unwrap();
        expect(await refusal(anna)).toBe("roomClosed");
    });
});

describe("an agent may enter only as long as its Modeler may", () => {
    test("restricting the Room removes the agents of Modelers who aren't invited", async () => {
        const { rooms, connected, names, refusal, invite } = await setUp();
        await connected(ANN, "Anna's");
        await connected(BEN, "Ben's");
        const eves = await connected(EVE, "Eve's");
        await connected(EVE, "Eve's in the Bank", BANK);
        await invite(BEN);
        (await rooms.restrict(SHOP, ANN)).unwrap();
        expect(await names()).toEqual(["Anna's", "Ben's"]);
        expect(await names(BANK)).toEqual(["Eve's in the Bank"]);
        expect(await refusal(eves)).toBe("noAgent");
    });

    test("removing an invited Modeler removes their agents, and only those", async () => {
        const { rooms, connected, names, invite } = await setUp();
        await connected(ANN, "Anna's");
        await connected(BEN, "Ben's laptop");
        await connected(BEN, "Ben's desktop");
        await invite(BEN);
        (await rooms.restrict(SHOP, ANN)).unwrap();
        const { invited } = (await rooms.access(SHOP, Some(ANN))).unwrap();
        (await rooms.removeInvited(SHOP, ANN, invited.find((i) => !i.isYou)!.number)).unwrap();
        expect(await names()).toEqual(["Anna's"]);
    });

    test("deleting a login removes the agents of that login", async () => {
        const { modelers, connected, names, refusal } = await setUp();
        const id = await connected(ANN, "Anna's");
        await connected(BEN, "Ben's");
        modelers.delete(ANN);
        expect(await names()).toEqual(["Ben's"]);
        expect(await refusal(id)).toBe("noAgent");
    });
});
