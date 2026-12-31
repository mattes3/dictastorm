import { describe, expect, test } from "bun:test";
import { applyChanges } from "../domain/model";
import type { ModelRef } from "../domain/repositories";
import { complete, submit } from "../domain/state";
import { fakeChangeProposer, fakeDatabase } from "./fakes";
import { roomService } from "./room-service";
import { scriptService } from "./script-service";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const OTHER_ROOM = "ZbCdEfGhIjKlMnOpQr-_09";
const REF: ModelRef = { room: ROOM, model: 1 };

/**
 * A Room with the Walls "default" and "Ideas". Models 1 and 2, "Order" and "Menu", hang on the first, and Model 3 without
 * a Title or a Statement on the other. Another Room has a Model 4.
 */
async function setUp() {
    const db = fakeDatabase();
    const inRoom = (room: string) =>
        roomService({
            transactions: db.transactions,
            newRoomId: () => room,
            changeProposer: fakeChangeProposer([]).proposer,
        });
    const rooms = inRoom(ROOM);
    await rooms.create("Pizza Shop");
    (await rooms.addWall(ROOM, "Ideas")).unwrap();
    for (const wall of [1, 1, 2]) await rooms.newModel({ room: ROOM, wall });
    await inRoom(OTHER_ROOM).create("Bakery");
    for (let i = 0; i < 4; i++) await inRoom(OTHER_ROOM).newModel({ room: OTHER_ROOM, wall: 1 });
    const say = (ref: ModelRef, title: string) =>
        db.writeBehindTheBack(ref, (state) => {
            const queued = submit(state, { id: "s1", text: `this is ${title}`, modeler: "Ann" });
            return complete(queued, "s1", applyChanges(state.model, [{ op: "set_title", title }]), "Named it");
        });
    say(REF, "Order");
    say({ room: ROOM, model: 2 }, "Menu");
    say({ room: OTHER_ROOM, model: 4 }, "Baking");
    return { db, rooms, scripts: scriptService({ transactions: db.transactions }) };
}
const NOT_FOUND = { kind: "notFound" as const };

describe("exporting Models as a Script", () => {
    test("offers the Models on each Wall, in its order, with those ticked that are wanted", async () => {
        const { scripts } = await setUp();
        expect((await scripts.choices(REF, [1])).unwrap()).toEqual({
            walls: [
                {
                    number: 1,
                    name: "default",
                    models: [
                        { number: 2, name: "Menu", ticked: false },
                        { number: 1, name: "Order", ticked: true },
                    ],
                },
                { number: 2, name: "Ideas", models: [{ number: 3, name: "Model 3", ticked: false }] },
            ],
            takenOff: [],
            leftOut: [],
            hasStatements: true,
        });
    });

    test("says which wanted Model is taken off, and offers it no more", async () => {
        const { rooms, scripts } = await setUp();
        await rooms.takeOff({ room: ROOM, model: 2 });
        const choices = (await scripts.choices(REF, [1, 2])).unwrap();
        expect(choices.takenOff).toEqual(["Menu"]);
        expect(choices.walls[0]!.models.map((m) => m.name)).toEqual(["Order"]);
        expect((await scripts.choices(REF, [1])).unwrap().takenOff).toEqual([]);
    });

    test("says how many Statements of which ticked Model are left out, and whether any is there", async () => {
        const { db, scripts } = await setUp();
        const wait = (ref: ModelRef, id: string) =>
            db.writeBehindTheBack(ref, (state) => submit(state, { id, text: "later", modeler: "Ben" }));
        for (const id of ["a", "b"]) wait(REF, id);
        wait({ room: ROOM, model: 2 }, "a");
        wait({ room: ROOM, model: 3 }, "a");
        expect((await scripts.choices(REF, [1, 3])).unwrap()).toMatchObject({
            leftOut: [
                { model: "Order", statements: 2 },
                { model: "Model 3", statements: 1 },
            ],
            hasStatements: true,
        });
        expect((await scripts.choices(REF, [3])).unwrap().hasStatements).toBe(false);
        expect((await scripts.choices(REF, [])).unwrap().hasStatements).toBe(false);
    });

    test("gives one file with the ticked Models", async () => {
        const { scripts } = await setUp();
        const file = (await scripts.exportModels(REF, [2, 1])).unwrap();
        expect(file.name).toBe("order.script.md");
        expect(file.text).toStartWith("# Order, Menu\n");
        expect(file.text).toContain("1. this is Menu (Ann)\n   → Named it");
    });

    test("gives no file with a Model of another Room or one that is taken off", async () => {
        const { rooms, scripts } = await setUp();
        const refused = async (numbers: number[]) => (await scripts.exportModels(REF, numbers)).unwrapErr();
        expect(await refused([1, 4])).toEqual(NOT_FOUND);
        expect(await refused([0])).toEqual(NOT_FOUND);
        await rooms.takeOff({ room: ROOM, model: 2 });
        expect(await refused([1, 2])).toEqual(NOT_FOUND);
        // Also not the open one.
        await rooms.takeOff(REF);
        expect(await refused([1])).toEqual(NOT_FOUND);
        expect(JSON.stringify((await scripts.choices(REF, [4])).unwrap())).not.toContain("Baking");
    });

    test("gives no file without a processed Statement", async () => {
        const { scripts } = await setUp();
        for (const numbers of [[], [3]]) {
            expect((await scripts.exportModels(REF, numbers)).unwrapErr()).toEqual(NOT_FOUND);
        }
        expect((await scripts.exportModels(REF, [1, 3])).unwrap().text).toStartWith("# Order\n");
    });

    test("finds nothing from a Model that isn't there, and lets nobody into a closed Room", async () => {
        const { db, scripts } = await setUp();
        expect((await scripts.exportModels({ room: ROOM, model: 9 }, [1])).unwrapErr()).toEqual(NOT_FOUND);
        expect((await scripts.choices({ room: ROOM, model: 9 }, [1])).unwrapErr()).toEqual(NOT_FOUND);
        const closedAt = new Date();
        (
            await db.transactions.run(({ rooms }) =>
                rooms.find(ROOM).map(async () => {
                    await rooms.setClosedAt(ROOM, closedAt);
                }),
            )
        ).unwrap();
        expect((await scripts.exportModels(REF, [1])).unwrapErr()).toEqual({ kind: "roomClosed", closedAt });
        expect((await scripts.choices(REF, [1])).unwrapErr()).toEqual({ kind: "roomClosed", closedAt });
    });

    test("writes nothing", async () => {
        const { db, scripts } = await setUp();
        const before = structuredClone(db.model(REF));
        await scripts.exportModels(REF, [1, 2]);
        expect(db.model(REF)).toEqual(before!);
        expect(db.fired).toEqual([]);
    });
});
