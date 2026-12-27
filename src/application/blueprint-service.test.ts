import { describe, expect, test } from "bun:test";
import { applyChanges, type Change } from "../domain/model";
import type { ModelRef } from "../domain/repositories";
import { complete, startProcessing, submit } from "../domain/state";
import { blueprintService } from "./blueprint-service";
import { fakeChangeProposer, fakeDatabase } from "./fakes";
import { roomService } from "./room-service";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const REF: ModelRef = { room: ROOM, model: 1 };

/** A Room whose Model 1 went through one Statement of Modeler Ann, while one of Ben's is being processed. */
async function setUp() {
    const db = fakeDatabase();
    const rooms = roomService({
        transactions: db.transactions,
        newRoomId: () => ROOM,
        changeProposer: fakeChangeProposer([]).proposer,
    });
    await rooms.create("Pizza Shop");
    await rooms.newModel({ room: ROOM, wall: 1 });
    const changes: Change[] = [
        { op: "set_title", title: "Order" },
        { op: "add_element", id: "c1", kind: "command", label: "Place Order" },
        { op: "add_element", id: "h1", kind: "hot_spot", label: "Who pays?" },
    ];
    db.writeBehindTheBack(REF, (state) => {
        const queued = submit(state, { id: "s1", text: "hungry people place orders", modeler: "Ann Miller" });
        const done = complete(startProcessing(queued, "s1"), "s1", applyChanges(state.model, changes), "Added it");
        return startProcessing(submit(done, { id: "s2", text: "the kitchen bakes", modeler: "Ben Smith" }), "s2");
    });
    return { db, blueprints: blueprintService({ transactions: db.transactions }) };
}

describe("exporting a Model as a Blueprint", () => {
    test("gives a file called after the Model, with the Model as it is after the last finished Statement", async () => {
        const { blueprints } = await setUp();
        const file = (await blueprints.exportModel(REF)).unwrap();
        expect(file.name).toBe("order.blueprint.json");
        const [model] = JSON.parse(file.text).models;
        expect(model).toMatchObject({ id: "m1", title: "Order" });
        expect(model.eventStorming.commands.map((c: { name: string }) => c.name)).toEqual(["Place Order"]);
    });

    test("puts in the Hot Spots, but no Statement and no Modeler's name", async () => {
        const { blueprints } = await setUp();
        const { text } = (await blueprints.exportModel(REF)).unwrap();
        expect(text).toContain("Who pays?");
        for (const kept of ["hungry people", "Added it", "the kitchen bakes", "Ann Miller", "Ben Smith"]) {
            expect(text).not.toContain(kept);
        }
    });

    test("has the current name of an original in another Model", async () => {
        const { db, blueprints } = await setUp();
        const other = { room: ROOM, model: 2 };
        await roomService({
            transactions: db.transactions,
            newRoomId: () => ROOM,
            changeProposer: fakeChangeProposer([]).proposer,
        }).newModel({ room: ROOM, wall: 1 });
        db.writeBehindTheBack(other, (state) => ({
            ...state,
            model: applyChanges(
                state.model,
                [
                    { op: "add_element", id: "c", kind: "command", label: "Place Order" },
                    { op: "set_reference", id: "c", model: 1, original: "c1" },
                ],
                { room: { number: 2, models: [{ number: 1, model: db.model(REF)!.state.model }] } },
            ),
        }));
        db.writeBehindTheBack(REF, (state) => ({
            ...state,
            model: applyChanges(state.model, [{ op: "rename_element", id: "c1", label: "Submit Order" }]),
        }));
        const [model] = JSON.parse((await blueprints.exportModel(other)).unwrap().text).models;
        expect(model.eventStorming.commands[0]).toMatchObject({ name: "Submit Order", refersTo: "m1/c1" });
    });

    test("writes nothing", async () => {
        const { db, blueprints } = await setUp();
        const before = structuredClone(db.model(REF));
        await blueprints.exportModel(REF);
        expect(db.model(REF)).toEqual(before!);
        expect(db.fired).toEqual([]);
    });

    test("of an unknown Model is not found", async () => {
        const { blueprints } = await setUp();
        expect((await blueprints.exportModel({ room: ROOM, model: 9 })).unwrapErr()).toEqual({ kind: "notFound" });
    });
});
