import { describe, expect, test } from "bun:test";
import { DEFAULT_CONTEXT } from "../domain/bounded-contexts";
import { applyChanges, type Change, emptyModel } from "../domain/model";
import type { ModelRef } from "../domain/repositories";
import { askIn, complete, startProcessing, submit } from "../domain/state";
import { blueprintService, type ExportChoice } from "./blueprint-service";
import { fakeChangeProposer, fakeDatabase } from "./fakes";
import { roomService } from "./room-service";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const OTHER_ROOM = "ZbCdEfGhIjKlMnOpQr-_09";
const REF: ModelRef = { room: ROOM, model: 1 };

/** What is ticked when the dialog opens: the Bounded Context of this Model. */
const ONLY = ({ model }: ModelRef): ExportChoice => ({
    boundedContexts: [],
    models: [model],
    archetypes: ["web application"],
    strict: false,
});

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
        const file = (await blueprints.exportBoundedContexts(REF, ONLY(REF))).unwrap();
        expect(file.name).toBe("order.blueprint.json");
        const [model] = JSON.parse(file.text).models;
        expect(model).toMatchObject({ id: "m1", title: "Order" });
        expect(model.eventStorming.commands.map((c: { name: string }) => c.name)).toEqual(["Place Order"]);
    });

    test("puts in the Hot Spots, but no Statement and no Modeler's name", async () => {
        const { blueprints } = await setUp();
        const { text } = (await blueprints.exportBoundedContexts(REF, ONLY(REF))).unwrap();
        expect(text).toContain("Who pays?");
        for (const kept of ["hungry people", "Added it", "the kitchen bakes", "Ann Miller", "Ben Smith"]) {
            expect(text).not.toContain(kept);
        }
    });

    test("has the Hot Spot of an Agent Question like any other, and not the question or the agent", async () => {
        const { db, blueprints } = await setUp();
        const agent = { id: "agent-7", name: "Ann's Claude" };
        db.writeBehindTheBack(REF, (state) => {
            const model = applyChanges(state.model, [{ op: "remove_element", id: "h1" }]);
            return askIn({ ...state, model }, { agent, text: "Who bakes?", attachedTo: "c1" });
        });
        const { text } = (await blueprints.exportBoundedContexts(REF, ONLY(REF))).unwrap();
        const { hotSpots } = JSON.parse(text).models[0].eventStorming;
        expect(hotSpots).toContainEqual({ id: "m1/agent-question-1", text: "Who bakes?", attachedTo: "m1/c1" });
        for (const kept of ["agent-7", "Ann's Claude"]) expect(text).not.toContain(kept);

        const strict = (await blueprints.exportBoundedContexts(REF, { ...ONLY(REF), strict: true })).unwrapErr();
        expect(JSON.stringify(strict)).toContain("Who bakes?");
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
                {
                    room: {
                        number: 2,
                        models: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: db.model(REF)!.state.model }],
                    },
                },
            ),
        }));
        db.writeBehindTheBack(REF, (state) => ({
            ...state,
            model: applyChanges(state.model, [{ op: "rename_element", id: "c1", label: "Submit Order" }]),
        }));
        const [, model] = JSON.parse((await blueprints.exportBoundedContexts(other, ONLY(other))).unwrap().text).models;
        expect(model.eventStorming.commands[0]).toMatchObject({ name: "Submit Order", refersTo: "m1/c1" });
    });

    test("is not made strictly while an original is private", async () => {
        const { db, blueprints } = await setUp();
        const other = { room: ROOM, model: 2 };
        const rooms = roomService({
            transactions: db.transactions,
            newRoomId: () => ROOM,
            changeProposer: fakeChangeProposer([]).proposer,
        });
        await rooms.newModel({ room: ROOM, wall: 1 });
        await rooms.addBoundedContext(ROOM, "Kitchen");
        (await rooms.chooseBoundedContext(other, 2)).unwrap();
        const setPrivate = (isPrivate: boolean, more: Change[] = []) =>
            db.writeBehindTheBack(REF, (state) => ({
                ...state,
                model: applyChanges(state.model, [...more, { op: "set_private", id: "e1", private: isPrivate }]),
            }));
        setPrivate(false, [
            { op: "add_element", id: "k1", kind: "component", label: "Order" },
            { op: "add_element", id: "e1", kind: "domain_event", label: "Order Placed" },
            { op: "remove_link", from: "c1", to: "system-under-design" },
            { op: "add_link", from: "k1", to: "e1", command: "c1" },
            { op: "set_carries_no_data", id: "e1", carriesNoData: true },
        ]);
        db.writeBehindTheBack(other, (state) => ({
            ...state,
            model: applyChanges(
                state.model,
                [
                    { op: "add_element", id: "e", kind: "domain_event", label: "Order Placed" },
                    { op: "set_reference", id: "e", model: 1, original: "e1" },
                ],
                {
                    room: {
                        number: 2,
                        models: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: db.model(REF)!.state.model }],
                    },
                },
            ),
        }));
        const strictly = () => blueprints.exportBoundedContexts(other, { ...ONLY(other), strict: true });
        expect((await strictly()).isOk()).toBe(true);
        setPrivate(true);
        expect((await strictly()).unwrapErr()).toMatchObject({
            kind: "notDecided",
            undecided: [{ places: [{ kind: "gap", reason: "original is private" }] }],
        });
    });

    test("writes nothing", async () => {
        const { db, blueprints } = await setUp();
        const before = structuredClone(db.model(REF));
        await blueprints.exportBoundedContexts(REF, ONLY(REF));
        expect(db.model(REF)).toEqual(before!);
        expect(db.fired).toEqual([]);
    });

    /**
     * The Room with a second Model without anything in it, in the Bounded Context 2, "Warehouse", and another Room with a
     * Model 3 and a Bounded Context 3.
     */
    async function withOthers() {
        const { db, blueprints } = await setUp();
        const inRoom = (room: string) =>
            roomService({
                transactions: db.transactions,
                newRoomId: () => room,
                changeProposer: fakeChangeProposer([]).proposer,
            });
        await inRoom(ROOM).newModel({ room: ROOM, wall: 1 });
        await inRoom(ROOM).addBoundedContext(ROOM, "Warehouse");
        (await inRoom(ROOM).chooseBoundedContext({ room: ROOM, model: 2 }, 2)).unwrap();
        await inRoom(OTHER_ROOM).create("Bakery");
        for (const name of ["Baking", "Selling"]) await inRoom(OTHER_ROOM).addBoundedContext(OTHER_ROOM, name);
        for (let i = 0; i < 3; i++) await inRoom(OTHER_ROOM).newModel({ room: OTHER_ROOM, wall: 1 });
        return { db, blueprints, rooms: inRoom(ROOM) };
    }
    const choose = (
        boundedContexts: number[],
        strict = false,
        archetypes: ExportChoice["archetypes"] = ["web application"],
    ): ExportChoice => ({ boundedContexts, models: [], archetypes, strict });

    test("of several Bounded Contexts gives the same text in whatever order they were ticked, called after the open one", async () => {
        const { blueprints } = await withOthers();
        const file = (await blueprints.exportBoundedContexts(REF, choose([2, 1]))).unwrap();
        expect(file.name).toBe("order.blueprint.json");
        expect(JSON.parse(file.text).models.map((m: { id: string }) => m.id)).toEqual(["m1", "m2"]);
        expect((await blueprints.exportBoundedContexts(REF, choose([1, 2]))).unwrap().text).toBe(file.text);
    });

    test("always has a whole Bounded Context, also if an old link names only one of its Models", async () => {
        const { blueprints, rooms } = await withOthers();
        await rooms.newModel({ room: ROOM, wall: 1 });
        const modelsIn = async (choice: ExportChoice) => {
            const { text } = (await blueprints.exportBoundedContexts(REF, choice)).unwrap();
            return JSON.parse(text).models.map((m: { id: string }) => m.id);
        };
        expect(await modelsIn(choose([1]))).toEqual(["m1", "m3"]);
        expect(await modelsIn({ ...choose([]), models: [3] })).toEqual(["m1", "m3"]);
        expect(await modelsIn({ ...choose([2]), models: [2] })).toEqual(["m2"]);
        expect((await blueprints.exportBoundedContexts(REF, { ...choose([1]), models: [9] })).unwrapErr()).toEqual({
            kind: "notFound",
        });
        // Taken off, it is no longer in it.
        await rooms.takeOff({ room: ROOM, model: 3 });
        expect(await modelsIn(choose([1]))).toEqual(["m1"]);
    });

    test("has the Bounded Context of a Model that an old link names, also if that one is taken off by now", async () => {
        const { blueprints, rooms } = await withOthers();
        const exported = (model: number) => blueprints.exportBoundedContexts(REF, { ...choose([]), models: [model] });
        const third = (await rooms.newModel({ room: ROOM, wall: 1 })).unwrap();
        (await rooms.chooseBoundedContext(third, 2)).unwrap();
        (await rooms.takeOff({ room: ROOM, model: 2 })).unwrap();
        const { text } = (await exported(2)).unwrap();
        expect(JSON.parse(text).models.map((m: { id: string }) => m.id)).toEqual(["m3"]);
        // Without another Model on a Wall, there is nothing of it to export.
        (await rooms.takeOff(third)).unwrap();
        for (const model of [2, 9]) expect((await exported(model)).unwrapErr()).toEqual({ kind: "notFound" });
    });

    test("never takes in a Bounded Context of another Room, one without a Model on a Wall, or none", async () => {
        const { blueprints, rooms } = await withOthers();
        const notFound = { kind: "notFound" as const };
        for (const contexts of [[3], [1, 3], [1, 0], []]) {
            expect((await blueprints.exportBoundedContexts(REF, choose(contexts))).unwrapErr()).toEqual(notFound);
        }
        const options = (await blueprints.options(REF, choose([1, 3]))).unwrap();
        expect(options.boundedContexts.map((m) => [m.number, m.ticked])).toEqual([
            [1, true],
            [2, false],
        ]);
        expect(options.withoutModels).toEqual([]);
        await rooms.takeOff({ room: ROOM, model: 2 });
        expect((await blueprints.options(REF, choose([1, 2]))).unwrap().withoutModels).toEqual(["Warehouse"]);
        expect((await blueprints.exportBoundedContexts(REF, choose([1, 2]))).unwrapErr()).toEqual(notFound);
        // Opened in it, it can still be exported.
        expect((await blueprints.exportBoundedContexts({ room: ROOM, model: 2 }, choose([1, 2]))).isOk()).toBe(true);
    });

    test("is strict only if no chosen Model has a Gap or a Hot Spot, and otherwise says what stopped it", async () => {
        const { blueprints } = await withOthers();
        const stopped = (await blueprints.exportBoundedContexts(REF, choose([1, 2], true))).unwrapErr();
        const undecided = [
            {
                number: 1,
                name: "Order",
                places: [
                    { kind: "gap", where: "Command “Place Order”", reason: "not assigned to a Component" },
                    { kind: "gap", where: "Command “Place Order”", reason: "no fields described" },
                    { kind: "hotSpot", where: null, text: "Who pays?" },
                    {
                        kind: "hotSpot",
                        where: "System “System under Design”",
                        text: "What is the System under Design called?",
                    },
                ],
            },
        ];
        expect(stopped as unknown).toEqual({ kind: "notDecided", undecided });
        // The dialog lists the same, strict or not.
        expect((await blueprints.options(REF, choose([1, 2]))).unwrap().undecided as unknown).toEqual(undecided);
        const strict = (await blueprints.exportBoundedContexts(REF, choose([2], true))).unwrap();
        expect(strict.text).toBe((await blueprints.exportBoundedContexts(REF, choose([2]))).unwrap().text);
    });

    test("has a Platform Layer for each ticked archetype, and there is none without one", async () => {
        const { blueprints } = await setUp();
        const archetypes = async (...ticked: ExportChoice["archetypes"]) => {
            const { text } = (await blueprints.exportBoundedContexts(REF, choose([1], false, ticked))).unwrap();
            return JSON.parse(text).platforms.map((p: { archetype: string }) => p.archetype);
        };
        expect(await archetypes("CLI")).toEqual(["CLI"]);
        expect(await archetypes("CLI", "web application")).toEqual(["web application", "CLI"]);
        const none = choose([1], false, []);
        expect((await blueprints.exportBoundedContexts(REF, none)).unwrapErr()).toEqual({ kind: "notFound" });
        expect((await blueprints.options(REF, none)).unwrap().archetypes).toEqual([]);
    });

    describe("without an open Model, as an agent reads it", () => {
        test("is the same text that a Modeler exports, in whatever Model they do", async () => {
            const { blueprints } = await withOthers();
            for (const contexts of [[1], [2], [2, 1]])
                for (const archetypes of [["web application"], ["CLI", "web application"]] as const) {
                    const read = (await blueprints.textOf(ROOM, contexts, [...archetypes])).unwrap();
                    for (const model of [1, 2]) {
                        const choice = choose(contexts, false, [...archetypes]);
                        const exported = await blueprints.exportBoundedContexts({ room: ROOM, model }, choice);
                        expect(read).toBe(exported.unwrap().text);
                    }
                }
        });

        test("can have each Bounded Context with a Model on a Wall, by its number", async () => {
            const { blueprints, rooms } = await withOthers();
            const [order, second] = [
                { number: 1, name: "Default context", models: ["Order"] },
                { number: 2, name: "Warehouse", models: ["Model 2"] },
            ];
            expect((await blueprints.readable(ROOM)).unwrap()).toEqual([order, second]);
            (await rooms.takeOff({ room: ROOM, model: 2 })).unwrap();
            expect((await blueprints.readable(ROOM)).unwrap()).toEqual([order]);
            const notFound = { kind: "notFound" as const };
            for (const contexts of [[2], [1, 2], [1, 3], [0], []])
                expect((await blueprints.textOf(ROOM, contexts, ["CLI"])).unwrapErr()).toEqual(notFound);
            expect((await blueprints.textOf(ROOM, [1], [])).unwrapErr()).toEqual(notFound);
        });
    });

    test("isn't stopped by steps that nobody described", async () => {
        const { db, blueprints } = await setUp();
        const changes: Change[] = [
            { op: "add_element", id: "c1", kind: "command", label: "Place Order" },
            { op: "add_element", id: "k", kind: "component", label: "Order" },
            { op: "add_link", from: "c1", to: "k" },
            { op: "set_carries_no_data", id: "c1", carriesNoData: true },
            { op: "set_keeps_data", id: "k", keepsData: false },
        ];
        db.writeBehindTheBack(REF, (state) => ({ ...state, model: applyChanges(emptyModel(), changes) }));
        const { text } = (await blueprints.exportBoundedContexts(REF, choose([1], true))).unwrap();
        expect(text).toContain("steps not described");
    });

    test("of an unknown Model is not found", async () => {
        const { blueprints } = await setUp();
        expect(
            (
                await blueprints.exportBoundedContexts({ room: ROOM, model: 9 }, ONLY({ room: ROOM, model: 9 }))
            ).unwrapErr(),
        ).toEqual({ kind: "notFound" });
    });
});
