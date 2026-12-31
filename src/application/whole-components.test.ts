import { describe, expect, test } from "bun:test";
import { None, Ok } from "ts-results-es";
import type { Change } from "../domain/model";
import type { ModelRef } from "../domain/repositories";
import { emptyState } from "../domain/state";
import { AUDIT, NUMBERS, ORDERS, SUPPLY, threeModels } from "../domain/stock-item-models";
import { diagramPuml, diagramsOf, drawingSource, insideDiagram } from "../domain/views";
import { blueprintService } from "./blueprint-service";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "./fakes";
import { modelService } from "./model-service";
import { roomService } from "./room-service";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const WALL = { room: ROOM, wall: 1 };
const ref = (model: number): ModelRef => ({ room: ROOM, model });
const [supply, orders, audit] = [ref(SUPPLY), ref(ORDERS), ref(AUDIT)];

/** A Room with an API Key and the three Models that describe the Component "Stock Item". */
async function setUp(answers: { [model: number]: Change[] } = {}) {
    const db = fakeDatabase();
    const { proposer } = fakeChangeProposer([]);
    const { transactions } = db;
    const rooms = roomService({ transactions, newRoomId: () => ROOM, changeProposer: proposer });
    await rooms.create("Shop");
    (await rooms.setApiKey(ROOM, None, "sk-ant-api03-key")).unwrap();
    const models = threeModels();
    for (const { number, model } of models) {
        await transactions.run(({ models }) =>
            Ok.EMPTY.toAsyncResult().map(() =>
                models.create(ref(number), { wall: 1, boundedContext: 1 }, { ...emptyState(), model }),
            ),
        );
    }
    let ids = 0;
    const service = modelService({
        transactions,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => `s${++ids}`,
        changeProposer: {
            ...proposer,
            propose: (_key, { model: { title } }) => {
                const { number } = models.find((m) => m.model.title === title)!;
                return Ok({
                    summary: "Renamed the Command",
                    language: "en",
                    changes: answers[number]!,
                }).toAsyncResult();
            },
        },
    });
    const fired = (): [string, number][] => db.fired.map((f) => [f.name, (f.ref as ModelRef).model]);
    return { db, rooms, service, fired, blueprints: blueprintService({ transactions }) };
}

const insideIn = async (service: Awaited<ReturnType<typeof setUp>>["service"], at: ModelRef, component: string) =>
    diagramPuml((await service.read(at)).unwrap().state, insideDiagram(component));

test("taking a Model off and hanging it back changes the inside in the other Models, and draws them again", async () => {
    const { db, rooms, service, fired } = await setUp();
    db.fired.length = 0;
    const others: [string, number][] = [
        ["fireOriginalChanged", ORDERS],
        ["fireOriginalChanged", SUPPLY],
    ];
    expect((await rooms.takeOff(audit)).unwrap()).toEqual(WALL);
    expect(fired()).toEqual(others);
    expect(await insideIn(service, supply, "stock")).not.toContain("Correct Stock");
    // Its own page still shows all of it.
    expect(await insideIn(service, audit, "it")).toContain("Correct Stock");

    db.fired.length = 0;
    (await rooms.hangBack(audit)).unwrap();
    expect(fired()).toEqual(others);
    expect(await insideIn(service, supply, "stock")).toContain("Correct Stock");
});

test("another Bounded Context for a Model takes its Commands away, and draws all three again", async () => {
    const { db, rooms, service, fired } = await setUp();
    (await rooms.addBoundedContext(ROOM, "Accounting")).unwrap();
    db.fired.length = 0;
    (await rooms.chooseBoundedContext(audit, 2)).unwrap();
    expect(fired().map(([, number]) => number)).toEqual(NUMBERS);
    expect(await insideIn(service, orders, "item")).not.toContain("Correct Stock");
});

test("two Statements at the same time in two of the Models leave every drawing up to date", async () => {
    const { db, service, fired } = await setUp({
        [ORDERS]: [{ op: "rename_element", id: "c", label: "Put Stock Aside" }],
        [AUDIT]: [{ op: "rename_element", id: "count", label: "Put Stock Right" }],
    });
    for (const number of NUMBERS) (await service.drawModel(ref(number), { lastAttempt: true })).unwrap();
    (await service.dictate(orders, "rename it", "Ann")).unwrap();
    (await service.dictate(audit, "rename it", "Ben")).unwrap();
    db.fired.length = 0;
    await Promise.all([service.processModel(orders), service.processModel(audit)]);

    // Whichever is saved last also has the other one drawn again.
    const drawnAgain: [string, number][] = [
        ["fireModelChanged", ORDERS],
        ["fireModelChanged", AUDIT],
        ["fireOriginalChanged", ORDERS],
        ["fireOriginalChanged", SUPPLY],
        ["fireOriginalChanged", SUPPLY],
        ["fireOriginalChanged", AUDIT],
    ];
    expect(fired().toSorted()).toEqual(drawnAgain);
    for (const { ref } of [...db.fired]) (await service.drawModel(ref as ModelRef, { lastAttempt: true })).unwrap();
    for (const number of NUMBERS) {
        const { model } = (await service.read(ref(number))).unwrap().state;
        for (const diagram of diagramsOf(model)) {
            const drawing = (await service.drawing(ref(number), diagram)).unwrap().unwrap();
            expect(drawing.hash).toBe(drawingSource(model, diagram).hash);
        }
    }
    const inside = await insideIn(service, supply, "stock");
    expect(inside).toContain("Put Stock Aside");
    expect(inside).toContain("Put Stock Right");
});

describe("an export when the Model of the original was taken off", () => {
    const choice = { boundedContexts: [1], models: [], archetypes: ["web application" as const], strict: false };

    test("contains it all the same, and the dialog says why", async () => {
        const { rooms, blueprints } = await setUp();
        expect((await blueprints.options(orders, choice)).unwrap().alsoContains).toEqual([]);
        (await rooms.takeOff(supply)).unwrap();
        const options = (await blueprints.options(orders, choice)).unwrap();
        expect(options.alsoContains).toEqual([{ model: "Supplier delivers goods", components: ["Stock Item"] }]);
        expect(options.boundedContexts[0]!.models).toEqual(["Customer order is fulfilled", "Stock is taken"]);

        const file = JSON.parse((await blueprints.exportBoundedContexts(orders, choice)).unwrap().text);
        expect(file.models.map((m: { id: string }) => m.id)).toEqual(["m2", "m5", "m9"]);
        const [component] = file.models[1].ddd.components;
        const [{ operations }] = component.application.applicationServices;
        expect(operations).toHaveLength(4);
    });

    test("leaves out a Model that was taken off and only refers to it, unless it is the open one", async () => {
        const { rooms, blueprints } = await setUp();
        (await rooms.takeOff(audit)).unwrap();
        const ids = async (open: ModelRef) => {
            const { text } = (await blueprints.exportBoundedContexts(open, choice)).unwrap();
            expect(text.includes("Correct Stock")).toBe(open === audit);
            return JSON.parse(text).models.map((m: { id: string }) => m.id);
        };
        expect(await ids(orders)).toEqual(["m2", "m5"]);
        expect(await ids(audit)).toEqual(["m2", "m5", "m9"]);
    });

    test("gives no strict Blueprint while a Command is described twice", async () => {
        const { db, blueprints } = await setUp();
        db.writeBehindTheBack(audit, (state) => ({
            ...state,
            model: {
                ...state.model,
                elements: state.model.elements.map((e) => (e.id === "count" ? { ...e, label: "Reserve Stock" } : e)),
            },
        }));
        const refused = (await blueprints.exportBoundedContexts(orders, { ...choice, strict: true })).unwrapErr();
        if (refused.kind !== "notDecided") throw new Error(refused.kind);
        const reasons = refused.undecided.flatMap((m) => m.places.map((p) => (p.kind === "gap" ? p.reason : "")));
        expect(reasons.filter((r) => r === "Command described twice")).toHaveLength(2);
    });
});
