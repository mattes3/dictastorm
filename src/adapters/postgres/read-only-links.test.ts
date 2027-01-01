// The read-only link of a Room, against a real database (#159).

import { afterAll, beforeAll, expect, test } from "bun:test";
import type { SQL } from "bun";
import { None, Ok, Some } from "ts-results-es";
import { fakeChangeProposer } from "../../application/fakes";
import type { EventBus } from "../../application/ports";
import { roomService } from "../../application/room-service";
import { isLinkSecret } from "../../domain/invitations";
import { roomRepository } from "./repositories";
import { testDatabase } from "./test-database";
import { postgresTransactions } from "./transactions";

let sql: SQL;
let drop: () => Promise<void>;
beforeAll(async () => ({ sql, drop } = await testDatabase()));
afterAll(() => drop());

const NO_LINK = { kind: "noReadOnlyLink" } as const;
let count = 0;
const transactions = () => postgresTransactions(sql, () => ({}) as EventBus);
const service = () =>
    roomService({
        transactions: transactions(),
        newRoomId: () => `room${String(++count).padStart(18, "0")}`,
        changeProposer: fakeChangeProposer([]).proposer,
    });

/** A new Room, and how to find its read-only link. */
async function aRoom() {
    const rooms = service();
    const { room } = (await rooms.create("Pizza Shop")).unwrap();
    return { rooms, room, secret: async () => (await rooms.access(room, None)).unwrap().readOnlySecret };
}

test("a Room has no read-only link until one is created, which leads to this Room only", async () => {
    const { rooms, room, secret } = await aRoom();
    const other = await aRoom();
    expect(await secret()).toEqual(None);
    for (const id of [room, other.room]) (await rooms.createReadOnlyLink(id, None)).unwrap();
    const link = (await secret()).unwrap();
    expect(isLinkSecret(link)).toBe(true);
    expect((await rooms.openReadOnlyLink(link)).unwrap().id).toBe(room);
    expect(await other.secret()).not.toEqual(Some(link));
});

test("a read-only link that was replaced or removed, or whose Room is erased, leads nowhere", async () => {
    const { rooms, room, secret } = await aRoom();
    (await rooms.createReadOnlyLink(room, None)).unwrap();
    const first = (await secret()).unwrap();
    (await rooms.replaceReadOnlyLink(room, None)).unwrap();
    const second = (await secret()).unwrap();
    expect((await rooms.openReadOnlyLink(first)).unwrapErr()).toEqual(NO_LINK);
    (await rooms.removeReadOnlyLink(room, None)).unwrap();
    expect((await rooms.openReadOnlyLink(second)).unwrapErr()).toEqual(NO_LINK);
    (await rooms.createReadOnlyLink(room, None)).unwrap();
    const third = (await secret()).unwrap();
    await roomRepository(sql).erase(room);
    expect((await rooms.openReadOnlyLink(third)).unwrapErr()).toEqual(NO_LINK);
});

test("of two Modelers who create one at the same moment, both get the same", async () => {
    const { room, secret } = await aRoom();
    const created = await Promise.all([1, 2].map(() => service().createReadOnlyLink(room, None).promise));
    expect(created.every((r) => r.isOk())).toBe(true);
    const link = await secret();
    (await service().createReadOnlyLink(room, None)).unwrap();
    expect(await secret()).toEqual(link);
});

test("a stranger creates none in a Room that is being restricted at the same moment", async () => {
    const { rooms, room } = await aRoom();
    const isRestricted = Promise.withResolvers<void>();
    const go = Promise.withResolvers<void>();
    const restricting = transactions().run((tx) =>
        Ok.EMPTY.toAsyncResult().map(async () => {
            await tx.rooms.takeTurn(room);
            await tx.rooms.setRestricted(room, true);
            isRestricted.resolve();
            await go.promise;
        }),
    ).promise;
    await isRestricted.promise;
    const creating = rooms.createReadOnlyLink(room, None).promise;
    await Bun.sleep(100);
    go.resolve();
    await restricting;
    expect((await creating).unwrapErr()).toEqual({ kind: "roomRestricted" });
});
