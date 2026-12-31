// Closing, reopening and erasing a Room, against a real database (#115).

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { SQL } from "bun";
import { None, Ok, Some } from "ts-results-es";
import { adminService } from "../../application/admin-service";
import type { EventBus, InTransaction } from "../../application/ports";
import { emptyModel } from "../../domain/model";
import type { ModelRef } from "../../domain/repositories";
import { newRoom } from "../../domain/room";
import { emptyState, submit } from "../../domain/state";
import { migrate } from "./migrate";
import {
    apiKeyRepository,
    drawingRepository,
    invitationRepository,
    modelRepository,
    modelsInOpenRooms,
    modelsWithWork,
    roomOverviewRepository,
    roomRepository,
    visitRepository,
} from "./repositories";
import { testDatabase } from "./test-database";
import { postgresTransactions } from "./transactions";

let sql: SQL;
let drop: () => Promise<void>;
beforeAll(async () => {
    ({ sql, drop } = await testDatabase());
    await sql`INSERT INTO logins (id, name, email, "emailVerified") VALUES ('ann', 'Ann', 'ann@example.org', true)`;
});
afterAll(() => drop());

const quiet = async () => {};
const eventBus: EventBus = {
    fireStatementDictated: quiet,
    fireStatementRetried: quiet,
    fireStatementRemoved: quiet,
    fireModelChanged: quiet,
    fireOriginalChanged: quiet,
    fireRoomReopened: quiet,
    forgetRoom: quiet,
};
const CLOSED_AT = new Date(Date.UTC(2026, 11, 8, 10));

let rooms = 0;
/** A new Room that a Modeler visited and is invited to, with an invite link, an API Key, a second Wall, and on it Model 1 with a Statement that waits and a drawing. */
async function aRoom(): Promise<ModelRef & { number: number }> {
    const id = `room${String(++rooms).padStart(18, "0")}`;
    const { room, walls, boundedContexts } = newRoom(id, "Pizza Shop");
    const repo = roomRepository(sql);
    await repo.create(room, walls, boundedContexts);
    (await repo.createWall({ room: id, wall: 2 }, { name: "Ideas", position: 2, order: "alphabetic" })).unwrap();
    await apiKeyRepository(sql).set(id, { key: "sk-test", hint: "sk-t…" }, CLOSED_AT);
    const ref = { room: id, model: await repo.takeModelNumber(id) };
    await modelRepository(sql).create(
        ref,
        { wall: 2, boundedContext: 1 },
        submit(emptyState(), { id: "a", text: "a", modeler: "Ann" }),
    );
    await drawingRepository(sql).save(ref, "time", 1, { svg: "<svg/>", hash: "h" });
    await visitRepository(sql).record("ann", room, CLOSED_AT);
    await invitationRepository(sql).setSecret(id, `secret-${id}`);
    (await invitationRepository(sql).invite("ann", id, CLOSED_AT)).unwrap();
    const [row] = await sql`SELECT admin_number AS number FROM rooms WHERE id = ${id}`;
    return { ...ref, number: row.number };
}

const transactions = () => postgresTransactions(sql, () => eventBus);
const admin = () => adminService({ transactions: transactions() });

/** In how many rows of each table the Room's ID occurs, whatever the column; tables without it are left out. */
async function tracesOf(room: string): Promise<Record<string, number>> {
    const tables: { name: string }[] = await sql`
        SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'`;
    const counts = await Promise.all(
        tables.map(async ({ name }) => {
            const [row] = await sql`SELECT count(*)::int AS n FROM ${sql(name)} t WHERE t::text LIKE ${`%${room}%`}`;
            return [name, row.n as number] as const;
        }),
    );
    return Object.fromEntries(counts.filter(([, n]) => n > 0));
}

/** Runs `work` in a transaction that stays open until `end` is called. */
async function begun(work: (tx: InTransaction) => Promise<unknown>) {
    const isDone = Promise.withResolvers<void>();
    const go = Promise.withResolvers<void>();
    const ended = transactions().run((tx) =>
        Ok.EMPTY.toAsyncResult().map(async () => {
            await work(tx);
            isDone.resolve();
            await go.promise;
        }),
    ).promise;
    await Promise.race([isDone.promise, ended]);
    return {
        end: () => {
            go.resolve();
            return ended;
        },
    };
}

/** Whether `work`, in a transaction of its own, has to wait for the one that did `first`. */
async function waitsFor(first: (tx: InTransaction) => Promise<unknown>, work: (tx: InTransaction) => Promise<unknown>) {
    const open = await begun(first);
    let isDone = false;
    const second = transactions().run((tx) =>
        Ok.EMPTY.toAsyncResult().map(async () => {
            await work(tx);
            isDone = true;
        }),
    ).promise;
    await Bun.sleep(100);
    const waited = !isDone;
    await open.end();
    await second;
    return waited;
}

describe("the migration for closing Rooms", () => {
    test("leaves Rooms open, failed Statements as they are and state.json moved, also once its Room is erased", async () => {
        const old = await testDatabase({ upTo: 8 });
        try {
            const { sql } = old;
            await sql`INSERT INTO rooms (id, name, next_wall, next_model) VALUES ('r', 'First Room Ever', 2, 2)`;
            await sql`INSERT INTO walls (room, number, name, position) VALUES ('r', 1, 'default', 1)`;
            await sql`INSERT INTO models (room, number, wall, position, model, version)
                      VALUES ('r', 1, 1, 1, ${emptyModel()}, 1)`;
            await sql`INSERT INTO statements (room, model, id, position, text, modeler, status, failure)
                      VALUES ('r', 1, 'a', 0, 'x', 'Ann', 'failed', 'claudeBusy')`;
            await sql`INSERT INTO state_file_moved (room) VALUES ('r')`;

            await migrate(sql);

            const repo = roomRepository(sql);
            expect((await repo.find("r")).unwrap().unwrap().closedAt).toBeNull();
            expect((await repo.stateFileMovedTo()).unwrap()).toEqual(Some({ room: "r" }));
            const stored = (await modelRepository(sql).find({ room: "r", model: 1 })).unwrap().unwrap();
            expect(stored.state.statements[0]?.failure).toBe("claudeBusy");

            await repo.erase("r");
            expect((await repo.stateFileMovedTo()).unwrap()).toEqual(Some({ room: null }));
        } finally {
            await old.drop();
        }
    });
});

describe("a closed Room", () => {
    test("says since when, has no API Key, and keeps the Statement that Claude worked on as failed", async () => {
        const { number, ...ref } = await aRoom();
        const found = (await modelRepository(sql).find(ref)).unwrap().unwrap();
        const processing = found.state.statements.map((s) => ({ ...s, status: "processing" as const }));
        (await modelRepository(sql).save(ref, { ...found.state, statements: processing }, 1)).unwrap();

        expect((await admin().closeRoom(number, CLOSED_AT)).unwrap()).toBe(true);

        expect((await roomRepository(sql).find(ref.room)).unwrap().unwrap()).toMatchObject({
            closedAt: CLOSED_AT,
            apiKey: { hint: null },
        });
        expect((await apiKeyRepository(sql).find(ref.room)).unwrap()).toBe(None);
        const { statements } = (await modelRepository(sql).find(ref)).unwrap().unwrap().state;
        expect(statements).toMatchObject([{ text: "a", status: "failed", failure: "roomClosed", since: CLOSED_AT }]);
        const overview = (await roomOverviewRepository(sql).room(number)).unwrap().unwrap();
        expect(overview).toMatchObject({ closedAt: CLOSED_AT, wallCount: 2, modelCount: 1, statementCount: 1 });
    });

    test("gets no job when Dictastorm starts, until it is reopened", async () => {
        const { number, ...ref } = await aRoom();
        (await admin().closeRoom(number, CLOSED_AT)).unwrap();
        expect(await modelsWithWork(sql)).not.toContainEqual(ref);
        expect(await modelsInOpenRooms(sql)).not.toContainEqual(ref);
        (await admin().reopenRoom(number, CLOSED_AT)).unwrap();
        expect(await modelsWithWork(sql)).toContainEqual(ref);
        expect(await modelsInOpenRooms(sql)).toContainEqual(ref);
    });

    test("is due for erasing by the time it was closed at, the one closed first coming first", async () => {
        const [later, first, open] = [await aRoom(), await aRoom(), await aRoom()];
        const minute = (m: number) => new Date(Date.UTC(2026, 10, 1, 10, m));
        (await admin().closeRoom(later.number, minute(2))).unwrap();
        (await admin().closeRoom(first.number, minute(1))).unwrap();
        const closedBy = async (at: Date) => (await roomRepository(sql).closedBy(at)).unwrap();
        expect(await closedBy(minute(2))).toEqual([first.number, later.number]);
        expect(await closedBy(new Date(minute(2).getTime() - 1))).toEqual([first.number]);
        expect(await closedBy(new Date())).not.toContain(open.number);
    });
});

describe("holding a Room, to close or erase it", () => {
    test("waits for whoever entered it or has a turn, and they wait for it", async () => {
        const { room } = await aRoom();
        const enter = ({ rooms }: InTransaction) => rooms.enter(room).promise;
        const takeTurn = ({ rooms }: InTransaction) => rooms.takeTurn(room);
        const hold = ({ rooms }: InTransaction) => rooms.hold(room);
        expect(await waitsFor(enter, hold)).toBe(true);
        expect(await waitsFor(takeTurn, hold)).toBe(true);
        expect(await waitsFor(hold, enter)).toBe(true);
        expect(await waitsFor(hold, takeTurn)).toBe(true);
        // A Statement can still be dictated while another transaction has its turn.
        expect(await waitsFor(takeTurn, enter)).toBe(false);
        expect(await waitsFor(enter, takeTurn)).toBe(false);
    });

    test("shows whoever waited to enter that it is closed", async () => {
        const { room } = await aRoom();
        const closing = await begun(async ({ rooms }) => {
            await rooms.hold(room);
            await rooms.setClosedAt(room, CLOSED_AT);
        });
        const entering = transactions().run(({ rooms }) => rooms.enter(room)).promise;
        await Bun.sleep(100);
        (await closing.end()).unwrap();
        expect((await entering).unwrap().unwrap().closedAt).toEqual(CLOSED_AT);
    });

    test("and deleting unused API Keys at the same moment never wait for each other", async () => {
        const { room, number } = await aRoom();
        const holding = await begun(({ rooms }) => rooms.hold(room));
        const cleaning = transactions().run(({ apiKeys }) =>
            Ok.EMPTY.toAsyncResult().map(() => apiKeys.deleteUnused(new Date(CLOSED_AT.getTime() + 1), CLOSED_AT)),
        ).promise;
        await Bun.sleep(100);
        // While the cleanup waits for the Room, its key is not locked: closing can delete it.
        await sql`SELECT 1 FROM api_keys WHERE room = ${room} FOR UPDATE NOWAIT`;
        (await holding.end()).unwrap();
        (await cleaning).unwrap();
        (await admin().closeRoom(number, CLOSED_AT)).unwrap();
    });
});

describe("erasing a Room", () => {
    /** Closes the Room and gives how to erase it. */
    async function closed(number: number) {
        (await admin().closeRoom(number, CLOSED_AT)).unwrap();
        return () => admin().eraseRoom(number, "Pizza Shop").promise;
    }

    test("leaves nothing of it behind, and nothing of another Room is touched", async () => {
        const erased = await aRoom();
        const other = await aRoom();
        const before = await tracesOf(other.room);
        expect(await tracesOf(erased.room)).toEqual(before);
        expect(Object.keys(before).sort()).toEqual([
            "api_keys",
            "bounded_contexts",
            "drawings",
            "invitations",
            "invite_links",
            "models",
            "rooms",
            "statements",
            "visits",
            "walls",
        ]);

        const erase = await closed(erased.number);
        (await erase()).unwrap();

        expect(await tracesOf(erased.room)).toEqual({});
        expect(await tracesOf(other.room)).toEqual(before);
        expect((await roomRepository(sql).idOf(erased.number)).unwrap()).toBe(None);
        expect((await roomRepository(sql).idOf(other.number)).unwrap()).toEqual(Some(other.room));
    });

    test("waits for its drawings that are being stored, and those stored after it find no Room", async () => {
        const { number, ...ref } = await aRoom();
        const erase = await closed(number);
        const go = Promise.withResolvers<void>();
        const isStoring = Promise.withResolvers<void>();
        // As ModelService stores drawings, in a transaction that began before the Room was closed.
        const storing = transactions().run(({ rooms, models, drawings }) =>
            rooms
                .enter(ref.room)
                .andThen(() => models.keepFromErasing(ref))
                .map(async () => {
                    await drawings.save(ref, "time", 3, { svg: "<svg/>", hash: "h" });
                    isStoring.resolve();
                    await go.promise;
                    await drawings.save(ref, "responsibility", 3, { svg: "<svg/>", hash: "h" });
                }),
        ).promise;
        await isStoring.promise;
        const erasing = erase();
        await Bun.sleep(100);
        go.resolve();
        (await storing).unwrap();
        (await erasing).unwrap();
        expect(await tracesOf(ref.room)).toEqual({});
        expect((await transactions().run(({ rooms }) => rooms.enter(ref.room))).unwrap()).toBe(None);
    });

    test("and erasing one of its Models at the same moment both end, whichever comes first", async () => {
        for (const isRoomFirst of [true, false]) {
            const { number, ...ref } = await aRoom();
            await modelRepository(sql).saveHanging(ref, { wall: 2, position: 1, takenOffAt: CLOSED_AT });
            const eraseRoom = await closed(number);
            const eraseModel = () => admin().eraseModel(number, ref.model, "Untitled").promise;
            // Whoever comes first waits for this transaction, and the other one behind it.
            const inRoom = await begun(({ rooms }) => rooms.takeTurn(ref.room));
            const first = isRoomFirst ? eraseRoom() : eraseModel();
            await Bun.sleep(50);
            const second = isRoomFirst ? eraseModel() : eraseRoom();
            await Bun.sleep(50);
            (await inRoom.end()).unwrap();
            const [room, model] = isRoomFirst ? [await first, await second] : [await second, await first];
            expect(room.isOk()).toBe(true);
            expect(model.isOk() || model.error).toEqual(isRoomFirst ? { kind: "notFound" } : true);
            expect(await tracesOf(ref.room)).toEqual({});
        }
    });
});
