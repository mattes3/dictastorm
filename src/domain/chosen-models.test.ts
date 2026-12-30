import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { type Blueprint, blueprintOf, blueprintText } from "./blueprint";
import { canChoose, choices, choose, modelsOf } from "./chosen-models";
import { gapsOf } from "./gaps";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { DELIVERY, MENU, ORDER, pizzaRoomWithDelivery } from "./pizza-models";
import { type RoomModel, resolveReferences } from "./references";
import SCHEMA from "./schemas/blueprint/4.json";

const ROOM = pizzaRoomWithDelivery();
const exported = (numbers: number[], room = ROOM) => blueprintOf(choose(numbers, room));
const modelIn = (blueprint: Blueprint, number: number) => blueprint.models.find((m) => m.id === `m${number}`)!;
const named = <T extends { name: string }>(list: T[], name: string) => list.find((x) => x.name === name)!;
/** The Room after more changes to one of its Models. */
const changed = (number: number, ...changes: Change[]): RoomModel[] =>
    ROOM.map((m) => (m.number === number ? { ...m, model: applyChanges(m.model, changes) } : m));

/** Every ID that leads out of the Blueprint, though nothing beside it says so. */
function danglingIds(blueprint: Blueprint): string[] {
    const own = new Set<string>();
    const leadTo = new Set<string>();
    const visit = (value: unknown, key = "", at: Record<string, unknown> = {}) => {
        if (typeof value === "string" && /^m\d+(\/|$)/.test(value)) {
            if (key === "id") own.add(value);
            else if (!at.outsideThisExport) leadTo.add(value);
        } else if (Array.isArray(value)) for (const v of value) visit(v, key, at);
        else if (value && typeof value === "object") {
            for (const [k, v] of Object.entries(value)) visit(v, k, value as Record<string, unknown>);
        }
    };
    visit([blueprint.models, blueprint.platforms]);
    return [...leadTo].filter((id) => !own.has(id));
}

describe("a Blueprint of several Models", () => {
    test("is the same file in whatever order the Models were ticked, also twice", () => {
        const text = blueprintText(exported([MENU, ORDER, DELIVERY]));
        expect(blueprintText(exported([DELIVERY, MENU, ORDER]))).toBe(text);
        expect(blueprintText(exported([ORDER, DELIVERY, MENU, ORDER]))).toBe(text);
        expect(exported([DELIVERY, MENU]).models.map((m) => m.title)).toEqual(["Menu", "Delivery"]);
    });

    test("keeps to the schema and has no ID that leads nowhere, whichever Models are in it", () => {
        const validate = new Ajv2020({ allowUnionTypes: true }).compile(SCHEMA);
        for (const numbers of [
            [MENU],
            [ORDER],
            [DELIVERY],
            [MENU, ORDER],
            [ORDER, DELIVERY],
            [MENU, ORDER, DELIVERY],
        ]) {
            const blueprint = exported(numbers);
            validate(JSON.parse(blueprintText(blueprint)));
            expect(validate.errors).toBeNull();
            expect(danglingIds(blueprint)).toEqual([]);
        }
    });

    test("leads from a reference to the original, and has its fields only there", () => {
        const both = exported([MENU, ORDER]);
        expect(named(modelIn(both, ORDER).eventStorming.readModels, "Menu")).toEqual({
            id: "m7/r1",
            name: "Menu",
            refersTo: "m4/r1",
            seenBy: [{ actor: "m7/a1", toIssue: "m7/c1" }],
        });
        expect(JSON.stringify(both.models)).not.toContain('"refersToName"');
        // The Projection of the Shopping Cart reads the original.
        const [cart] = modelIn(both, ORDER).ddd.components.flatMap((m) => m.application.readModels);
        expect(cart!.projections[0]!.reads).toEqual(["m4/r1"]);
    });

    test("has the insides of the Policies of a Model without Components once another Model has one", () => {
        const policies = (numbers: number[]) => modelIn(exported(numbers), DELIVERY).ddd.policies.map((m) => m.from);
        expect(policies([DELIVERY])).toEqual([]);
        expect(policies([ORDER, DELIVERY])).toEqual(["m9/p1", "m9/p2", "m9/p3"]);
        const [book, again] = modelIn(exported([ORDER, DELIVERY]), DELIVERY).ddd.policies;
        expect(book!.application.applicationServices[0]!.operations).toEqual([
            {
                id: "m9/p1/on-e1",
                from: "m9/p1",
                name: "On Order Placed",
                input: "m9/e1",
                issues: ["m9/c1"],
                steps: ["Book one courier for the whole order."],
            },
        ]);
        expect(again!.application.applicationServices[0]!.operations[0]).toMatchObject({ issues: ["m9/c2"] });
    });
});

describe("what is outside a Blueprint", () => {
    const delivery = modelIn(exported([DELIVERY]), DELIVERY).eventStorming;

    test("is in it as far as the chosen Models refer to it: name, fields and the Title of its Model", () => {
        const id = (name: string, element: string, refersToName: string) => ({
            name: `${name} ID`,
            type: "ID",
            identifies: refersToName,
            refersTo: element,
            outsideThisExport: true as const,
            refersToName,
        });
        const text = (name: string) => ({ name, type: "text" });
        expect(named(delivery.domainEvents, "Order Placed")).toEqual({
            id: "m9/e1",
            name: "Order Placed",
            refersTo: "m7/e2",
            outsideThisExport: true,
            model: "Order a Pizza",
            boundedContextName: "Default context",
            updates: [],
            triggers: ["m9/p1"],
            fields: [
                id("order", "m7/k2/aggregate", "Order"),
                {
                    name: "lines",
                    list: true,
                    fields: [id("pizza", "m4/pizza", "Pizza"), { name: "quantity", type: "whole number" }],
                },
                { name: "delivery address", fields: [text("street"), text("postal code"), text("city")] },
            ],
        });
        expect(JSON.stringify(delivery)).not.toContain("marks");
    });

    test("has the Value Objects in its fields written out", () => {
        const room = changed(DELIVERY, { op: "add_element", id: "r1", kind: "read_model", label: "Shopping Cart" });
        const withReference = room.map((m) =>
            m.number === DELIVERY
                ? {
                      ...m,
                      model: applyChanges(m.model, [{ op: "set_reference", id: "r1", model: ORDER, original: "r2" }], {
                          room: { number: DELIVERY, models: room },
                      }),
                  }
                : m,
        );
        const [cart] = modelIn(exported([DELIVERY], withReference), DELIVERY).eventStorming.readModels;
        expect(cart!.fields![0]).toMatchObject({ name: "lines", fields: [{ name: "pizza ID" }, { name: "quantity" }] });
        expect(cart!.fields![0]).not.toHaveProperty("holds");
    });

    test("is marked as a Gap once the original was removed, or where it has one itself", () => {
        const removed = exported([DELIVERY], changed(ORDER, { op: "remove_element", id: "e2" }));
        expect(named(modelIn(removed, DELIVERY).eventStorming.domainEvents, "Order Placed")).toMatchObject({
            outsideThisExport: true,
            marks: [{ mark: "gap", reason: "original removed" }],
        });
        const undecided = exported([DELIVERY], changed(ORDER, { op: "add_field", id: "x", of: "e2", name: "tip" }));
        const { fields } = named(modelIn(undecided, DELIVERY).eventStorming.domainEvents, "Order Placed");
        expect(fields!.at(-1)).toEqual({ name: "tip", marks: [{ mark: "gap", reason: "type undecided" }] });
    });

    test("is named where it refers to a Domain Event or a Command, but not once it is chosen too", () => {
        const outside = [{ model: "Delivery", outsideThisExport: true as const }];
        const { commands, domainEvents } = modelIn(exported([MENU, ORDER]), ORDER).eventStorming;
        expect(named(domainEvents, "Order Placed").referredToBy).toEqual(outside);
        // Only a Policy there issues it.
        expect(named(commands, "Place Order").referredToBy).toEqual(outside);
        expect([...commands, ...domainEvents].filter((e) => e.referredToBy)).toHaveLength(2);
        expect(JSON.stringify(exported([ORDER, DELIVERY]).models)).not.toContain("referredToBy");
    });

    test("is named by its number while it has no Title", () => {
        const untitled = ROOM.map((m) => (m.number === MENU ? m : { ...m, model: { ...m.model, title: null } }));
        const { domainEvents } = modelIn(exported([ORDER], untitled), ORDER).eventStorming;
        expect(named(domainEvents, "Order Placed").referredToBy![0]!.model).toBe("Model 9");
        const its = modelIn(exported([DELIVERY], untitled), DELIVERY).eventStorming.domainEvents;
        expect(named(its, "Order Placed").model).toBe("Model 7");
    });
});

/** The Room of the pizza shop, with these Models in the Bounded Context "Delivery" instead of the default one. */
const DELIVERY_CONTEXT = { number: 2, name: "Delivery Service" };
const divided = (room: RoomModel[] = ROOM, inDelivery = [DELIVERY]): RoomModel[] =>
    room.map((m) => (inDelivery.includes(m.number) ? { ...m, boundedContext: DELIVERY_CONTEXT } : m));

describe("the Bounded Contexts of a Blueprint", () => {
    test("are listed with their Models, and each Model says which one it belongs to", () => {
        const both = exported([DELIVERY, MENU, ORDER], divided());
        expect(both.boundedContexts).toEqual([
            { id: "b1", name: "Default context", modules: [], models: ["m4", "m7"] },
            { id: "b2", name: "Delivery Service", modules: [], models: ["m9"] },
        ]);
        expect(both.models.map((m) => m.boundedContext)).toEqual(["b1", "b1", "b2"]);
        // In the order of their numbers, not of their Models.
        const swapped = exported([MENU, ORDER, DELIVERY], divided(ROOM, [MENU]));
        expect(swapped.boundedContexts.map((b) => [b.id, b.models])).toEqual([
            ["b1", ["m7", "m9"]],
            ["b2", ["m4"]],
        ]);
    });

    test("are named at each Element whose original is in another one that isn't exported", () => {
        const { domainEvents, commands } = modelIn(exported([DELIVERY], divided()), DELIVERY).eventStorming;
        const outside = { model: "Order a Pizza", boundedContextName: "Default context" };
        expect(named(domainEvents, "Order Placed")).toMatchObject(outside);
        expect(named(commands, "Place Order")).toMatchObject(outside);
        const text = blueprintText(exported([MENU, ORDER, DELIVERY], divided()));
        expect(text).not.toContain('"boundedContextName"');
    });

    test("change nothing else in a Blueprint of the same Models", () => {
        const rest = (blueprint: Blueprint) => ({
            ...blueprint,
            boundedContexts: [],
            models: blueprint.models.map((m) => ({ ...m, boundedContext: "" })),
        });
        expect(rest(exported([MENU, ORDER, DELIVERY], divided()))).toEqual(rest(exported([MENU, ORDER, DELIVERY])));
    });

    test("call each other directly: a Policy needs no Gateway for a Command of another one in the export", () => {
        const gateways = (numbers: number[]) =>
            exported(numbers, divided()).platforms[0]!.adapters.filter((a) => a.kind === "Gateway");
        expect(gateways([MENU, ORDER, DELIVERY]).flatMap((g) => ("operations" in g ? g.operations : []))).toEqual([
            "m7/c3",
            "m9/c1",
            "m9/c3",
        ]);
    });
});

describe("a dictated System with the name of a Bounded Context", () => {
    /** "Order a Pizza" sends "Bake Pizza" to the System "Kitchen", whose Domain Event triggers a Policy there. */
    const withKitchen = (name = "KITCHEN"): RoomModel[] =>
        ROOM.map((m) => (m.number === MENU ? { ...m, boundedContext: { number: 3, name } } : m));
    const kitchenIn = (blueprint: Blueprint) => named(modelIn(blueprint, ORDER).eventStorming.systems, "Kitchen");
    const adapters = (blueprint: Blueprint) =>
        blueprint.platforms[0]!.adapters.filter((a) => a.kind === "Gateway" || a.kind === "Inbound Event Adapter");

    test("is that Bounded Context, ignoring case, so it is no other System", () => {
        const both = exported([MENU, ORDER], withKitchen());
        expect(kitchenIn(both)).toMatchObject({ id: "m7/s1", boundedContext: "b3" });
        // Its Domain Events come over the event bus of the application.
        expect(adapters(both)).toEqual([]);
        expect(both.platforms[0]!.adapters).toContainEqual({
            kind: "event subscription adapter",
            domainEvent: "m7/e3",
            calls: ["m7/p2/on-e3"],
        });
        const validate = new Ajv2020({ allowUnionTypes: true }).compile(SCHEMA);
        validate(JSON.parse(blueprintText(both)));
        expect(validate.errors).toBeNull();
    });

    test("stays another System while that one isn't exported, or has another name", () => {
        for (const blueprint of [
            exported([ORDER], withKitchen()),
            exported([MENU, ORDER], withKitchen("Kitchen Care")),
        ]) {
            expect(kitchenIn(blueprint)).not.toHaveProperty("boundedContext");
            expect(adapters(blueprint).map((a) => a.kind)).toEqual(["Inbound Event Adapter", "Gateway"]);
        }
    });

    test("leaves open which Command of it is meant, if the Model has a Component", () => {
        const marks = (blueprint: Blueprint, number: number, command: string) =>
            named(modelIn(blueprint, number).eventStorming.commands, command).marks;
        const notNamed = [{ mark: "gap" as const, reason: "original not named" as const }];
        expect(marks(exported([MENU, ORDER], withKitchen()), ORDER, "Bake Pizza")).toEqual(notNamed);
        // Also if the other one isn't exported.
        expect(marks(exported([ORDER], withKitchen()), ORDER, "Bake Pizza")).toEqual(notNamed);
        expect(marks(exported([MENU, ORDER]), ORDER, "Bake Pizza")).toBeUndefined();
        // "Delivery" has no Component, so it is only an overview.
        const courier = ROOM.map((m) =>
            m.number === MENU ? { ...m, boundedContext: { number: 3, name: "Courier Service" } } : m,
        );
        expect(marks(exported([MENU, ORDER, DELIVERY], courier), DELIVERY, "Book Courier")).toBeUndefined();
    });

    test("isn't open any more once the Command refers to its original there", () => {
        const kitchen = applyChanges(emptyModel(), [
            { op: "add_element", id: "k", kind: "component", label: "Oven" },
            { op: "add_element", id: "bake", kind: "command", label: "Bake Pizza" },
            { op: "add_link", from: "bake", to: "k" },
        ]);
        const others = [
            ...ROOM.filter((m) => m.number !== ORDER),
            { number: 11, boundedContext: { number: 3, name: "Kitchen" }, model: kitchen },
        ];
        const order = ROOM.find((m) => m.number === ORDER)!;
        const reasons = (model: Model) =>
            gapsOf(resolveReferences(model, [...others, { ...order, model }], ORDER)).map((g) => g.reason);
        expect(reasons(order.model)).toContain("original not named");
        const reference: Change = { op: "set_reference", id: "c3", model: 11, original: "bake" };
        const said = applyChanges(order.model, [reference], { room: { number: ORDER, models: others } });
        expect(reasons(said)).not.toContain("original not named");
    });
});

describe("the Bounded Contexts to choose from", () => {
    const BOOKINGS = { number: 3, name: "Bookkeeping" };
    const room = [
        {
            number: 2,
            boundedContext: BOOKINGS,
            model: applyChanges(ROOM[0]!.model, [{ op: "set_title", title: "Bookings" }]),
        },
        ...divided(),
    ].map((m) => ({ ...m, takenOff: false }));
    const names = (open: number, ticked: number[], models = room) => choices(open, ticked, models).map((c) => c.name);

    test("are first the ticked ones and those related to one of them, which say so, then the rest", () => {
        expect(choices(DELIVERY, [2], room)).toEqual([
            {
                number: 1,
                name: "Default context",
                ticked: false,
                models: ["Menu", "Order a Pizza"],
                refersTo: [],
                referredToBy: ["Delivery Service"],
            },
            {
                number: 2,
                name: "Delivery Service",
                ticked: true,
                models: ["Delivery"],
                refersTo: [],
                referredToBy: [],
            },
            {
                number: 3,
                name: "Bookkeeping",
                ticked: false,
                models: ["Bookings"],
                refersTo: [],
                referredToBy: [],
            },
        ]);
        expect(choices(MENU, [1], room)[1]).toMatchObject({ name: "Delivery Service", refersTo: ["Default context"] });
        expect(names(2, [3])).toEqual(["Bookkeeping", "Default context", "Delivery Service"]);
    });

    test("don't show relations between Models of the same one", () => {
        const [only, ...others] = choices(
            ORDER,
            [1],
            ROOM.map((m) => ({ ...m, takenOff: false })),
        );
        expect(others).toEqual([]);
        expect(only).toMatchObject({ ticked: true, refersTo: [], referredToBy: [] });
    });

    test("have a Model that is taken off only if the dialog was opened in it", () => {
        const takenOff = room.map((m) => ({ ...m, takenOff: m.number === MENU || m.number === DELIVERY }));
        expect(modelsOf([1], ORDER, takenOff)).toEqual([ORDER]);
        expect(modelsOf([1], MENU, takenOff)).toEqual([MENU, ORDER]);
        expect(choices(ORDER, [1], takenOff)[0]!.models).toEqual(["Order a Pizza"]);
        // Without a Model on a Wall, there is nothing to export.
        expect(names(ORDER, [1], takenOff)).toEqual(["Default context", "Bookkeeping"]);
        expect(canChoose([1, 2], ORDER, takenOff)).toBe(false);
        expect(canChoose([1, 2], DELIVERY, takenOff)).toBe(true);
        expect(canChoose([1, 99], ORDER, takenOff)).toBe(false);
    });
});
