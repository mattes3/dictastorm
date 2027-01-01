import { describe, expect, test } from "bun:test";
import { None, Ok } from "ts-results-es";
import { knownFields, type SuppliedOrigin, suppliedByActors } from "../domain/actors";
import type { Change } from "../domain/model";
import type { ModelRef } from "../domain/repositories";
import { adminService } from "./admin-service";
import { blueprintService, type NotDecided } from "./blueprint-service";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "./fakes";
import { modelService } from "./model-service";
import { roomService } from "./room-service";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const ORDER: ModelRef = { room: ROOM, model: 1 };
const DELIVERY: ModelRef = { room: ROOM, model: 2 };
const CRM: ModelRef = { room: ROOM, model: 3 };

const known: Change = {
    op: "add_field",
    id: "known",
    of: "c",
    name: "customer ID",
    type: "id",
    identifies: "Customer",
};
const knownAs = (type: "text"): Change => ({ op: "add_field", id: "known", of: "c", name: "customer ID", type });
const named = (title: string): Change[] => [
    { op: "set_title", title },
    { op: "add_element", id: "c", kind: "actor", label: "Customer" },
];
const removed: Change = { op: "remove_field", id: "known" };

/**
 * "Order" says that the Customer is known by the customer ID. In "Delivery", in another Bounded Context, the Customer
 * issues Confirm Delivery, which carries it. "CRM" has a Customer without fields.
 */
async function setUp(...later: Change[][]) {
    const db = fakeDatabase();
    const { transactions } = db;
    const confirm: Change[] = [
        ...named("Delivery"),
        { op: "add_element", id: "confirm", kind: "command", label: "Confirm Delivery" },
        { op: "add_link", from: "c", to: "confirm" },
        { ...known, id: "by", of: "confirm" } as Change,
        { op: "set_actor_origin", actor: "c", of: "confirm", field: "by", origin: "from_actor", fromField: "m1/known" },
    ];
    const { proposer } = fakeChangeProposer(
        [[...named("Order"), known], confirm, named("CRM"), ...later].map((changes) =>
            Ok({ summary: "Changed what the Statement says", language: "en", changes }),
        ),
    );
    const rooms = roomService({ transactions, newRoomId: () => ROOM, changeProposer: proposer });
    await rooms.create("Pizza Shop");
    await rooms.setApiKey(ROOM, None, `sk-ant-api03-Roo${"m".repeat(84)}mKey`);
    for (const _ of [ORDER, DELIVERY, CRM]) (await rooms.newModel({ room: ROOM, wall: 1 })).unwrap();
    (await rooms.addBoundedContext(ROOM, "Shipping")).unwrap();
    (await rooms.chooseBoundedContext(DELIVERY, 2)).unwrap();
    let ids = 0;
    const models = modelService({
        transactions,
        changeProposer: proposer,
        diagramRenderer: fakeDiagramRenderer(),
        newStatementId: () => `s${++ids}`,
    });
    const say = async (ref: ModelRef) => {
        (await models.dictate(ref, "a Statement", "Ann")).unwrap();
        await models.processModel(ref);
        const statement = db.model(ref)!.state.statements.at(-1)!;
        expect(statement.status).toBe("done");
        return statement.summary;
    };
    for (const ref of [ORDER, DELIVERY, CRM]) await say(ref);
    db.fired.length = 0;

    /** What the page of Delivery shows; it can always be drawn. */
    const inDelivery = async () => {
        const { model } = (await models.read(DELIVERY)).unwrap().state;
        (await models.drawModel(DELIVERY, { lastAttempt: true })).unwrap();
        const actor = model.elements.find((e) => e.kind === "actor")!;
        const command = model.elements.find((e) => e.kind === "command")!;
        return {
            known: knownFields(model, actor).map((k) => `${k.field.name} ${k.field.type} ${k.saidIn?.title}`),
            origins: suppliedByActors(model, command).flatMap((s) => s.fields.map((f) => f.origin)),
        };
    };
    const drawnAgain = () =>
        db.fired
            .splice(0)
            .filter((e) => e.name === "fireOriginalChanged")
            .map((e) => (e.ref as ModelRef).model)
            .toSorted();
    return { db, rooms, models, say, inDelivery, drawnAgain, admin: adminService({ transactions }), transactions };
}

const FROM_ORDER = { known: ["customer ID id Order"], origins: ["from_actor" as SuppliedOrigin] };
const NOT_SAID = { known: [] as string[], origins: ["unknown"] as SuppliedOrigin[] };

describe("what a Model says about an Actor, in the other Models of the Room", () => {
    test("shows there at once, also after Undo, and is stored only where it was said", async () => {
        const { db, models, say, inDelivery, drawnAgain } = await setUp([removed]);
        const stored = structuredClone(db.model(DELIVERY)!);
        expect(await inDelivery()).toEqual(FROM_ORDER);
        await say(ORDER);
        expect(drawnAgain()).toEqual([2, 3]);
        expect(await inDelivery()).toEqual(NOT_SAID);
        (await models.undo(ORDER)).unwrap();
        expect(drawnAgain()).toEqual([2, 3]);
        expect(await inDelivery()).toEqual(FROM_ORDER);
        expect(db.model(DELIVERY)!.state).toEqual(stored.state);
    });

    test("goes away with Take off and comes back with Hang back", async () => {
        const { rooms, inDelivery, drawnAgain } = await setUp();
        (await rooms.takeOff(ORDER)).unwrap();
        expect(drawnAgain()).toEqual([2, 3]);
        expect(await inDelivery()).toEqual(NOT_SAID);
        (await rooms.hangBack(ORDER)).unwrap();
        expect(drawnAgain()).toEqual([2, 3]);
        expect(await inDelivery()).toEqual(FROM_ORDER);
    });

    test("goes away with Erase, and Statements and Undo here still work", async () => {
        const { rooms, admin, models, say, inDelivery } = await setUp([
            { op: "add_element", id: "e", kind: "domain_event", label: "Delivery Confirmed" },
        ]);
        (await rooms.takeOff(ORDER)).unwrap();
        (await admin.eraseModel(1, 1, "Order")).unwrap();
        expect(await inDelivery()).toEqual(NOT_SAID);
        await say(DELIVERY);
        (await models.undo(DELIVERY)).unwrap();
        expect(await inDelivery()).toEqual(NOT_SAID);
    });

    test("isn't changed from here: the summary says where to dictate it", async () => {
        const { say, inDelivery } = await setUp([{ op: "remove_field", id: "m1/known" }]);
        expect(await say(DELIVERY)).toContain("“Order”");
        expect(await inDelivery()).toEqual(FROM_ORDER);
    });

    test("stops a strict Blueprint while another Model says a different type, until one gives in", async () => {
        const { say, inDelivery, transactions } = await setUp([knownAs("text")], [removed]);
        const twoTypes = async () => {
            const result = await blueprintService({ transactions }).exportBoundedContexts(DELIVERY, {
                boundedContexts: [2],
                models: [],
                archetypes: ["web application"],
                strict: true,
            });
            return JSON.stringify(result.unwrapErr()).includes('"two different types"');
        };
        expect(await twoTypes()).toBe(false);
        await say(CRM);
        expect((await inDelivery()).origins).toEqual(["unknown"]);
        expect(await twoTypes()).toBe(true);
        await say(CRM);
        expect(await inDelivery()).toEqual(FROM_ORDER);
        expect(await twoTypes()).toBe(false);
    });
});

describe("what the Actors of the same Command supply in different Models", () => {
    /** In "CRM", the Support Agent issues Confirm Delivery too. */
    const AGENT: Change[] = [
        { op: "add_element", id: "own", kind: "component", label: "Customer File" },
        { op: "add_element", id: "agent", kind: "actor", label: "Support Agent" },
        { op: "add_element", id: "again", kind: "command", label: "Confirm Delivery" },
        { op: "add_link", from: "agent", to: "again" },
        { op: "set_reference", id: "again", model: 2, original: "confirm" },
    ];
    const says = (actor: string, of: string, field: string): Change => ({
        op: "set_actor_origin",
        actor,
        of,
        field,
        origin: "entered",
    });
    const setUpAgent = async (...later: Change[][]) => {
        const all = await setUp(AGENT, ...later);
        await all.say(CRM);
        all.drawnAgain();
        const inCrm = async () => {
            const { model } = (await all.models.read(CRM)).unwrap().state;
            const command = model.elements.find((e) => e.id === "again")!;
            return suppliedByActors(model, command).flatMap(({ actor, fields }) =>
                fields.map((f) => `${actor.label} ${f.field.name}: ${f.origin} ${f.question?.why ?? "-"}`),
            );
        };
        return { ...all, inCrm };
    };
    const ASKED = ["Support Agent customer ID: unknown not_known"];

    test("are compared until the other Model is taken off or erased, and each Model is drawn again", async () => {
        const { rooms, admin, inCrm, drawnAgain } = await setUpAgent();
        expect(await inCrm()).toEqual(ASKED);
        (await rooms.takeOff(DELIVERY)).unwrap();
        expect(drawnAgain()).toContain(3);
        expect(await inCrm()).toEqual([]);
        (await rooms.hangBack(DELIVERY)).unwrap();
        expect(drawnAgain()).toContain(3);
        expect(await inCrm()).toEqual(ASKED);
        // The open one counts for itself, also while it is taken off.
        (await rooms.takeOff(CRM)).unwrap();
        expect(await inCrm()).toEqual(ASKED);
        (await rooms.hangBack(CRM)).unwrap();
        (await rooms.takeOff(DELIVERY)).unwrap();
        (await admin.eraseModel(1, 2, "Delivery")).unwrap();
        expect(await inCrm()).toEqual([]);
    });

    test("close and open the Gap with a decision there and its Undo", async () => {
        const { models, say, inCrm, drawnAgain } = await setUpAgent([says("c", "confirm", "by")]);
        await say(DELIVERY);
        expect(drawnAgain()).toContain(3);
        expect(await inCrm()).toEqual([]);
        (await models.undo(DELIVERY)).unwrap();
        expect(drawnAgain()).toContain(3);
        expect(await inCrm()).toEqual(ASKED);
    });

    test("are decided in one Model only, and stop its strict Blueprint until then, also if it is exported alone", async () => {
        const { db, say, inCrm, transactions } = await setUpAgent([says("agent", "again", "customer ID")]);
        const delivery = structuredClone(db.model(DELIVERY)!.state);
        const isStopped = async () => {
            const result = await blueprintService({ transactions }).exportBoundedContexts(CRM, {
                boundedContexts: [],
                models: [CRM.model],
                archetypes: ["web application"],
                strict: true,
            });
            return JSON.stringify(result.isErr() ? result.error : "").includes(
                "issued by Actor “Support Agent”, field “customer ID”",
            );
        };
        expect(await isStopped()).toBe(true);
        await say(CRM);
        expect(await inCrm()).toEqual(["Support Agent customer ID: entered -"]);
        expect(await isStopped()).toBe(false);
        expect(db.model(DELIVERY)!.state).toEqual(delivery);
    });
});

describe("a strict Blueprint", () => {
    const EMPLOYEE_ID = { name: "employee ID", type: "id", identifies: "Employee" } as const;
    /** A Manager who is known by the employee ID promotes an employee, or sees the file of one. Everything else is decided. */
    const PROMOTE: Change[] = [
        { op: "set_title", title: "Promotion" },
        { op: "add_element", id: "manager", kind: "actor", label: "Manager" },
        { op: "add_field", id: "known", of: "manager", ...EMPLOYEE_ID },
        { op: "add_element", id: "employee", kind: "component", label: "Employee" },
        { op: "add_field", id: "level", of: "employee", name: "level", type: "whole_number" },
        { op: "add_element", id: "promote", kind: "command", label: "Promote Employee" },
        { op: "add_link", from: "manager", to: "promote" },
        { op: "add_link", from: "promote", to: "employee" },
        { op: "add_field", id: "whom", of: "promote", ...EMPLOYEE_ID },
        { op: "add_field", id: "new-level", of: "promote", name: "level", type: "whole_number" },
        { op: "add_element", id: "promoted", kind: "domain_event", label: "Employee Promoted" },
        { op: "add_link", from: "employee", to: "promoted", command: "promote" },
        { op: "add_field", id: "who", of: "promoted", ...EMPLOYEE_ID },
        { op: "add_field", id: "its-level", of: "promoted", name: "level", type: "whole_number" },
    ];
    const FILE: Change[] = [
        { op: "add_element", id: "file", kind: "read_model", label: "Employee File" },
        { op: "add_link", from: "promoted", to: "file" },
        { op: "add_link", from: "file", to: "manager" },
        { op: "add_field", id: "shown-level", of: "file", name: "level", type: "whole_number" },
        { op: "add_field", id: "found-by", of: "file", part: "inputs", ...EMPLOYEE_ID },
    ];
    const entered = (of: string, field: string): Change => ({
        op: "set_actor_origin",
        actor: "manager",
        of,
        field,
        origin: "entered",
    });

    test.each<[string, Change[], Change, string]>([
        [
            "a Command",
            PROMOTE,
            entered("promote", "whom"),
            "Command “Promote Employee” issued by Actor “Manager”, field “employee ID”",
        ],
        [
            "the Lookup of a Read Model",
            [...PROMOTE, entered("promote", "whom"), ...FILE],
            entered("file", "found-by"),
            "Lookup of Read Model “Employee File” seen by Actor “Manager”, field “employee ID”",
        ],
    ])("isn't made while it is unclear what the Actor supplies for %s", async (_, changes, decision, where) => {
        const { say, transactions } = await setUp(changes, [decision]);
        const strictly = () =>
            blueprintService({ transactions }).exportBoundedContexts(CRM, {
                boundedContexts: [],
                models: [CRM.model],
                archetypes: ["web application", "CLI"],
                strict: true,
            });
        await say(CRM);
        const stopped = JSON.stringify((await strictly()).unwrapErr());
        expect(stopped).toContain(where);
        expect(stopped.split('"reason":')).toHaveLength(2);
        await say(CRM);
        expect((await strictly()).unwrap().text).toContain('"employee ID"');
    });

    test("isn't made while two Models contradict each other about what an Actor supplies", async () => {
        const PROMOTE_TOO: Change[] = [
            ...named("Review").slice(0, 1),
            { op: "add_element", id: "boss", kind: "actor", label: "Manager" },
            { op: "add_element", id: "again", kind: "command", label: "Promote Employee" },
            { op: "set_reference", id: "again", model: 3, original: "promote" },
            { op: "add_link", from: "boss", to: "again" },
        ];
        const inReview = (origin: "entered" | "from_actor"): Change => ({
            op: "set_actor_origin",
            actor: "boss",
            of: "again",
            field: "employee ID",
            origin,
        });
        const { say, transactions } = await setUp(
            [...PROMOTE, entered("promote", "whom")],
            [...PROMOTE_TOO, inReview("from_actor")],
            [inReview("entered")],
        );
        // Order is in the same Bounded Context, and Delivery in another one.
        const strictly = () =>
            blueprintService({ transactions }).exportBoundedContexts(CRM, {
                boundedContexts: [1],
                models: [],
                archetypes: ["web application"],
                strict: true,
            });
        await say(CRM);
        expect((await strictly()).isOk()).toBe(true);
        await say(ORDER);
        const reason = "origin unknown";
        const { undecided } = (await strictly()).unwrapErr() as NotDecided;
        expect(undecided.map(({ name, places }) => ({ name, places }))).toEqual([
            {
                name: "Review",
                places: [
                    {
                        kind: "gap",
                        where: "Command “Promote Employee” from “Promotion” issued by Actor “Manager”, field “employee ID”",
                        reason,
                    },
                ],
            },
            {
                name: "Promotion",
                places: [
                    {
                        kind: "gap",
                        where: "Command “Promote Employee” issued by Actor “Manager”, field “employee ID”",
                        reason,
                    },
                ],
            },
        ]);
        await say(ORDER);
        expect((await strictly()).isOk()).toBe(true);
    });
});
