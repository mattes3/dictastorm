import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { type Blueprint, blueprintOf, blueprintText } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { canChoose, choices, choose } from "./chosen-models";
import { applyChanges, type Change } from "./model";
import { DELIVERY, MENU, ORDER, pizzaRoomWithDelivery } from "./pizza-models";
import type { RoomModel } from "./references";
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

describe("the Models to choose from", () => {
    const hanging = ROOM.map((m) => ({ ...m, takenOff: false }));
    const bookings = {
        number: 2,
        boundedContext: DEFAULT_CONTEXT,
        model: applyChanges(ROOM[0]!.model, [{ op: "set_title", title: "Bookings" }]),
    };
    const room = [{ ...bookings, takenOff: false }, ...hanging];
    const names = (open: number, ticked: number[], models = room) => choices(open, ticked, models).map((c) => c.name);

    test("are first the ticked ones and those related to one of them, which say so, then the rest", () => {
        expect(choices(DELIVERY, [DELIVERY], room)).toEqual([
            { number: DELIVERY, name: "Delivery", ticked: true, refersTo: [], referredToBy: [] },
            // An ID in Order Placed names a Pizza of the Menu.
            { number: MENU, name: "Menu", ticked: false, refersTo: [], referredToBy: ["Delivery"] },
            { number: ORDER, name: "Order a Pizza", ticked: false, refersTo: [], referredToBy: ["Delivery"] },
            { number: 2, name: "Bookings", ticked: false, refersTo: [], referredToBy: [] },
        ]);
        expect(choices(MENU, [MENU], room)[2]).toMatchObject({ name: "Order a Pizza", refersTo: ["Menu"] });
        expect(names(2, [2])).toEqual(["Bookings", "Delivery", "Menu", "Order a Pizza"]);
    });

    test("have one that is taken off only if the dialog was opened in it", () => {
        const takenOff = room.map((m) => ({ ...m, takenOff: m.number === MENU }));
        expect(names(ORDER, [ORDER], takenOff)).not.toContain("Menu");
        expect(names(MENU, [MENU], takenOff)).toContain("Menu");
        expect(canChoose([ORDER, MENU], ORDER, takenOff)).toBe(false);
        expect(canChoose([ORDER, MENU], MENU, takenOff)).toBe(true);
        expect(canChoose([ORDER, 99], ORDER, takenOff)).toBe(false);
    });
});
