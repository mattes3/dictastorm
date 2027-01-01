// The Rooms that Modelers visited, against a real database (#150), also by a read-only link (#160).

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { SQL } from "bun";
import { None, Ok, Some } from "ts-results-es";
import { newRoom } from "../../domain/room";
import { isVisitEntry } from "../../domain/visits";
import { migrate } from "./migrate";
import { invitationRepository, readOnlyLinkRepository, roomRepository, visitRepository } from "./repositories";
import { testDatabase } from "./test-database";

let sql: SQL;
let drop: () => Promise<void>;
beforeAll(async () => ({ sql, drop } = await testDatabase()));
afterAll(() => drop());

let count = 0;
async function aRoom(name: string) {
    const { room, walls, boundedContexts } = newRoom(`room${String(++count).padStart(18, "0")}`, name);
    await roomRepository(sql).create(room, walls, boundedContexts);
    return room;
}
async function aLogin() {
    const id = `login${++count}`;
    await sql`INSERT INTO logins (id, name, email, "emailVerified") VALUES (${id}, '', ${`${id}@example.org`}, true)`;
    return id;
}
const minute = (m: number) => new Date(Date.UTC(2026, 11, 8, 10, m));
const visited = async (login: string) => (await visitRepository(sql).ofLogin(login)).unwrap();
const names = async (login: string) => (await visited(login)).map((r) => r.name);

describe("the Rooms a Modeler visited", () => {
    test("are only their own, the one visited last first, each once with the name it had then", async () => {
        const [ann, ben, shop, bank] = [await aLogin(), await aLogin(), await aRoom("Pizza Shop"), await aRoom("Bank")];
        const visits = visitRepository(sql);
        await visits.record(shop, ann, minute(1));
        await visits.record(bank, ann, minute(2));
        await visits.record(bank, ben, minute(3));
        await roomRepository(sql).rename(shop.id, "Secret Plans");
        await roomRepository(sql).setClosedAt(bank.id, minute(4));
        expect(await visited(ann)).toEqual([
            { entry: expect.any(String), name: "Bank", closed: true, wayBack: { kind: "room", room: bank.id } },
            { entry: expect.any(String), name: "Pizza Shop", closed: false, wayBack: { kind: "room", room: shop.id } },
        ]);
        await visits.record({ id: shop.id, name: "Secret Plans" }, ann, minute(5));
        expect(await names(ann)).toEqual(["Secret Plans", "Bank"]);
        expect(await names(ben)).toEqual(["Bank"]);
    });

    test("can be forgotten one by one, for one Modeler", async () => {
        const [ann, ben, shop, bank] = [await aLogin(), await aLogin(), await aRoom("Pizza Shop"), await aRoom("Bank")];
        const visits = visitRepository(sql);
        for (const login of [ann, ben]) for (const room of [shop, bank]) await visits.record(room, login, minute(1));
        const entry = (await visited(ann)).find((r) => r.name === "Pizza Shop")!.entry;
        expect(isVisitEntry(entry)).toBe(true);
        await visits.forget(entry, ben);
        await visits.forget(entry, ann);
        expect(await names(ann)).toEqual(["Bank"]);
        expect((await names(ben)).sort()).toEqual(["Bank", "Pizza Shop"]);
    });

    test("go with an erased Room, and with a deleted Login", async () => {
        const [ann, ben, shop, bank] = [await aLogin(), await aLogin(), await aRoom("Pizza Shop"), await aRoom("Bank")];
        const visits = visitRepository(sql);
        for (const login of [ann, ben]) for (const room of [shop, bank]) await visits.record(room, login, minute(1));
        await roomRepository(sql).erase(shop.id);
        expect([await names(ann), await names(ben)]).toEqual([["Bank"], ["Bank"]]);
        await sql`DELETE FROM logins WHERE id = ${ann}`;
        expect([await names(ann), await names(ben)]).toEqual([[], ["Bank"]]);
    });

    test("aren't recorded for a Login that is deleted at the same moment, and nothing fails", async () => {
        const [ann, shop] = [await aLogin(), await aRoom("Pizza Shop")];
        const go = Promise.withResolvers<void>();
        const isDeleted = Promise.withResolvers<void>();
        const deleting = sql.begin(async (tx) => {
            await tx`DELETE FROM logins WHERE id = ${ann}`;
            isDeleted.resolve();
            await go.promise;
        });
        await isDeleted.promise;
        const recording = Ok.EMPTY.toAsyncResult().map(() => visitRepository(sql).record(shop, ann, minute(1))).promise;
        await Bun.sleep(100);
        go.resolve();
        await deleting;
        expect((await recording).isOk()).toBe(true);
        expect(await visited(ann)).toEqual([]);
    });
});

describe("the Rooms a Modeler read by a read-only link", () => {
    /** The Room "Pizza Shop" with the read-only link `secret`, which the Modeler used. */
    async function aRoomRead() {
        const [ben, shop] = [await aLogin(), await aRoom("Pizza Shop")];
        const secret = `secret${shop.id}`;
        await readOnlyLinkRepository(sql).setSecret(shop.id, secret);
        await visitRepository(sql).recordReading(shop, ben, secret, minute(1));
        const wayBack = async () => (await visited(ben)).map((r) => r.wayBack);
        return { ben, shop, secret, wayBack, visits: visitRepository(sql), links: readOnlyLinkRepository(sql) };
    }
    const losing = async (room: string) => (await invitationRepository(sql).visitorsNotInvited(room)).unwrap();

    test("lead back by that link only, until it is replaced or removed or they use the new one", async () => {
        const { ben, shop, secret, wayBack, visits, links } = await aRoomRead();
        expect(await wayBack()).toEqual([{ kind: "readOnlyLink", secret }]);
        await links.setSecret(shop.id, `new${secret}`);
        expect(await wayBack()).toEqual([{ kind: "readOnlyLinkGone" }]);
        await visits.recordReading({ id: shop.id, name: "Secret Plans" }, ben, `new${secret}`, minute(2));
        expect(await wayBack()).toEqual([{ kind: "readOnlyLink", secret: `new${secret}` }]);
        expect(await names(ben)).toEqual(["Secret Plans"]);
        await links.remove(shop.id);
        expect(await wayBack()).toEqual([{ kind: "readOnlyLinkGone" }]);
    });

    test("lead back into the Room once they entered it, also after they read it again", async () => {
        const { ben, shop, secret, wayBack, visits } = await aRoomRead();
        expect(await losing(shop.id)).toEqual([]);
        await visits.record(shop, ben, minute(2));
        expect(await wayBack()).toEqual([{ kind: "room", room: shop.id }]);
        await visits.recordReading(shop, ben, secret, minute(3));
        expect(await wayBack()).toEqual([{ kind: "room", room: shop.id }]);
        expect(await losing(shop.id)).toEqual([{ login: ben, name: None }]);
        await roomRepository(sql).setRestricted(shop.id, true);
        expect(await wayBack()).toEqual([{ kind: "readOnlyLink", secret }]);
        (await invitationRepository(sql).invite(shop.id, ben, minute(4))).unwrap();
        expect(await wayBack()).toEqual([{ kind: "room", room: shop.id }]);
    });

    test("go with an erased Room, and are not recorded for a Login that is gone", async () => {
        const { ben, shop, secret, visits } = await aRoomRead();
        await visits.recordReading(shop, "nobody", secret, minute(2));
        expect(await visited("nobody")).toEqual([]);
        await roomRepository(sql).erase(shop.id);
        expect(await visited(ben)).toEqual([]);
    });
});

test("visits from before read-only visits were recorded still lead back into the Room", async () => {
    const old = await testDatabase({ upTo: 15 });
    try {
        const { sql } = old;
        await sql`INSERT INTO rooms (id, name, next_wall, next_model, next_bounded_context, next_module)
                  VALUES ('r', 'Pizza Shop', 2, 1, 2, 1)`;
        await sql`INSERT INTO logins (id, name, email, "emailVerified") VALUES ('ann', 'Ann', 'ann@example.org', true)`;
        await sql`INSERT INTO visits (login, room, room_name, visited_at) VALUES ('ann', 'r', 'Pizza Shop', now())`;
        await migrate(sql);
        expect((await visitRepository(sql).ofLogin("ann")).unwrap()).toEqual([
            { entry: expect.any(String), name: "Pizza Shop", closed: false, wayBack: { kind: "room", room: "r" } },
        ]);
        expect((await invitationRepository(sql).visitorsNotInvited("r")).unwrap()).toEqual([
            { login: "ann", name: Some("Ann") },
        ]);
    } finally {
        await old.drop();
    }
});
