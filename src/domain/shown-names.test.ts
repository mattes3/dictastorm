import { describe, expect, test } from "bun:test";
import { GAP_EXAMPLES } from "./gap-examples";
import { applyChanges, type Change, type Model } from "./model";
import { OFFER_EXAMPLES } from "./offer-examples";
import { pizzaRoomWithDelivery } from "./pizza-models";
import { type RoomModel, resolveReferences } from "./references";
import { type NameKind, shownNames } from "./shown-names";
import { emptyState } from "./state";
import { AUDIT, SUPPLY, threeModels, withChanges } from "./stock-item-models";
import { diagramPuml, diagramsOf } from "./views";

const add = (kind: Extract<Change, { op: "add_element" }>["kind"], id: string, label: string): Change => ({
    op: "add_element",
    id,
    kind,
    label,
});
const link = (from: string, to: string): Change => ({ op: "add_link", from, to });

const modelWith = (changes: Change[]): Model => applyChanges(emptyState().model, changes);

/** The Model as its page shows it, with what it refers to in the other Models of its Room. */
const shownIn = (room: RoomModel[], number: number): Model =>
    resolveReferences(room.find((m) => m.number === number)!.model, room, number);

/** The names of this kind, each once, in alphabetic order. */
const names = (model: Model, kind: NameKind): string[] =>
    [...new Set(shownNames(model).flatMap((n) => (n.kind === kind ? [n.name] : [])))].toSorted();

describe("the names that the page shows of a Model", () => {
    test("leave out what is a sentence: Hot Spots, Business Rules and steps", () => {
        const model = modelWith([
            add("hot_spot", "h", "Who pays?"),
            add("component", "k", "Cart"),
            { op: "add_rule", id: "r", of: "k", text: "Never empty.", rejection: "Cart Empty" },
            add("command", "c", "Fill"),
            link("c", "k"),
            { op: "add_step", id: "s", of: "c", text: "Puts it in." },
        ]);
        const all = shownNames(model).map((n) => n.name);
        for (const sentence of ["Who pays?", "Never empty.", "Puts it in."]) expect(all).not.toContain(sentence);
        expect(names(model, "rejection")).toEqual(["Cart Empty"]);
    });

    test("have everything dictated inside a Component, with inputs and results", () => {
        const model = modelWith([
            add("component", "k", "Cart"),
            { op: "add_ddd_element", id: "en", kind: "entity", name: "Line", belongsTo: "k" },
            { op: "add_field", id: "en1", of: "en", name: "position", type: "whole_number" },
            { op: "add_ddd_element", id: "vo", kind: "value_object", name: "Money", belongsTo: "k" },
            { op: "add_ddd_element", id: "f", kind: "factory", name: "Line Factory", belongsTo: "k", creates: "en" },
            { op: "add_ddd_element", id: "ds", kind: "domain_service", name: "Pricing", belongsTo: "k" },
            { op: "add_ddd_element", id: "us", kind: "undecided_service", name: "Checker", belongsTo: "k" },
            { op: "add_operation", id: "o", of: "ds", name: "Work Out Price" },
            { op: "add_field", id: "o1", of: "o", part: "inputs", name: "discount", type: "decimal_number" },
            { op: "add_field", id: "o2", of: "o", part: "result", name: "price", type: "amount_of_money" },
            { op: "add_operation", id: "fi", of: "k", name: "Find Full Carts", finder: true },
            { op: "add_rejection", of: "o", name: "No Price" },
        ]);
        expect(names(model, "entity")).toEqual(["Line"]);
        expect(names(model, "value_object")).toEqual(["Money"]);
        expect(names(model, "factory")).toEqual(["Line Factory"]);
        expect(names(model, "domain_service")).toEqual(["Pricing"]);
        expect(names(model, "undecided_service")).toEqual(["Checker"]);
        expect(names(model, "operation")).toEqual(["Work Out Price"]);
        expect(names(model, "finder")).toEqual(["Find Full Carts"]);
        expect(names(model, "rejection")).toEqual(["No Price"]);
        expect(names(model, "field")).toEqual(["discount", "position", "price"]);
    });

    test("have what an ID identifies and the allowed values of a choice, at every depth", () => {
        const model = modelWith([
            add("command", "c", "Order"),
            { op: "add_field", id: "f1", of: "c", name: "courier ID", type: "id", identifies: "Courier" },
            { op: "add_field", id: "g", of: "c", name: "lines", type: "group", list: true },
            {
                op: "add_field",
                id: "g1",
                of: "c",
                parent: "g",
                name: "size",
                type: "choice",
                allowedValues: ["Piccolo", "Grande"],
            },
        ]);
        expect(names(model, "identified")).toEqual(["Courier"]);
        expect(names(model, "choice_value")).toEqual(["Grande", "Piccolo"]);
    });

    test("have what the inside of a Component shows from other Models", () => {
        const model = shownIn(threeModels(), AUDIT);
        expect(names(model, "command")).toEqual(["Add Stock", "Correct Stock", "Drop Stock", "Reserve Stock"]);
        expect(names(model, "read_model")).toEqual(["Reserved Items"]);
        expect(names(model, "operation")).toEqual(["On Stock Reserved"]);
        expect(names(model, "entity")).toEqual(["Batch"]);
        expect(names(model, "title")).toEqual([
            "Customer order is fulfilled",
            "Stock is taken",
            "Supplier delivers goods",
        ]);
    });

    test("say where a Command of another Model takes its data from, and which Model says what an Actor is known by", () => {
        const audited = withChanges(threeModels(), AUDIT, [
            add("read_model", "list", "Price List"),
            { op: "add_read", of: "count", readModel: "list" },
            add("actor", "a", "Auditor"),
            { op: "add_field", id: "a1", of: "a", name: "badge", type: "text" },
        ]);
        const supplied = withChanges(audited, SUPPLY, [add("actor", "x", "Auditor")]);
        const model = shownIn(supplied, SUPPLY);
        expect(names(model, "read_model")).toEqual(["Price List", "Reserved Items"]);
        expect(names(model, "field")).toContain("badge");
        const alone = supplied.map((m) =>
            m.number === AUDIT ? { ...m, boundedContext: { number: 2, name: "B" } } : m,
        );
        expect(names(shownIn(alone, SUPPLY), "title")).toContain("Stock is taken");
    });
});

test("no diagram shows a name that is missing: boxes, operations, fields, Rejections and what a field comes from", () => {
    /** Every Model of these Rooms with what its sentences would add, where they can be said. */
    const rooms: RoomModel[][] = [
        pizzaRoomWithDelivery(),
        threeModels(),
        ...GAP_EXAMPLES.map((e) => e.models),
        ...OFFER_EXAMPLES.flatMap(({ models, number, means }) => [
            models,
            ...Object.values(means).map((changes) =>
                models.map((m) =>
                    m.number === number
                        ? { ...m, model: applyChanges(m.model, changes, { room: { number, models } }) }
                        : m,
                ),
            ),
        ]),
    ];
    const plain = (text: string) =>
        text.replace(/<U\+([0-9A-F]+)>|&#(\d+);/g, (_, hex, decimal) =>
            String.fromCodePoint(hex ? Number.parseInt(hex, 16) : Number(decimal)),
        );
    const namesIn = (puml: string): string[] =>
        puml.split("\n").flatMap((line) => {
            const text = plain(line.replace(/<\/?color[^>]*>/g, "")).trim();
            const [, ...found] =
                /^class "(.*?)" as/.exec(text) ??
                /^<b>(.*)<\/b>$/.exec(text) ??
                /^(?:rejects with|otherwise|reads) ([^,]*)$/.exec(text) ??
                /^takes ([^,]*) from (?:([^,]*) of )?([^,]*)$/.exec(text) ??
                /^([^§:".]+?)(?: \(optional\))?: (?:list of )?ID of ([^,↗]*?)(?: ↗.*|, .*)?$/.exec(text) ??
                /^([^§:".]+?)(?: \(optional\))?: (?!origin unknown)\S/.exec(text) ??
                [];
            const isName = !/^(point in time|\d|.* implies |.* to find )/.test(found[0] ?? "1");
            return isName ? found.filter(Boolean).map((n) => n.replaceAll("\\n", " ")) : [];
        });
    let count = 0;
    const missing = rooms.flatMap((room) =>
        room.flatMap(({ number }) => {
            const model = shownIn(room, number);
            const listed = new Set(shownNames(model).map((n) => n.name.replace(/\s+/g, " ")));
            const drawn = diagramsOf(model).flatMap((d) => namesIn(diagramPuml({ model, statements: [] }, d)));
            count += drawn.length;
            return drawn.filter((name) => !listed.has(name));
        }),
    );
    expect([...new Set(missing)]).toEqual([]);
    expect(count).toBeGreaterThan(1000);
});
