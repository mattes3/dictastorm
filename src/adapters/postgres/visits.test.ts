// The Rooms that Modelers visited, against a real database (#150).

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { SQL } from "bun";
import { Ok } from "ts-results-es";
import { newRoom } from "../../domain/room";
import { roomRepository, visitRepository } from "./repositories";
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
        await visits.record(ann, shop, minute(1));
        await visits.record(ann, bank, minute(2));
        await visits.record(ben, bank, minute(3));
        await roomRepository(sql).rename(shop.id, "Secret Plans");
        await roomRepository(sql).setClosedAt(bank.id, minute(4));
        expect(await visited(ann)).toEqual([
            { room: bank.id, name: "Bank", closed: true, needsInvite: false },
            { room: shop.id, name: "Pizza Shop", closed: false, needsInvite: false },
        ]);
        await visits.record(ann, { id: shop.id, name: "Secret Plans" }, minute(5));
        expect(await names(ann)).toEqual(["Secret Plans", "Bank"]);
        expect(await names(ben)).toEqual(["Bank"]);
    });

    test("can be forgotten one by one, for one Modeler", async () => {
        const [ann, ben, shop, bank] = [await aLogin(), await aLogin(), await aRoom("Pizza Shop"), await aRoom("Bank")];
        const visits = visitRepository(sql);
        for (const login of [ann, ben]) for (const room of [shop, bank]) await visits.record(login, room, minute(1));
        await visits.forget(ann, shop.id);
        expect(await names(ann)).toEqual(["Bank"]);
        expect((await names(ben)).sort()).toEqual(["Bank", "Pizza Shop"]);
    });

    test("go with an erased Room, and with a deleted Login", async () => {
        const [ann, ben, shop, bank] = [await aLogin(), await aLogin(), await aRoom("Pizza Shop"), await aRoom("Bank")];
        const visits = visitRepository(sql);
        for (const login of [ann, ben]) for (const room of [shop, bank]) await visits.record(login, room, minute(1));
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
        const recording = Ok.EMPTY.toAsyncResult().map(() => visitRepository(sql).record(ann, shop, minute(1))).promise;
        await Bun.sleep(100);
        go.resolve();
        await deleting;
        expect((await recording).isOk()).toBe(true);
        expect(await visited(ann)).toEqual([]);
    });
});
