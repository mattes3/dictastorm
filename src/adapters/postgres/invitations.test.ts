// Who may enter a Room, against a real database (#151).

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { SQL } from "bun";
import { None, Ok, Some } from "ts-results-es";
import { fakeChangeProposer } from "../../application/fakes";
import type { EventBus, InTransaction } from "../../application/ports";
import { roomService } from "../../application/room-service";
import { isLinkSecret } from "../../domain/invitations";
import { migrate } from "./migrate";
import { invitationRepository, roomRepository } from "./repositories";
import { testDatabase } from "./test-database";
import { postgresTransactions } from "./transactions";

let sql: SQL;
let drop: () => Promise<void>;
beforeAll(async () => ({ sql, drop } = await testDatabase()));
afterAll(() => drop());

const minute = (m: number) => new Date(Date.UTC(2026, 11, 8, 10, m));
const RESTRICTED = { kind: "roomRestricted" } as const;
const NO_LINK = { kind: "noInviteLink" } as const;

let count = 0;
const transactions = () => postgresTransactions(sql, () => ({}) as EventBus);
const service = () =>
    roomService({
        transactions: transactions(),
        newRoomId: () => `room${String(++count).padStart(18, "0")}`,
        now: () => minute(++count % 60),
        changeProposer: fakeChangeProposer([]).proposer,
    });

async function aLogin(name = "") {
    const id = `login${++count}`;
    await sql`INSERT INTO logins (id, name, email, "emailVerified") VALUES (${id}, ${name}, ${`${id}@example.org`}, true)`;
    return id;
}

/** A Room restricted by Ann, to which Ben is invited too. */
async function restricted() {
    const rooms = service();
    const [ann, ben] = [await aLogin("Ann"), await aLogin("Ben")];
    const { room } = (await rooms.create("Pizza Shop", ann)).unwrap();
    const secret = async () => (await invitationRepository(sql).secretOf(room)).unwrap().unwrap();
    const first = await secret();
    (await rooms.openInviteLink(first, Some(ben))).unwrap();
    (await rooms.restrict(room, ann)).unwrap();
    const link = await secret();
    expect(link).not.toBe(first);
    const numberOf = async (name: string) =>
        (await invitationRepository(sql).invited(room)).unwrap().find((i) => i.name.unwrapOr("") === name)?.number ?? 0;
    const mayEnter = async (login: string) => (await rooms.admit(room, Some(login))).isOk();
    return { rooms, room, ann, ben, link, secret, numberOf, mayEnter };
}

/**
 * Lets `later` start while `first` is still open in a transaction of another process, and gives what `later` answers
 * once `first` is done.
 */
async function during<T>(first: (tx: InTransaction) => Promise<unknown>, later: () => PromiseLike<T>): Promise<T> {
    const isDone = Promise.withResolvers<void>();
    const go = Promise.withResolvers<void>();
    const open = transactions().run((tx) =>
        Ok.EMPTY.toAsyncResult().map(async () => {
            await first(tx);
            isDone.resolve();
            await go.promise;
        }),
    ).promise;
    await Promise.race([isDone.promise, open]);
    let hasAnswered = false;
    const answer = Promise.resolve(later()).then((value) => {
        hasAnswered = true;
        return value;
    });
    await Bun.sleep(100);
    expect(hasAnswered).toBe(false);
    go.resolve();
    await open;
    return answer;
}

test("a Room from before gets an invite link of its own, stays open, and nobody is invited", async () => {
    const old = await testDatabase({ upTo: 13 });
    try {
        for (const id of ["a", "b"]) {
            await old.sql`INSERT INTO rooms (id, name, next_wall, next_model, next_bounded_context, next_module)
                          VALUES (${id}, 'Old Room', 2, 1, 2, 1)`;
        }
        await migrate(old.sql);
        const repo = invitationRepository(old.sql);
        const secrets = await Promise.all(["a", "b"].map(async (r) => (await repo.secretOf(r)).unwrap().unwrap()));
        expect(new Set(secrets).size).toBe(2);
        for (const secret of secrets) expect([secret, isLinkSecret(secret)]).toEqual([secret, true]);
        expect((await repo.roomOf(secrets[1]!)).unwrap()).toEqual(Some("b"));
        expect((await repo.invited("a")).unwrap()).toEqual([]);
        expect((await roomRepository(old.sql).find("a")).unwrap().unwrap().restricted).toBe(false);
    } finally {
        await old.drop();
    }
});

describe("who is invited", () => {
    test("is listed by name with the first date, and lets in only them", async () => {
        const { rooms, room, ann, ben, link, mayEnter } = await restricted();
        const nameless = await aLogin();
        (await rooms.openInviteLink(link, Some(nameless))).unwrap();
        const before = (await rooms.access(room, Some(ann))).unwrap().invited;
        (await rooms.openInviteLink(link, Some(ben))).unwrap();
        const { invited } = (await rooms.access(room, Some(ann))).unwrap();
        expect(invited).toEqual(before);
        expect(invited.map((i) => [i.name, i.isYou])).toEqual([
            [Some("Ann"), true],
            [Some("Ben"), false],
            [None, false],
        ]);
        const eve = await aLogin("Eve");
        expect([await mayEnter(ann), await mayEnter(nameless), await mayEnter(eve)]).toEqual([true, true, false]);
        expect((await rooms.admit(room, None)).unwrapErr()).toEqual(RESTRICTED);
    });

    test("doesn't include visitors, whose list marks the Room", async () => {
        const { rooms, room, ann } = await restricted();
        const eve = await aLogin("Eve");
        (await rooms.liftRestriction(room, ann)).unwrap();
        for (const login of [ann, eve]) (await rooms.visit(room, login)).unwrap();
        expect((await rooms.access(room, Some(ann))).unwrap().wouldLoseAccess).toEqual([Some("Eve")]);
        (await rooms.restrict(room, ann)).unwrap();
        expect((await rooms.visit(room, eve)).unwrapErr()).toEqual(RESTRICTED);
        const marks = async (login: string) => (await rooms.visited(login)).unwrap().map((r) => r.wayBack.kind);
        expect([await marks(ann), await marks(eve)]).toEqual([["room"], ["needsInvite"]]);
    });

    test("goes with an erased Room and with a deleted Login", async () => {
        const { rooms, room, ann, ben, link, mayEnter } = await restricted();
        await sql`DELETE FROM logins WHERE id = ${ben}`;
        expect((await rooms.access(room, Some(ann))).unwrap().invited.map((i) => i.name)).toEqual([Some("Ann")]);
        expect(await mayEnter(ben)).toBe(false);
        await roomRepository(sql).erase(room);
        expect((await invitationRepository(sql).roomOf(link)).unwrap()).toEqual(None);
        expect((await invitationRepository(sql).isInvited(room, ann)).unwrap()).toBe(false);
    });
});

describe("at the same moment", () => {
    test("whoever is removed doesn't come back through the link that is being replaced", async () => {
        const { rooms, room, ben, link, numberOf, mayEnter } = await restricted();
        const number = await numberOf("Ben");
        const opened = await during(
            async (tx) => {
                await tx.rooms.takeTurn(room);
                await tx.invitations.remove(room, number);
                await tx.invitations.setSecret(room, "new-secret-new-secret0");
            },
            () => rooms.openInviteLink(link, Some(ben)),
        );
        expect(opened.unwrapErr()).toEqual(NO_LINK);
        expect(await mayEnter(ben)).toBe(false);
    });

    test("whoever was removed can't lift the restriction, remove others, or get the new link", async () => {
        const { rooms, room, ben, secret, numberOf, mayEnter } = await restricted();
        const [ann, number] = [await numberOf("Ann"), await numberOf("Ben")];
        const removeBen = async (tx: InTransaction) => {
            await tx.rooms.takeTurn(room);
            await tx.invitations.remove(room, number);
        };
        const link = await secret();
        expect((await during(removeBen, () => rooms.liftRestriction(room, ben))).unwrapErr()).toEqual(RESTRICTED);
        expect((await during(removeBen, () => rooms.removeInvited(room, ben, ann))).unwrapErr()).toEqual(RESTRICTED);
        expect((await during(removeBen, () => rooms.newInviteLink(room, Some(ben)))).unwrapErr()).toEqual(RESTRICTED);
        expect((await rooms.access(room, Some(ben))).unwrapErr()).toEqual(RESTRICTED);
        expect([await secret(), await mayEnter(ben)]).toEqual([link, false]);
    });

    test("two Modelers who remove each other don't leave the Room without anyone", async () => {
        const { room, ann, ben, numberOf, mayEnter } = await restricted();
        const [numberOfAnn, numberOfBen] = [await numberOf("Ann"), await numberOf("Ben")];
        const results = await Promise.all([
            service().removeInvited(room, ann, numberOfBen).promise,
            service().removeInvited(room, ben, numberOfAnn).promise,
        ]);
        expect(results.filter((r) => r.isOk())).toHaveLength(1);
        expect([await mayEnter(ann), await mayEnter(ben)].filter(Boolean)).toHaveLength(1);
    });

    test("a stranger can't restrict a Room that somebody else is restricting", async () => {
        const rooms = service();
        const [ann, eve] = [await aLogin("Ann"), await aLogin("Eve")];
        const { room } = (await rooms.create("Bank", ann)).unwrap();
        const result = await during(
            async (tx) => {
                await tx.rooms.takeTurn(room);
                await tx.rooms.setRestricted(room, true);
            },
            () => rooms.restrict(room, eve),
        );
        expect(result.unwrapErr()).toEqual(RESTRICTED);
    });

    test("a Login that is being deleted neither restricts a Room nor is invited", async () => {
        const rooms = service();
        const { room } = (await rooms.create("Bank")).unwrap();
        for (const act of ["restrict", "open"] as const) {
            const eve = await aLogin("Eve");
            const secret = (await rooms.access(room, None)).unwrap().inviteSecret;
            const go = Promise.withResolvers<void>();
            const isDeleted = Promise.withResolvers<void>();
            const deleting = sql.begin(async (tx) => {
                await tx`DELETE FROM logins WHERE id = ${eve}`;
                isDeleted.resolve();
                await go.promise;
            });
            await isDeleted.promise;
            const acting =
                act === "restrict"
                    ? rooms.restrict(room, eve).promise.then((r) => expect(r.unwrapErr().kind).toBe("notLoggedIn"))
                    : rooms.openInviteLink(secret, Some(eve)).promise.then((r) => expect(r.isOk()).toBe(true));
            await Bun.sleep(100);
            go.resolve();
            await deleting;
            await acting;
            const access = (await rooms.access(room, None)).unwrap();
            expect([access.isRestricted, access.invited]).toEqual([false, []]);
        }
    });
});
