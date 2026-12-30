import { describe, expect, test } from "bun:test";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { isDone, modelsIn, OFFER_EXAMPLES, type OfferExample } from "./offer-examples";
import {
    boxesWithOffers,
    type OfferedSentence,
    offeredInBox,
    offeredInDiagram,
    offeredInPanel,
} from "./offered-sentences";
import { ORDER, pizzaRoom, resolvedIn } from "./pizza-models";
import { SENTENCE_LANGUAGES, sentenceText } from "./sentences";

/** The sentences with the parts to replace in brackets. */
const said = (sentences: OfferedSentence[]): string[] =>
    sentences.map(({ sentence }) => sentence.map((p) => (typeof p === "string" ? p : `[${p.replace}]`)).join(""));

const EXAMPLES = OFFER_EXAMPLES.map((e): [string, OfferExample] => [e.about, e]);
const example = (about: string) => OFFER_EXAMPLES.find((e) => e.about === about)!;
const saidAbout = (about: string, dictationLanguage = "en") => {
    const its = example(about);
    return said(its.offered({ ...modelsIn(its).shown, dictationLanguage }));
};
const find = (model: Model, id: string) => model.elements.find((e) => e.id === id)!;

describe("the sentences for what is optional", () => {
    test.each(EXAMPLES)("are those that are allowed there: %s", (_, its) => {
        const { shown, stored } = modelsIn(its);
        expect(its.offered(shown).map((s) => s.what)).toEqual(Object.keys(its.means));
        for (const changes of Object.values(its.means)) {
            const after = applyChanges(stored, changes, { room: { number: its.number, models: its.models } });
            expect(isDone(stored, after, after)).toBe(true);
            expect(isDone(stored, stored, after)).toBe(false);
        }
    });

    test.each(EXAMPLES)("are whole sentences in both languages: %s", (_, its) => {
        const { shown } = modelsIn(its);
        const [english, german] = SENTENCE_LANGUAGES.map((dictationLanguage) =>
            its.offered({ ...shown, dictationLanguage }).map((s) => sentenceText(s.sentence)),
        );
        for (const sentence of [...english!, ...german!]) {
            expect(sentence).toMatch(/^\p{Lu}.*[^.?][.?]$/u);
            expect(sentence).not.toMatch(/undefined|null| {2}/);
        }
        // An empty Model has no language yet.
        if (shown.elements.length > 0) for (const sentence of german!) expect(english).not.toContain(sentence);
    });

    test("in a View are about the whole Model, with its names", () => {
        const { shown } = modelsIn(example("a View"));
        expect(offeredInDiagram(shown, null).about).toBeUndefined();
        expect(saidAbout("a View")).toEqual([
            "Whenever [the domain event Pizza Added happens], [the kitchen bakes the pizza].",
            "The actor Customer sees [a list of past orders].",
            "The component [Delivery] handles [Assign Driver].",
            "Hot Spot: [what happens when the oven breaks down]?",
        ]);
        expect(saidAbout("a View with a Command that goes to the System under Design", "de")[2]).toBe(
            "Die Komponente [Lieferung] behandelt [das Command Place Order].",
        );
    });

    test("inside a Component are about the Component as a whole", () => {
        const { shown } = modelsIn(example("a Component"));
        expect(offeredInDiagram(shown, find(shown, "k2")).about).toBe("the component Order");
        expect(saidAbout("a Component")).toEqual([
            "The component Order has an entity [Order Line 2].",
            "The component Order has a value object [Line Item] with [a quantity and a price].",
            "The component Order has a domain service [Pricing].",
            "The application service [Checkout] has the command Place Order.",
            "The component Order has a factory [Order Factory] that creates the aggregate Order.",
        ]);
        expect(saidAbout("a Component of which nothing is known", "de").at(-1)).toBe(
            "Die Komponente Order speichert keine Daten.",
        );
    });

    test("offer no Entity for a Policy, and nothing about an aggregate where there is none", () => {
        const { shown } = modelsIn(example("a Policy"));
        expect(saidAbout("a Policy").join()).not.toContain("entity");
        expect(Object.values(boxesWithOffers(shown, find(shown, "p1")))).toEqual(["p1/service"]);
        const calculator = modelsIn(example("a Component that keeps no data")).shown;
        const boxes = Object.values(boxesWithOffers(calculator, find(calculator, "calculator")));
        expect(boxes).toEqual(["price"]);
        expect(offeredInBox(calculator, find(calculator, "calculator"), "calculator/aggregate")).toBeUndefined();
    });

    test("are about each box by its alias, and say which one", () => {
        const { shown } = modelsIn(example("a Component"));
        const order = find(shown, "k2");
        expect(boxesWithOffers(shown, order)).toEqual({
            service: "k2/service",
            aggregate: "k2/aggregate",
            d1: "order-line",
            repository: "k2/repository",
        });
        expect(Object.values(boxesWithOffers(shown, order)).map((id) => offeredInBox(shown, order, id)?.about)).toEqual(
            [
                "the application service Order Service",
                "the aggregate Order",
                "the value object Order Line",
                "the repository of the component Order",
            ],
        );
        expect(saidAbout("the aggregate", "de")[1]).toBe(
            "Das Aggregat Order hat immer [höchstens 20 Zeilen], sonst lehne mit [Zu viele Zeilen] ab.",
        );
    });

    test("let the Modeler choose the operation if the box has several", () => {
        expect(saidAbout("the Application Service of a Component")[1]).toBe(
            "[The command Place Order] is allowed only [during opening hours].",
        );
        expect(saidAbout("a dictated Application Service")[2]).toBe(
            "The command Place Order is allowed only [during opening hours].",
        );
        expect(saidAbout("the Application Service of a Policy")).toEqual([
            "The policy Bake Every Ordered Pizza works like this for the domain event Order Placed: first [check the order], then [continue].",
            "The policy Bake Every Ordered Pizza applies for the domain event Order Placed only if [the order is paid].",
        ]);
    });

    test("use no name that is taken", () => {
        const rejected: Change[] = [
            { op: "add_rejection", of: "c2", name: "shop closed" },
            { op: "add_field", id: "comment", of: "c2", name: "Comment", type: "text" },
        ];
        const model = resolvedIn(pizzaRoom({ order: rejected }), ORDER);
        const offered = said(offeredInPanel(model, find(model, "c2")));
        expect(offered[0]).toBe("The command Place Order may also carry [a note (text)].");
        expect(offered[3]).toBe("The command Place Order is rejected with [Shop Closed 2].");
    });

    test("say nothing that the Model has already", () => {
        // It has a Read Model "Order Status", and its Line Item a rule and the operation "Increase Quantity".
        expect(saidAbout("a View", "de")[1]).toBe("Der Akteur Customer sieht [eine Liste früherer Bestellungen].");
        expect(saidAbout("a View of an empty Model")[1]).toBe("[The customer] sees [the status of the order].");
        expect(saidAbout("a Value Object")).toContain(
            "The value object Line Item always has [a quantity of at most 10].",
        );
        // A name is taken in German too if the Model has it in English.
        expect(saidAbout("a Value Object", "de")).toContain(
            "Das Value Object Line Item hat eine Operation [Menge erhöhen 2].",
        );
    });

    test("offer the fields of its Command to a Domain Event only while it lacks some", () => {
        const copied = resolvedIn(pizzaRoom({ order: [{ op: "copy_fields", from: "c1", to: "e1" }] }), ORDER);
        const what = offeredInPanel(copied, find(copied, "e1")).map((s) => s.what);
        expect(what).toEqual(["Optional field", "Policy"]);
    });

    test("offer to an Actor what the application may know about them, under a name that is free", () => {
        expect(saidAbout("an Actor")).toEqual(["The actor Customer is known by [the Customer ID]."]);
        expect(saidAbout("an Actor", "de")).toEqual(["Der Akteur Customer ist über [die Customer-ID] bekannt."]);
        expect(saidAbout("an Actor with an ID")).toEqual(["The actor Customer is known by [an email address (text)]."]);
        expect(saidAbout("an Actor with an ID", "de")).toEqual([
            "Der Akteur Customer ist über [eine E-Mail-Adresse (Text)] bekannt.",
        ]);
    });

    test("offer to be event-sourced only without a finder, and no finder once it is", () => {
        expect(saidAbout("a repository")[1]).toBe("The component Order is event-sourced.");
        expect(saidAbout("a repository with a finder").join()).not.toContain("event-sourced");
        const style: Change = { op: "set_storage_style", id: "k2", storageStyle: "event_sourced" };
        const model = resolvedIn(pizzaRoom({ order: [style] }), ORDER);
        expect(offeredInBox(model, find(model, "k2"), "k2/repository")).toBeUndefined();
    });

    test("leave a removed original to its red text", () => {
        const [menu, order] = pizzaRoom();
        const without = { ...menu!, model: applyChanges(menu!.model, [{ op: "remove_element", id: "r1" }]) };
        const model = resolvedIn([without, order!], ORDER);
        expect(offeredInPanel(model, find(model, "r1"))).toEqual([]);
    });

    test("offer nothing about an Element of the Model that is no box", () => {
        const model = applyChanges(emptyModel(), [{ op: "add_element", id: "k", kind: "system", label: "Kitchen" }]);
        expect(boxesWithOffers(model, find(model, "k"))).toEqual({});
        expect(offeredInBox(model, find(model, "k"), "k/service")).toBeUndefined();
    });
});
