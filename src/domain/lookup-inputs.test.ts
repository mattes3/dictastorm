import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { choose } from "./chosen-models";
import { findGap, gapId, gapsInPanel, gapsOf, isOfEventStorming } from "./gaps";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { pizzaRoomWithDelivery } from "./pizza-models";
import { resolveReferences } from "./references";
import SCHEMA from "./schemas/blueprint/4.json";
import { explainGap, sentenceText } from "./sentences";
import { undecidedIn, undecidedPlaces } from "./undecided";
import { diagramPuml, insideDiagram } from "./views";

type AddField = Extract<Change, { op: "add_field" }>;
const element = (kind: Extract<Change, { op: "add_element" }>["kind"], id: string, label: string): Change => ({
    op: "add_element",
    id,
    kind,
    label,
});
const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });
const idOf = (of: string, identifies: string, more: Partial<AddField> = {}): Change => ({
    op: "add_field",
    id: `${of}-${identifies}-${more.part ?? "has"}`,
    of,
    name: `${identifies} ID`,
    type: "id",
    identifies,
    ...more,
});
const input = (of: string, identifies: string, more: Partial<AddField> = {}) =>
    idOf(of, identifies, { part: "inputs", ...more });

/** Add Pizza results in Pizza Added, which updates the Read Model Cart View. Add Pizza also uses the Menu. */
const CART: Change[] = [
    element("command", "add", "Add Pizza"),
    element("component", "cart", "Cart"),
    element("domain_event", "added", "Pizza Added"),
    element("read_model", "view", "Cart View"),
    element("read_model", "menu", "Menu"),
    link("add", "cart"),
    link("cart", "added", "add"),
    link("added", "view"),
    { op: "set_keeps_data", id: "cart", keepsData: false },
    { op: "set_carries_no_data", id: "view", carriesNoData: true },
    { op: "set_carries_no_data", id: "menu", carriesNoData: true },
    { op: "set_only_one", id: "view", onlyOne: true },
    { op: "set_only_one", id: "menu", onlyOne: true },
    idOf("add", "Pizza"),
    idOf("added", "Pizza"),
    { op: "add_read", of: "add", readModel: "menu" },
];
const model = (...changes: Change[]) => applyChanges(emptyModel(), [...CART, ...changes]);
const places = (m: Model) =>
    undecidedPlaces(m, undecidedIn(m)).map((p) => (p.kind === "gap" ? [p.where, p.reason] : []));
const BY_CART = input("view", "Cart");
const NOT_IN_EVENT = [
    ["Domain Event “Pizza Added”, Lookup of Read Model “Cart View”, field “Cart ID”", "origin unknown"],
];
const BY_SHOP = input("menu", "Shop");
const NOT_IN_COMMAND = [["Command “Add Pizza”, Lookup of Read Model “Menu”, field “Shop ID”", "origin unknown"]];

describe("an input of the lookup of a Read Model", () => {
    test("is a Gap if the Domain Event that updates the Read Model has no such field", () => {
        expect(places(model())).toEqual([]);
        expect(places(model(BY_CART))).toEqual(NOT_IN_EVENT);
        // The Command has it, but the Domain Event is all that a Projection knows.
        expect(places(model(BY_CART, idOf("add", "Cart")))).toEqual(NOT_IN_EVENT);
        expect(places(model(BY_CART, idOf("add", "Cart"), idOf("added", "Cart")))).toEqual([]);
    });

    test("is a Gap if a Command reads the Read Model and has no such field", () => {
        expect(places(model(BY_SHOP))).toEqual(NOT_IN_COMMAND);
        expect(places(model(BY_SHOP, idOf("add", "Shop")))).toEqual([]);
    });

    test("is a Gap if a Projection reads another Read Model and its Domain Event has no such field", () => {
        const reads: Change = { op: "add_read", of: "view", on: "added", readModel: "menu" };
        const inCommand = idOf("add", "Shop");
        expect(places(model(BY_SHOP, inCommand, reads))).toEqual([
            ["Domain Event “Pizza Added”, Lookup of Read Model “Menu”, field “Shop ID”", "origin unknown"],
        ]);
        expect(places(model(BY_SHOP, inCommand, reads, idOf("added", "Shop")))).toEqual([]);
    });

    test("is a Gap if a Policy reads the Read Model and its Domain Event has no such field", () => {
        const policy = [
            element("policy", "always", "Always Bake"),
            link("added", "always"),
            { op: "add_read", of: "always", on: "added", readModel: "menu" } as Change,
        ];
        const inCommand = idOf("add", "Shop");
        expect(places(model(BY_SHOP, inCommand, ...policy))).toEqual([
            ["Policy “Always Bake”, Lookup of Read Model “Menu”, field “Shop ID”", "origin unknown"],
        ]);
        expect(places(model(BY_SHOP, inCommand, idOf("added", "Shop"), ...policy))).toEqual([]);
    });

    test("needs the same name and type, at any depth", () => {
        expect(
            places(
                model(
                    BY_CART,
                    idOf("add", "Cart"),
                    idOf("added", "Cart", { type: "text", identifies: undefined, name: "Cart ID" }),
                ),
            ),
        ).toContainEqual(NOT_IN_EVENT[0]!);
        const group: Change = { op: "add_field", id: "lines", of: "added", name: "lines", type: "group", list: true };
        const inGroup = idOf("added", "Cart", { parent: "lines" });
        expect(places(model(BY_CART, group, inGroup)).filter(([where]) => where?.includes("Lookup"))).toEqual([]);
    });

    test("is no Gap if there is only one, or if it may be missing", () => {
        const onlyOne: Change = { op: "set_only_one", id: "view", onlyOne: true };
        expect(places(model(BY_CART, onlyOne))).toEqual([]);
        expect(places(model(input("view", "Cart", { optional: true })))).toEqual([]);
    });

    test("is no Gap while something else is", () => {
        const undecided: Change = { op: "set_only_one", id: "view", onlyOne: false };
        expect(places(model(undecided))).toEqual([["Lookup of Read Model “Cart View”", "lookup undecided"]]);
        const bare = input("view", "Cart", { type: undefined, identifies: undefined });
        expect(places(model(bare)).map(([, reason]) => reason)).toEqual(["type undecided"]);
        const undescribed: Change = { op: "remove_field", id: "added-Pizza-has" };
        const unknown: Change = { op: "set_carries_no_data", id: "added", carriesNoData: false };
        expect(places(model(BY_CART, undescribed, unknown))).toEqual([
            ["Domain Event “Pizza Added”", "no fields described"],
        ]);
    });

    test("is none in the pizza example", () => {
        const room = pizzaRoomWithDelivery();
        for (const { number, model: m } of room) {
            const shown = places(resolveReferences(m, room, number));
            expect(shown.filter(([where]) => where?.includes(", Lookup of"))).toEqual([]);
        }
    });
});

describe("a missing input of a lookup", () => {
    const m = model(BY_CART, BY_SHOP);
    const [inCommand, inEvent] = gapsOf(m);

    test("is shown in the field panel of the Read Model and inside the Component, but isn't red in a View", () => {
        const view = m.elements.find((e) => e.id === "view")!;
        expect(gapsInPanel(m, view)).toEqual([inEvent!]);
        const inside = diagramPuml({ model: m, statements: [] }, insideDiagram("cart"));
        const red = [...inside.matchAll(/<color:#B00020>(.*?)<\/color>/g)].map((found) => found[1]).join(" ");
        expect(red).toBe("Cart ID to find Cart View: origin unknown Shop ID to find Menu: origin unknown");
        for (const gap of [inCommand!, inEvent!]) {
            expect(isOfEventStorming(gap)).toBe(false);
            expect(findGap(m, gapId(gap))).toEqual(gap);
        }
    });

    test("says what to dictate", () => {
        const said = (model: Model, gap = gapsOf(model)[0]!) => explainGap(model, gap).sentences.map(sentenceText);
        expect(said(m, inEvent)).toEqual([
            "The domain event Pizza Added also carries the field “Cart ID”.",
            "There is only one read model Cart View.",
        ]);
        expect(said({ ...m, dictationLanguage: "de" }, inCommand)).toEqual([
            "Das Command Add Pizza enthält auch das Feld „Shop ID“.",
            "Es gibt nur ein einziges Read Model Menu.",
        ]);
    });

    test("is said in the other Model if the original of the Domain Event is there", () => {
        const other = applyChanges(emptyModel(), CART);
        const room = { number: 2, models: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: other }] };
        const here = applyChanges(
            emptyModel(),
            [
                element("domain_event", "seen", "Pizza Added"),
                { op: "set_reference", id: "seen", model: 1, original: "added" },
                element("read_model", "stock", "Stock"),
                { op: "set_carries_no_data", id: "stock", carriesNoData: true },
                link("seen", "stock"),
                input("stock", "Shop"),
            ],
            { room },
        );
        const shown = resolveReferences(here, room.models, 2);
        const [gap] = gapsOf(shown);
        expect(explainGap(shown, gap!)).toMatchObject({ sentences: [], elsewhere: { model: 1 } });
    });

    test("is marked in the Blueprint where the Read Model is needed, and stops a strict one", () => {
        const file = blueprintOf(choose([1], [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: m }]));
        const validate = new Ajv2020().compile(SCHEMA);
        expect(validate(file) || validate.errors).toBe(true);
        const marks = [{ mark: "gap", reason: "origin unknown" }] as const;
        const { application } = file.models[0]!.ddd.components[0]!;
        const [operation] = application.applicationServices[0]!.operations;
        expect(operation).toMatchObject({ origins: [{ field: "Shop ID", of: "m1/menu", marks }] });
        expect(application.readModels[0]!.projections).toMatchObject([
            { origins: [{ field: "Cart ID", of: "m1/view", marks }] },
        ]);
        expect(undecidedIn(m).gaps).toHaveLength(2);
    });
});
