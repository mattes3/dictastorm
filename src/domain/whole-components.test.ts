import { describe, expect, test } from "bun:test";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { choose } from "./chosen-models";
import { gapId, gapsOf } from "./gaps";
import { generatePuml, generateResponsibilityPuml } from "./generator";
import { generateInsidePuml, insidePumlAliases } from "./inside";
import { insideOfElement } from "./insides";
import { type Change, emptyModel } from "./model";
import { MENU, ORDER, pizzaRoom } from "./pizza-models";
import { modelsShownDifferently, type RoomModel, resolveReferences } from "./references";
import { AUDIT, EVENT_SOURCED, ITEM, NUMBERS, ORDERS, SUPPLY, threeModels, withChanges } from "./stock-item-models";
import { wholeOf } from "./whole-components";

const shown = (room: RoomModel[], number: number) =>
    resolveReferences(room.find((m) => m.number === number)!.model, room, number);
const itemIn = (room: RoomModel[], number: number) => {
    const model = shown(room, number);
    return { model, component: model.elements.find((e) => e.id === ITEM[number])! };
};
const inside = (room: RoomModel[], number: number, gapsAsLinks = false) => {
    const { model, component } = itemIn(room, number);
    return generateInsidePuml(model, component, [], { gapsAsLinks });
};
const withoutPlaces = (puml: string) =>
    puml
        .split("\n")
        .filter((line) => !line.includes("<U+2197>"))
        .join("\n")
        // The separator of a section with nothing else in it.
        .replace(/^ *--\n(?= *(--|\}))/gm, "")
        .replace(/ \{\n *--\n *\}/g, "");
const reasons = (room: RoomModel[], number: number) =>
    gapsOf(shown(room, number)).map((g) => `${g.element} ${g.field ?? ""}: ${g.reason}`);
const takenOff = (room: RoomModel[], number: number) =>
    room.map((m) => (m.number === number ? { ...m, takenOff: true } : m));
const labels = (room: RoomModel[], number: number) => {
    const { model, component } = itemIn(room, number);
    const whole = wholeOf(model, component);
    const its = insideOfElement(whole.model, whole.component)!;
    return its.application.services.flatMap((s) => s.operations.map((o) => o.name));
};

describe.each([
    ["state-based", [] as Change[]],
    ["event-sourced", EVENT_SOURCED],
])("the inside of a %s Component that three Models describe", (_, more) => {
    const room = threeModels(more);

    test("has the Commands of the original's Model first, then the others by the number of their Model", () => {
        for (const number of NUMBERS) {
            expect(labels(room, number)).toEqual(["Add Stock", "Reserve Stock", "Correct Stock", "Drop Stock"]);
        }
    });

    test("is the same from each Model, apart from the line that says where something is", () => {
        const [first, ...others] = NUMBERS.map((n) => withoutPlaces(inside(room, n)));
        expect(first).toContain("Batch");
        expect(first).toContain("Reserved Items");
        for (const other of others) expect(other).toBe(first!);
    });

    test("says at everything of another Model where it is", () => {
        const places = (number: number) =>
            [...inside(room, number).matchAll(/class "([^"]+)"[^{]*\{\n *--\n.*<U\+2197> ([\w ]+)/g)].map((m) => m[1]);
        expect(places(ORDERS)).toEqual([
            "Add Stock",
            "Correct Stock",
            "Drop Stock",
            "Stock Added",
            "Stock Corrected",
            "Stock Dropped",
            "Stock Item",
        ]);
        expect(places(SUPPLY)).toContain("Reserved Items");
        expect(places(SUPPLY)).not.toContain("Stock Item");
        expect(places(SUPPLY)).not.toContain("Add Stock");
    });

    test("knows its own Elements by their IDs here, and the others by the number of their Model", () => {
        const { model, component } = itemIn(room, ORDERS);
        const aliases = Object.keys(insidePumlAliases(model, component));
        expect(aliases.slice(0, 4)).toEqual(["m5/c", "c", "m9/count", "m9/drop"]);
        expect(aliases).toContain("m5/batch");
    });

    test("no longer has the Commands of a Model that was taken off, except in that Model", () => {
        const gone = takenOff(room, AUDIT);
        expect(labels(gone, SUPPLY)).toEqual(["Add Stock", "Reserve Stock"]);
        expect(labels(gone, AUDIT)).toHaveLength(4);
        expect(labels(takenOff(room, SUPPLY), ORDERS)).toHaveLength(4);
        expect(modelsShownDifferently(room, gone)).toEqual([ORDERS, SUPPLY]);
        expect(modelsShownDifferently(gone, room)).toEqual([ORDERS, SUPPLY]);
    });
});

test("a Domain Event of any of the Models closes “in no Domain Event”, and the Gap stands at the original only", () => {
    const room = threeModels(EVENT_SOURCED);
    const lost = "stock/aggregate sku: in no Domain Event";
    expect(reasons(room, SUPPLY)).toContain(lost);
    for (const number of [ORDERS, AUDIT]) expect(reasons(room, number).join()).not.toContain("in no Domain Event");
    const carried = withChanges(room, AUDIT, [
        { op: "add_field", id: "x", of: "count-e", name: "SKU", type: "text" },
        { op: "add_field", id: "y", of: "count", name: "SKU", type: "text" },
    ]);
    expect(reasons(carried, SUPPLY)).not.toContain(lost);
    expect(reasons(takenOff(carried, AUDIT), SUPPLY)).toContain(lost);
    // Or the Domain Event of another Model implies it.
    const implied = withChanges(room, ORDERS, [
        { op: "set_implied_field", domainEvent: "c-e", field: "m5/sku", text: "It stays." },
    ]);
    expect(reasons(implied, SUPPLY)).not.toContain(lost);
    expect(inside(implied, AUDIT)).toContain("It stays.");
});

test("“leads to no Domain Event” stands at the Command, in its own Model", () => {
    const room = withChanges(threeModels(EVENT_SOURCED), AUDIT, [{ op: "remove_element", id: "drop-e" }]);
    expect(reasons(room, AUDIT)).toContain("drop : leads to no Domain Event");
    for (const number of [SUPPLY, ORDERS]) expect(reasons(room, number).join()).not.toContain("leads to no");
});

describe("a Command that two Models describe for the same Component", () => {
    const twice = withChanges(threeModels(), AUDIT, [{ op: "rename_element", id: "count", label: "reserve stock" }]);
    const reason = "Command described twice";

    test("is an operation of each, and a Gap at both", () => {
        expect(labels(twice, SUPPLY)).toHaveLength(4);
        expect(reasons(twice, ORDERS)).toContain(`c : ${reason}`);
        expect(reasons(twice, AUDIT)).toContain(`count : ${reason}`);
        expect(reasons(twice, SUPPLY).join()).not.toContain(reason);
        expect(generatePuml(shown(twice, ORDERS), [])).toContain("described twice");
        expect(inside(twice, SUPPLY).split(reason)).toHaveLength(3);
    });

    test("is no Gap any more once one refers to the other", () => {
        const closed = withChanges(twice, AUDIT, [{ op: "set_reference", id: "count", model: ORDERS, original: "c" }]);
        for (const number of NUMBERS) expect(reasons(closed, number).join()).not.toContain(reason);
        expect(labels(closed, AUDIT)).toHaveLength(3);
    });
});

test("only a Gap of the open Model is a link in the drawing, and the others are red", () => {
    const room = withChanges(threeModels(EVENT_SOURCED), ORDERS, [{ op: "add_field", id: "z", of: "c", name: "why" }]);
    const gap = gapsOf(shown(room, ORDERS)).find((g) => g.field === "z")!;
    expect(inside(room, ORDERS, true)).toContain(`[[#${gapId(gap)}{`);
    expect(inside(room, AUDIT, true)).not.toContain(gapId(gap));
    expect(inside(room, AUDIT, true)).toMatch(/why: <color:#B00020>/);
    const linked = [...inside(room, SUPPLY, true).matchAll(/#(gap-\w+)/g)].map((m) => m[1]);
    expect(linked.length).toBeGreaterThan(0);
    const here = gapsOf(shown(room, SUPPLY)).map(gapId);
    for (const id of linked) expect(here).toContain(id!);
});

describe("both Views", () => {
    const room = threeModels();
    const both = (models: RoomModel[], number: number, fieldsLanguage?: string) => {
        const model = { ...shown(models, number), ...(fieldsLanguage && { fieldsLanguage }) };
        return [generatePuml(model, []), generateResponsibilityPuml(model, [])];
    };

    test("say as the last line of the box how many Commands other Models add", () => {
        for (const puml of both(room, SUPPLY)) {
            expect(puml).toMatch(/Stock Item[^"]*\\n<size:10>\+3 Commands in other Models<\/size>"/);
        }
        for (const puml of both(room, ORDERS)) expect(puml).toContain("+3 Commands in other Models");
        for (const puml of both(room, AUDIT, "de")) expect(puml).toContain("+2 Commands in anderen Models");
        const two = takenOff(room, AUDIT);
        for (const puml of both(two, SUPPLY)) expect(puml).toContain("+1 Command in another Model<");
        for (const puml of both(two, ORDERS, "de")) expect(puml).toContain("+1 Command in einem anderen Model<");
    });

    test("show no Command of another Model, and don't count one that this Model refers to", () => {
        for (const puml of both(room, SUPPLY)) expect(puml).not.toContain("Reserve");
        const referring = withChanges(room, SUPPLY, [
            { op: "add_element", id: "res", kind: "command", label: "Reserve Stock" },
            { op: "set_reference", id: "res", model: ORDERS, original: "c" },
        ]);
        for (const puml of both(referring, SUPPLY)) expect(puml).toContain("+2 Commands in other Models");
    });
});

describe.each([
    ["state-based", [] as Change[]],
    ["event-sourced", EVENT_SOURCED],
])("the Blueprint of a %s Component that three Models describe", (_, more) => {
    const room = threeModels(more);
    const blueprint = blueprintOf(choose(NUMBERS, room), ["web application", "CLI"]);
    const its = (number: number) => blueprint.models.find((m) => m.id === `m${number}`)!;

    test("has it once, at the original, with the operations of all Models", () => {
        expect(its(ORDERS).ddd.components).toEqual([]);
        expect(its(AUDIT).ddd.components).toEqual([]);
        const [component, ...others] = its(SUPPLY).ddd.components;
        expect(others).toEqual([]);
        const [service] = component!.application.applicationServices;
        expect(service!.operations.map((o) => o.id)).toEqual([
            "m5/c/operation",
            "m2/c/operation",
            "m9/count/operation",
            "m9/drop/operation",
        ]);
        expect(service!.operations[1]).toMatchObject({
            from: "m2/c",
            input: "m2/c",
            onAggregate: "changes",
            calls: ["m5/stock/aggregate/m2/c"],
            publishes: ["m2/c-e"],
        });
        expect(component!.domain.aggregate!.operations[1]).toMatchObject({
            id: "m5/stock/aggregate/m2/c",
            handsOver: ["m2/c-e"],
            steps: ["Takes the amount away."],
        });
        expect(component!.application.readModels).toMatchObject([
            { from: "m2/seen", projections: [{ id: "m2/seen/on-c-e", domainEvent: "m2/c-e" }] },
        ]);
        expect(its(ORDERS).eventStorming.components).toMatchObject([{ id: "m2/item", refersTo: "m5/stock" }]);
        expect(blueprint.about).toContain("several Models");
    });

    test("refers only to IDs that are there", () => {
        const ids = new Set<string>();
        const used: string[] = [];
        const visit = (value: unknown, name = ""): void => {
            if (Array.isArray(value)) for (const v of value) visit(v, name);
            else if (value && typeof value === "object") {
                for (const [key, v] of Object.entries(value)) {
                    if (key === "id" && typeof v === "string") ids.add(v);
                    else visit(v, key);
                }
            } else if (typeof value === "string" && /^m\d+\//.test(value)) used.push(`${name} ${value}`);
        };
        visit(blueprint);
        expect(used.length).toBeGreaterThan(30);
        expect(used.filter((u) => !ids.has(u.split(" ")[1]!))).toEqual([]);
        const stored = blueprint.platforms[0]!.adapters.filter((a) => "implements" in a);
        expect(stored).toHaveLength(1);
    });
});

test("the Blueprint names the IDs of the aggregate and of what another Model has the same way", () => {
    const text = JSON.stringify(blueprintOf(choose(NUMBERS, threeModels())));
    expect(text).not.toMatch(/m\d+\/m\d+\//);
    expect(text).not.toContain("m2/item/aggregate");
});

test("putting a Model behind a number changes nothing in what is computed from it", () => {
    // The Menu is a small Model; the order Model has something of nearly everything.
    for (const number of [MENU, ORDER]) {
        const room = pizzaRoom();
        const { model } = room.find((m) => m.number === number)!;
        const component = model.elements.find((e) => e.kind === "component")!;
        // The state moves to a Model of its own, and this one refers to it.
        const HOME = 50;
        const home = withChanges(
            [...room, { number: HOME, boundedContext: DEFAULT_CONTEXT, model: emptyModel() }],
            HOME,
            [
                { op: "set_title", title: "Home" },
                { op: "add_element", id: "k", kind: "component", label: "Somewhere Else" },
            ],
        );
        const referring = withChanges(home, number, [
            { op: "set_reference", id: component.id, model: HOME, original: "k" },
        ]);
        const model2 = resolveReferences(referring.find((m) => m.number === number)!.model, referring, number);
        const own = model2.elements.find((e) => e.id === component.id)!;
        const alone = { ...own, whole: undefined };
        const drawn = (e: typeof own) =>
            withoutPlaces(generateInsidePuml(model2, e, []).replace(/(: ID of [^<\n]*?) <U\+2197>.*/g, "$1")).replace(
                /no longer in .*(?=<\/color>)/g,
                "no longer there",
            );
        expect(own.whole).toBeDefined();
        expect(drawn(own)).toBe(drawn(alone));
    }
});

test("the Component stands in the Blueprint with the Module it has at its original, and with none that was removed", () => {
    const module = { number: 1, name: "Stocktaking" };
    const roomWith = (modules: { number: number; name: string }[]) =>
        withChanges(
            threeModels().map((m) => ({ ...m, boundedContext: { ...DEFAULT_CONTEXT, modules: [module] } })),
            SUPPLY,
            [{ op: "set_module", id: "stock", module: 1 }],
        ).map((m) => ({ ...m, boundedContext: { ...DEFAULT_CONTEXT, modules } }));
    const moduleIn = (room: RoomModel[]) =>
        blueprintOf(choose(NUMBERS, room)).models.find((m) => m.id === "m5")!.ddd.components[0]!.module;
    expect(moduleIn(roomWith([module]))).toBe("b1/mod1");
    expect(moduleIn(roomWith([]))).toBeUndefined();
});
