import { describe, expect, test } from "bun:test";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { GAP_EXAMPLES, gapIn } from "./gap-examples";
import { GAP_REASONS, type GapReason, gapsInPanel } from "./gaps";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { resolveReferences } from "./references";
import { explainGap, SENTENCE_LANGUAGES, sentenceText } from "./sentences";

/** The sentences with the parts to replace in brackets. */
const said = (...[model, gap]: Parameters<typeof explainGap>): string[] =>
    explainGap(model, gap).sentences.map((s) =>
        s.map((part) => (typeof part === "string" ? part : `[${part.replace}]`)).join(""),
    );

/** What is said about the example, dictated in this language. */
const about = (words: string, dictationLanguage?: string) => {
    const { model, gap } = gapIn(GAP_EXAMPLES.find((e) => e.about === words)!);
    return said({ ...model, dictationLanguage }, gap);
};

describe("the example sentences of a Gap", () => {
    test("exist for every reason", () => {
        expect(new Set(GAP_EXAMPLES.map((e) => e.reason))).toEqual(new Set(GAP_REASONS));
    });

    describe.each(GAP_REASONS.map((reason): [GapReason] => [reason]))("%s", (reason) => {
        const examples = GAP_EXAMPLES.filter((e) => e.reason === reason).map((e): [string, typeof e] => [e.about, e]);
        test.each(examples)("are one or two in both languages, and whole sentences: %s", (_, example) => {
            const { model, gap } = gapIn(example);
            for (const dictationLanguage of SENTENCE_LANGUAGES) {
                const { sentences, what } = explainGap({ ...model, dictationLanguage }, gap);
                expect(what).not.toBe("");
                expect(sentences.length).toBeWithin(1, 3);
                for (const sentence of sentences) {
                    expect(sentenceText(sentence)).toMatch(/^\p{Lu}.*[^.]\.$/u);
                    expect(sentenceText(sentence)).not.toMatch(/undefined|null| {2}|“”|„“/);
                }
            }
            expect(said({ ...model, dictationLanguage: "de" }, gap)).not.toEqual(said(model, gap));
        });
    });

    test("use the names from the Model, and say where a field is", () => {
        expect(about("a field without a type")).toEqual([
            "The field “special wishes” of the command Place Order is [a text].",
            "The field “special wishes” of the command Place Order consists of [a street, a postal code and a city].",
        ]);
        expect(about("a list in a group without a type", "de")).toEqual([
            "Das Feld „extras“ in „lines“ des Commands Place Order ist [eine Liste von Texten].",
            "Das Feld „extras“ in „lines“ des Commands Place Order ist eine Liste, jeder Eintrag mit [einem Namen und einem Preis].",
        ]);
        expect(about("an operation without inputs", "de")[1]).toBe(
            "Die Operation Raise Quantity des Aggregats Order bekommt nichts.",
        );
    });

    test("say that two Components are the same, or give one another name", () => {
        expect(about("a Component that another Model describes too")).toEqual([
            "The component Stock Item is the one from the Model “Supplier delivers goods”.",
            "Rename the component Stock Item to [Other Stock Item].",
        ]);
        expect(about("a Component that another Model describes too", "de")).toEqual([
            "Die Komponente Stock Item ist die aus dem Model „Supplier delivers goods“.",
            "Benenne die Komponente Stock Item in [Andere Stock Item] um.",
        ]);
        expect(about("a Component whose original is in another Bounded Context")).toContain(
            "The component Stock Item now belongs to this Model.",
        );
    });

    test("say what the Domain Events of an event-sourced Component lack", () => {
        expect(about("a field of an event-sourced aggregate")).toEqual([
            "[The domain event Order Placed] also carries the field “placed” of the aggregate Order.",
            "With [the domain event Order Placed], the field “placed” of the aggregate Order becomes [yes].",
        ]);
        expect(about("a field of an event-sourced aggregate", "de")[1]).toBe(
            "Mit [dem Domain Event Order Placed] wird das Feld „placed“ des Aggregats Order [ja].",
        );
        expect(about("a Command of an event-sourced Component")).toEqual([
            "The command Place Order results in the domain event [Order Changed].",
            "The component Order is state-based.",
        ]);
    });

    test("say which Command of another Bounded Context is meant", () => {
        expect(about("a Command sent to another Bounded Context")).toEqual([
            "The command Reserve Stock is the one from the [Stocktaking] Model.",
        ]);
        expect(about("a Command sent to another Bounded Context", "de")).toEqual([
            "Das Command Reserve Stock ist das aus dem Model [Inventur].",
        ]);
    });

    test("quote only the first words of a long Business Rule", () => {
        expect(about("an Invariant without a Rejection")[0]).toBe(
            "If the rule “An Order holds at most 20 pizzas in…” of the aggregate Order is broken, reject it with [Limit Reached].",
        );
    });

    test("name a Read Model of this Model as the source, and none where there is none", () => {
        expect(about("a field of a new aggregate")).toEqual([
            "With the command Place Order, the field “price” of the aggregate Order starts at [0].",
            "The command Place Order takes the field “price” of the aggregate Order from [the read model Menu].",
        ]);
        expect(about("a field of a Command that a Policy issues")).toEqual([
            "The policy Bake Every Order works out the field “size” of the command Bake Pizza.",
            "The policy Bake Every Order takes the field “size” of the command Bake Pizza from [the read model Menu].",
        ]);
        expect(about("a field of a Command that a Policy issues", "de")[0]).toBe(
            "Die Policy Bake Every Order berechnet das Feld „size“ des Commands Bake Pizza.",
        );
        const { model, gap } = gapIn(GAP_EXAMPLES.find((e) => e.about === "a field of a Domain Event")!);
        const alone = applyChanges(model, [{ op: "remove_element", id: "menu" }]);
        expect(said(alone, gap)).toEqual([
            "The aggregate Order works out the field “price” of the domain event Order Placed.",
        ]);
    });

    test("are in English for any other language, and before the first Statement", () => {
        const english = about("a Read Model without a lookup", "en");
        expect(english).toEqual([
            "The read model Order Status is found by [its ID].",
            "There is only one read model Order Status.",
        ]);
        expect(about("a Read Model without a lookup", "fr")).toEqual(english);
        expect(about("a Read Model without a lookup")).toEqual(english);
    });

    test("find a Read Model by the ID that its Domain Events carry, if only one fits", () => {
        const { model, gap } = gapIn(GAP_EXAMPLES.find((e) => e.about === "a Read Model without a lookup")!);
        const carrying = (...names: string[]) =>
            applyChanges(
                model,
                names.map((name): Change => {
                    const identifies = name.replace(" ID", "");
                    return { op: "add_field", id: name, of: "placed", name: name, type: "id", identifies };
                }),
            );
        const order = carrying("order ID");
        expect(said(order, gap)[0]).toBe("The read model Order Status is found by [the order ID].");
        expect(said({ ...order, dictationLanguage: "de" }, gap)[0]).toBe(
            "Das Read Model Order Status wird über [„order ID“] gefunden.",
        );
        expect(said(carrying("order ID", "pizza ID"), gap)[0]).toContain("[its ID]");
        expect(said(carrying("pizza ID", "order status ID"), gap)[0]).toContain("[the order status ID]");
        // Another Domain Event updates it too and doesn't carry the ID.
        const updatedTwice = applyChanges(order, [
            { op: "add_element", id: "baked", kind: "domain_event", label: "Order Baked" },
            { op: "add_link", from: "baked", to: "status" },
        ]);
        expect(said(updatedTwice, gap)[0]).toContain("[its ID]");
    });

    test("don't say that a Component keeps no data once its aggregate has something", () => {
        expect(about("an aggregate without fields")[1]).toBe("The component Order keeps no data.");
        const { model, gap } = gapIn(GAP_EXAMPLES.find((e) => e.about === "an aggregate without fields")!);
        const rule: Change = { op: "add_rule", id: "r", of: "order", text: "It is small.", rejection: "Too Big" };
        expect(said(applyChanges(model, [rule]), gap)).toHaveLength(1);
    });

    test("speak about the Value Object when a field shows what is undecided inside it", () => {
        const model = applyChanges(emptyModel(), [
            { op: "add_element", id: "cart", kind: "component", label: "Cart" },
            { op: "add_element", id: "add", kind: "command", label: "Add Pizza" },
            { op: "add_link", from: "add", to: "cart" },
            { op: "add_ddd_element", id: "line", kind: "value_object", name: "Line Item", belongsTo: "cart" },
            { op: "add_field", id: "lines", of: "add", name: "lines", type: "ddd_element", holds: "line" },
        ]);
        const inPanel = (m: Model) => gapsInPanel(m, m.elements.find((e) => e.id === "add")!);
        expect(said(model, inPanel(model)[0]!)).toEqual(["The value object Line Item has [a quantity and a date]."]);
        const withField = applyChanges(model, [{ op: "add_field", id: "x", of: "line", name: "extras" }]);
        expect(said(withField, inPanel(withField)[0]!)[0]).toBe(
            "The field “extras” of the value object Line Item is [a text].",
        );
        expect(explainGap(withField, inPanel(withField)[0]!).what).toBe(
            "Value Object “Line Item”, field “extras”: type undecided",
        );
    });

    test("are left to the Model of the original, if that describes it", () => {
        const menu = applyChanges(emptyModel(), [
            { op: "set_title", title: "Menu Care" },
            { op: "add_element", id: "r", kind: "read_model", label: "Menu" },
        ]);
        const models = [{ number: 2, boundedContext: DEFAULT_CONTEXT, model: menu }];
        const order = applyChanges(
            emptyModel(),
            [
                { op: "add_element", id: "menu", kind: "read_model", label: "Menu" },
                { op: "set_reference", id: "menu", model: 2, original: "r" },
            ],
            { room: { number: 1, models } },
        );
        const model = resolveReferences(order, models, 1);
        const gaps = gapsInPanel(model, model.elements[0]!);
        expect(gaps.map((g) => g.reason)).toEqual(["no fields described", "lookup undecided"]);
        for (const gap of gaps) {
            expect(explainGap(model, gap)).toMatchObject({
                sentences: [],
                elsewhere: { model: 2, title: "Menu Care" },
            });
        }
    });
});
