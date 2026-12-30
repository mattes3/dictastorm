import { describe, expect, test } from "bun:test";
import { suppliedByActors } from "./actors";
import type { BoundedContext } from "./bounded-contexts";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { gapsOf } from "./gaps";
import { generatePuml } from "./generator";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model, type Note } from "./model";
import { dependsOnRoom, modelsShownDifferently, otherModels, type RoomModel, resolveReferences } from "./references";
import { undecidedIn, undecidedPlaces } from "./undecided";

const ORDER = 1;
const DELIVERY = 2;
const CRM = 3;
const LOGISTICS: BoundedContext = { number: 2, name: "Logistics" };

const id = (id: string, of: string, name: string, identifies = "Customer"): Change => ({
    op: "add_field",
    id,
    of,
    name,
    type: "id",
    identifies,
});
const text = (id: string, of: string, name: string): Change => ({ op: "add_field", id, of, name, type: "text" });
const title = (title: string): Change => ({ op: "set_title", title });
const actor = (id: string, label = "Customer"): Change => ({ op: "add_element", id, kind: "actor", label });

/** A Model that has the Customer and says these things about it. */
const describing = (name: string, ...changes: Change[]): Model =>
    applyChanges(emptyModel(), [title(name), actor("c"), ...changes]);
const order = (...changes: Change[]) => describing("Order", id("known", "c", "customer ID"), ...changes);
/** The Customer changes the delivery and gives a sender. Nothing here says what they are known by. */
const DELIVERIES = applyChanges(emptyModel(), [
    title("Delivery"),
    actor("a", "customer"),
    { op: "add_element", id: "change", kind: "command", label: "Change Delivery" },
    { op: "add_element", id: "delivery", kind: "component", label: "Delivery" },
    { op: "add_link", from: "a", to: "change" },
    { op: "add_link", from: "change", to: "delivery" },
    id("cid", "change", "Customer ID"),
    id("sender", "change", "sender ID"),
]);

const at = (number: number, model: Model, more: Partial<RoomModel> = {}): RoomModel => ({
    number,
    boundedContext: DEFAULT_CONTEXT,
    model,
    ...more,
});
const room = (...others: RoomModel[]) => [...others, at(DELIVERY, DELIVERIES, { boundedContext: LOGISTICS })];
const shown = (models: RoomModel[], number = DELIVERY) =>
    resolveReferences(models.find((m) => m.number === number)!.model, models, number);
const change = (models: RoomModel[], changes: Change[], number = DELIVERY) =>
    applyWithNotes(models.find((m) => m.number === number)!.model, changes, { room: { number, models } });
const changed = (models: RoomModel[], changes: Change[], number = DELIVERY): RoomModel[] => {
    const { model } = change(models, changes, number);
    return models.map((m) => (m.number === number ? { ...m, model } : m));
};
/** Where the two fields of Change Delivery come from. */
const supplied = (models: RoomModel[]) => {
    const model = shown(models);
    const command = model.elements.find((e) => e.id === "change")!;
    return suppliedByActors(model, command)[0]?.fields.map(
        (f) => `${f.field.name}: ${f.origin}${f.fromField ? ` ${f.fromField.name}` : ""}`,
    );
};
const reasons = (models: RoomModel[], number: number) =>
    gapsOf(shown(models, number))
        .filter((g) => g.reason === "two different types")
        .map((g) => g.field);
const FROM_ORDER = ["Customer ID: from_actor customer ID", "sender ID: entered"];
const SENDER: Change = {
    op: "set_actor_origin",
    actor: "a",
    of: "change",
    field: "sender",
    origin: "from_actor",
    fromField: "customer ID",
};

describe("what another Model of the Room says about an Actor of the same name", () => {
    test("holds here too, across Bounded Contexts", () => {
        expect(supplied(room(at(ORDER, order())))).toEqual(FROM_ORDER);
    });

    test("doesn't hold for an Actor with another name", () => {
        const agent = applyChanges(order(), [{ op: "rename_element", id: "c", label: "Support Agent" }]);
        expect(supplied(room(at(ORDER, agent)))).toBeUndefined();
    });

    test("adds up over several Models, and the same field with the same type is one", () => {
        const crm = describing("CRM", id("k", "c", "Customer ID"), id("s", "c", "sender ID"));
        const models = room(at(ORDER, order()), at(CRM, crm));
        expect(supplied(models)).toEqual([FROM_ORDER[0]!, "sender ID: from_actor sender ID"]);
        expect([ORDER, DELIVERY, CRM].flatMap((n) => reasons(models, n))).toEqual([]);
        expect(generatePuml(shown(models), [])).toContain("2 fields");
    });

    test("counts only while the Model hangs on a Wall", () => {
        expect(supplied(room(at(ORDER, order(), { takenOff: true })))).toBeUndefined();
        const open = [at(DELIVERY, changed(room(), [id("own", "a", "customer ID")])[0]!.model, { takenOff: true })];
        expect(supplied(open)).toEqual(FROM_ORDER);
    });

    test("is no part of the Model itself", () => {
        const models = room(at(ORDER, order()));
        expect(shown(room())).toEqual(DELIVERIES);
        expect(DELIVERIES.elements.some((e) => "knownElsewhere" in e)).toBe(false);
        expect(dependsOnRoom(DELIVERIES)).toBe(true);
        const without = room(at(ORDER, order({ op: "remove_field", id: "known" })));
        expect(modelsShownDifferently(models, without)).toEqual([ORDER, DELIVERY]);
    });

    test("has what an ID refers to as this Model sees it, and no Value Object of another Model", () => {
        const there = order(
            { op: "add_element", id: "customers", kind: "component", label: "Customer" },
            { op: "add_ddd_element", id: "address", belongsTo: "customers", kind: "value_object", name: "Address" },
            text("street", "address", "street"),
            { op: "add_field", id: "home", of: "c", name: "home", type: "ddd_element", holds: "address" },
            {
                op: "change_field",
                id: "known",
                name: "customer ID",
                type: "id",
                identifies: "Customer",
                refersTo: "customers",
            },
        );
        const [known] = shown(room(at(ORDER, there))).elements[0]!.knownElsewhere!;
        expect(known).toMatchObject({ model: ORDER, title: "Order" });
        expect(known!.fields).toMatchObject([
            { id: "m1/known", refersTo: { model: ORDER, target: { name: "Customer" } } },
            { id: "m1/home", type: "group", fields: [{ name: "street" }] },
        ]);
        expect(known!.fields[1]).not.toHaveProperty("held");
    });
});

describe("two different types for one field of an Actor", () => {
    const crm = at(CRM, describing("CRM", text("k", "c", "customer ID")));
    const models = room(at(ORDER, order()), crm);

    test("are a Gap in each Model that describes it, and only there", () => {
        expect(reasons(models, ORDER)).toEqual(["known"]);
        expect(reasons(models, CRM)).toEqual(["k"]);
        expect(reasons(models, DELIVERY)).toEqual([]);
    });

    test("supply no value in any Model, and never say that it is entered", () => {
        // The sender ID waits: it is entered once the customer ID comes from the Actor.
        expect(supplied(models)).toEqual(["Customer ID: unknown", "sender ID: unknown"]);
        expect(gapsOf(shown(models)).map((g) => g.field)).not.toContain("sender");
        const said = changed(models, [SENDER]);
        expect(supplied(said)).toEqual(["Customer ID: unknown", "sender ID: unknown"]);
    });

    test("don't change what was dictated without the field", () => {
        const said = changed(models, [{ ...SENDER, field: "cid", origin: "entered", fromField: "" }]);
        expect(supplied(said)![0]).toBe("Customer ID: entered");
    });

    test("are closed by the same type, or once only one Model says it", () => {
        const same: Change = { op: "change_field", id: "k", name: "customer ID", type: "id", identifies: "Customer" };
        for (const c of [same, { op: "remove_field", id: "k" } as const]) {
            const closed = changed(models, [c], CRM);
            expect(reasons(closed, ORDER)).toEqual([]);
            expect(supplied(closed)).toEqual(FROM_ORDER);
        }
        expect(supplied(room(at(ORDER, order()), { ...crm, takenOff: true }))).toEqual(FROM_ORDER);
    });

    test("are no Gap while one of them is undecided, which is a Gap of its own", () => {
        const undecided = describing("CRM", { op: "add_field", id: "k", of: "c", name: "customer ID" });
        const both = room(at(ORDER, order()), at(CRM, undecided));
        expect(reasons(both, ORDER)).toEqual([]);
        expect(gapsOf(shown(both, CRM)).map((g) => g.reason)).toEqual(["type undecided"]);
        expect(supplied(both)).toEqual(FROM_ORDER);
    });

    test("count once in an export without the Models that describe them", () => {
        const model = shown(models);
        const isChosen = (n: number) => n === DELIVERY;
        const places = undecidedPlaces(model, undecidedIn(model, isChosen)).filter(
            (p) => p.kind === "gap" && p.reason === "two different types",
        );
        expect(places).toEqual([
            {
                kind: "gap",
                where: "Actor “customer” from “Order”, field “customer ID”",
                reason: "two different types",
            },
        ]);
        const all = undecidedIn(model, () => true);
        expect(all.gaps.filter((g) => g.reason === "two different types")).toEqual([]);
    });
});

describe("a dictated origin with a field said in another Model", () => {
    const models = room(at(ORDER, order()));
    const said = changed(models, [SENDER]);
    const FROM_BOTH = [FROM_ORDER[0]!, "sender ID: from_actor customer ID"];

    test("is stored with the ID that the field has here", () => {
        expect(supplied(said)).toEqual(FROM_BOTH);
        expect(said[1]!.model.ddd?.actorOrigins).toMatchObject([{ field: "sender", fromField: "m1/known" }]);
        expect(supplied(changed(models, [{ ...SENDER, fromField: "m1/known" }]))).toEqual(FROM_BOTH);
    });

    test("is refused if no Model that counts says the field", () => {
        const off = models.map((m) => (m.number === ORDER ? { ...m, takenOff: true } : m));
        expect(() => change(off, [SENDER])).toThrow(/has no field "customer ID"/);
    });

    const withOrder = (there: RoomModel[]) => [...there, said[1]!];
    test.each<[string, RoomModel[]]>([
        ["Take off", [at(ORDER, order(), { takenOff: true })]],
        ["Undo", [at(ORDER, describing("Order"))]],
        ["Erase", []],
    ])("rests after %s in the other Model, without an error, and counts again afterwards", (_, there) => {
        const without = withOrder(there);
        expect(supplied(without)).toEqual(["Customer ID: entered", "sender ID: unknown"]);
        const later = changed(without, [title("Deliveries")]);
        const back = [at(ORDER, order()), later.find((m) => m.number === DELIVERY)!];
        expect(supplied(back)).toEqual(FROM_BOTH);
    });

    test("goes on with another Model that says the same field", () => {
        const crm = at(CRM, describing("CRM", id("k", "c", "customer ID")));
        expect(supplied(withOrder([at(ORDER, order(), { takenOff: true }), crm]))).toEqual(FROM_BOTH);
    });

    test("goes on with another Model when the field is removed here", () => {
        const own = changed(changed(models, [id("own", "a", "customer ID")]), [{ ...SENDER, fromField: "own" }]);
        expect(own[1]!.model.ddd?.actorOrigins).toMatchObject([{ fromField: "own" }]);
        expect(supplied(changed(own, [{ op: "remove_field", id: "own" }]))).toEqual(FROM_BOTH);
    });
});

describe("a Statement about a field of an Actor that another Model said", () => {
    const models = room(at(ORDER, order()));
    const NOTE: Note = { kind: "saidElsewhere", actor: "customer", field: "customer ID", models: ["Order"] };

    test.each<[string, Change]>([
        ["changes", { op: "change_field", id: "m1/known", name: "customer ID", type: "text" }],
        ["removes", { op: "remove_field", id: "m1/known" }],
    ])("changes nothing when it %s it, and says where to dictate it", (_, c) => {
        const { model, notes, nothingDone } = change(models, [c]);
        expect(model).toEqual(DELIVERIES);
        expect(notes).toEqual([NOTE]);
        expect(nothingDone).toBe(true);
    });

    test("doesn't add to a group that another Model said", () => {
        const grouped = room(at(ORDER, order({ op: "add_field", id: "g", of: "c", name: "address", type: "group" })));
        const inside: Change[] = [
            { ...text("n", "a", "name"), parent: "m1/g" } as Change,
            { op: "change_field", id: "n", name: "street", type: "text" },
        ];
        const { model, notes } = change(grouped, inside);
        expect(model).toEqual(DELIVERIES);
        expect(notes).toEqual([{ ...NOTE, field: "address" }]);
    });

    test("says so too when the field is removed here but still said there", () => {
        const own = changed(models, [id("own", "a", "Customer ID")]);
        const { notes, nothingDone } = change(own, [{ op: "remove_field", id: "own" }]);
        expect(notes).toEqual([{ ...NOTE, field: "Customer ID" }]);
        expect(nothingDone).toBe(false);
    });

    test("is possible for Claude, because it knows the Actors of the Models that count", () => {
        const [known] = otherModels(DELIVERY, models);
        expect(known!.actors).toMatchObject([{ name: "Customer", fields: [{ id: "m1/known", name: "customer ID" }] }]);
        const off = otherModels(DELIVERY, room(at(ORDER, order(), { takenOff: true })));
        expect(off[0]).not.toHaveProperty("actors");
        expect(otherModels(ORDER, models)[0]).not.toHaveProperty("actors");
    });
});
