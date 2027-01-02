import { describe, expect, test } from "bun:test";
import { DEFAULT_CONTEXT } from "../domain/bounded-contexts";
import { applyChanges, type Change } from "../domain/model";
import type { ModelRef } from "../domain/repositories";
import { complete, fail, submit } from "../domain/state";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer, fakePdfWriter } from "./fakes";
import { modelService } from "./model-service";
import { pdfService } from "./pdf-service";
import type { PdfNotWritten } from "./ports";
import { roomService } from "./room-service";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
/** "Order", whose Component is described in Model 2, "Kitchen". */
const ORDER: ModelRef = { room: ROOM, model: 1 };
const KITCHEN: ModelRef = { room: ROOM, model: 2 };

/** A Room with both Models, each with one processed Statement, and drawn. */
async function setUp({ notWritten = null }: { notWritten?: PdfNotWritten | null } = {}) {
    const db = fakeDatabase();
    const { transactions } = db;
    const changeProposer = fakeChangeProposer([]).proposer;
    const rooms = roomService({ transactions, newRoomId: () => ROOM, changeProposer });
    await rooms.create("Pizza Shop");
    for (const _ of [ORDER, KITCHEN]) await rooms.newModel({ room: ROOM, wall: 1 });
    const both = () =>
        [ORDER, KITCHEN].map((ref) => ({
            number: ref.model,
            boundedContext: DEFAULT_CONTEXT,
            model: db.model(ref)!.state.model,
        }));
    const say = (ref: ModelRef, text: string, changes: Change[]) =>
        db.writeBehindTheBack(ref, (state) =>
            complete(
                submit(state, { id: text, text, modeler: "Ann" }),
                text,
                applyChanges(state.model, changes, { room: { number: ref.model, models: both() } }),
                `Did: ${text}`,
            ),
        );
    say(KITCHEN, "the oven bakes", [
        { op: "set_title", title: "Kitchen" },
        { op: "add_element", id: "oven", kind: "component", label: "Oven" },
    ]);
    say(ORDER, "the oven is in Kitchen", [
        { op: "set_title", title: "Order" },
        { op: "add_element", id: "k1", kind: "component", label: "Oven" },
        { op: "set_reference", id: "k1", model: 2, original: "oven" },
    ]);
    const models = modelService({
        transactions,
        changeProposer,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => "s1",
    });
    const draw = async (ref: ModelRef) => (await models.drawModel(ref, { lastAttempt: true })).unwrap();
    for (const ref of [ORDER, KITCHEN]) await draw(ref);
    return { db, rooms, say, draw, pdfs: pdfService({ transactions, pdfWriter: fakePdfWriter(notWritten) }) };
}
type Pdfs = Awaited<ReturnType<typeof setUp>>["pdfs"];
const written = async (pdfs: Pdfs, ref: ModelRef) => {
    const { name, bytes } = (await pdfs.exportModel(ref)).unwrap();
    return { name, content: JSON.parse(new TextDecoder().decode(bytes)) };
};

describe("exporting a Model as a PDF", () => {
    test("gives one file with its stored drawings and its processed Statements", async () => {
        const { db, pdfs } = await setUp();
        db.writeBehindTheBack(ORDER, (s) => submit(s, { id: "later", text: "later", modeler: "Ben" }));
        const { name, content } = await written(pdfs, ORDER);
        expect(name).toBe("order.pdf");
        expect(content.title).toBe("Order");
        expect(content.views).toEqual([
            { view: "time", svg: expect.stringContaining("<svg>") },
            { view: "responsibility", svg: expect.stringContaining("<svg>") },
        ]);
        expect(content.entries).toEqual([
            {
                kind: "statement",
                text: "the oven is in Kitchen",
                modeler: "Ann",
                summary: "Did: the oven is in Kitchen",
            },
        ]);
    });

    test("gives one of a Model that is taken off too", async () => {
        const { rooms, pdfs } = await setUp();
        await rooms.takeOff(ORDER);
        expect((await written(pdfs, ORDER)).name).toBe("order.pdf");
    });

    test("gives none until the Model is drawn as it is now, also after a change to one that it refers to", async () => {
        const { say, draw, pdfs } = await setUp();
        const beingDrawn = { kind: "viewNotDrawn", view: "time", reason: "beingDrawn" };
        say(ORDER, "pizza ordered", [{ op: "add_element", id: "e1", kind: "domain_event", label: "Pizza Ordered" }]);
        expect((await pdfs.exportModel(ORDER)).unwrapErr()).toMatchObject(beingDrawn);
        await draw(ORDER);
        expect((await pdfs.exportModel(ORDER)).isOk()).toBe(true);
        say(KITCHEN, "rename it", [{ op: "rename_element", id: "oven", label: "Stone Oven" }]);
        expect((await pdfs.exportModel(ORDER)).unwrapErr()).toMatchObject(beingDrawn);
    });

    test("passes on why it can't be written", async () => {
        const notWritten: PdfNotWritten = { kind: "pdfNotWritten", message: "<image>" };
        const { pdfs } = await setUp({ notWritten });
        expect((await pdfs.exportModel(ORDER)).unwrapErr()).toEqual(notWritten);
    });

    test("finds none of an empty Model or one that isn't there, and lets nobody into a closed Room", async () => {
        const { db, rooms, pdfs } = await setUp();
        await rooms.newModel({ room: ROOM, wall: 1 });
        for (const model of [3, 9]) {
            expect((await pdfs.exportModel({ room: ROOM, model })).unwrapErr()).toEqual({ kind: "notFound" });
        }
        const closedAt = new Date();
        (
            await db.transactions.run(({ rooms }) =>
                rooms.find(ROOM).map(async () => {
                    await rooms.setClosedAt(ROOM, closedAt);
                }),
            )
        ).unwrap();
        expect((await pdfs.exportModel(ORDER)).unwrapErr()).toEqual({ kind: "roomClosed", closedAt });
    });

    test("hands on neither the Room's ID nor why a Statement failed", async () => {
        const { db, pdfs } = await setUp();
        db.writeBehindTheBack(ORDER, (s) =>
            fail(submit(s, { id: "f", text: "broken", modeler: "Ben" }), "f", {
                kind: "apiKeyRefused",
                hint: "sk-…igAA",
            }),
        );
        const given = JSON.stringify((await written(pdfs, ORDER)).content);
        for (const secret of [ROOM, "igAA", "broken"]) expect(given).not.toContain(secret);
    });
});
