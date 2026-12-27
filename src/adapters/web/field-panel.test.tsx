import { describe, expect, test } from "bun:test";
import { applyChanges, type Change, emptyModel, type Model } from "../../domain/model";
import { resolveReferences } from "../../domain/references";
import { diagramAliases, type View } from "../../domain/views";
import { FieldPanel, Openers, openedBy } from "./field-panel";

const BASE = "/app/rooms/AbCdEfGhIjKlMnOpQr-_09/models/3";

/** The customer adds a pizza to the cart: "Add Pizza" goes to a Component, "Pay" to the System under Design. */
const pizza = (changes: Change[] = []): Model =>
    applyChanges(emptyModel(), [
        { op: "add_element", id: "shop", kind: "system", label: "Pizza Shop", systemUnderDesign: true },
        { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
        { op: "add_element", id: "customer", kind: "actor", label: "Customer" },
        { op: "add_element", id: "add", kind: "command", label: "Add Pizza" },
        { op: "add_element", id: "pay", kind: "command", label: "Pay" },
        { op: "add_element", id: "view", kind: "read_model", label: "Cart <View>" },
        { op: "add_link", from: "add", to: "cart" },
        { op: "add_link", from: "pay", to: "shop" },
        { op: "add_link", from: "customer", to: "add" },
        { op: "add_link", from: "customer", to: "pay" },
        ...changes,
    ]);

const panel = (model: Model, element: string | null) =>
    String(<FieldPanel base={BASE} model={model} view="time" element={element} />);

/** What the panel says, without its markup, in one line. */
const words = (html: string) =>
    html
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ")
        .trim();

/** The texts marked as a Gap, which are drawn red. */
const gaps = (html: string) => [...html.matchAll(/class="gap"[^>]*>([^<]*)</g)].map(([, text]) => text);

const field = (id: string, more: Partial<Extract<Change, { op: "add_field" }>> = {}): Change => ({
    op: "add_field",
    id,
    of: "add",
    name: id,
    ...more,
});

describe("the field panel", () => {
    test("is hidden and empty while no Element is open", () => {
        const html = panel(pizza(), null);
        expect(html).toMatch(/^<section id="field-panel"[^>]* hidden/);
        expect(html).not.toContain("data-element");
        expect(words(html)).toBe("");
    });

    test("shows the fields of a Value Object below the field that holds it", () => {
        const model = pizza([
            { op: "add_ddd_element", id: "line", kind: "value_object", name: "Line Item", belongsTo: "cart" },
            field("quantity", { of: "line", type: "whole_number" }),
            field("extras", { of: "line" }),
            field("lines", { type: "ddd_element", holds: "line", list: true }),
        ]);
        const html = panel(model, "add");
        expect(words(html)).toContain("lines list of Line Item quantity whole number extras undecided");
        expect(gaps(html)).toEqual(["undecided"]);
    });

    test("names the Element and its kind, escaped", () => {
        const html = panel(pizza(), "view");
        expect(html).toContain('data-element="view"');
        expect(html).toContain("Cart &lt;View&gt;");
        expect(words(html)).toContain("Read Model");
        expect(html).toContain('id="close-field-panel"');
    });

    test.each<[Partial<Extract<Change, { op: "add_field" }>>, string]>([
        [{ type: "text" }, "text"],
        [{ type: "whole_number" }, "whole number"],
        [{ type: "yes_no" }, "yes/no"],
        [{ type: "amount_of_money", list: true }, "list of amount of money"],
        [{ type: "choice", allowedValues: ["small", "large"] }, "choice: small, large"],
        [{ type: "id", identifies: "Pizza" }, "ID of Pizza"],
        [{ type: "id", identifies: "Pizza", list: true }, "list of ID of Pizza"],
        [{ type: "date", optional: true }, "optional date"],
    ])("shows a field %j as “%s”", (description, shown) => {
        const html = panel(pizza([field("it", description)]), "add");
        expect(words(html)).toEndWith(`it ${shown}`);
        expect(gaps(html)).toEqual([]);
    });

    test("shows an undecided field red, also when it is an optional list", () => {
        const html = panel(pizza([field("size"), field("extras", { list: true, optional: true })]), "add");
        expect(words(html)).toEndWith("size undecided extras optional list, undecided");
        expect(gaps(html)).toEqual(["undecided", "list, undecided"]);
    });

    test("puts the fields of a group into a list of their own below it", () => {
        const html = panel(
            pizza([
                field("lines", { type: "group", list: true }),
                field("quantity", { type: "whole_number", parent: "lines" }),
                field("note", { type: "text" }),
            ]),
            "add",
        );
        expect(words(html)).toEndWith("lines list of groups quantity whole number note text");
        expect(html).toMatch(/lines<.*<ul class="fields"><li>.*quantity.*<\/li><\/ul><\/li><li>.*note/);
    });

    test("shows a group red while nobody said what is inside", () => {
        const html = panel(pizza([field("lines", { type: "group" })]), "add");
        expect(gaps(html)).toEqual(["group, no fields described"]);
    });

    test("tells “no fields described”, a Gap, from “carries no data”", () => {
        expect(gaps(panel(pizza(), "add"))).toEqual(["No fields described"]);
        const without = panel(pizza([{ op: "set_carries_no_data", id: "add", carriesNoData: true }]), "add");
        expect(gaps(without)).toEqual([]);
        expect(words(without)).toEndWith("Carries no data");
    });

    test("shows red that a Command isn't assigned to a Component", () => {
        expect(gaps(panel(pizza(), "pay"))).toEqual(["Not assigned to a Component", "No fields described"]);
    });

    test("says that the Element was removed, and stays open", () => {
        const html = panel(pizza([{ op: "remove_element", id: "add" }]), "add");
        expect(html).toContain('data-element="add"');
        expect(html).not.toMatch(/^<section[^>]* hidden/);
        expect(words(html)).toContain("This Element was removed from the Model.");
        expect(html).toContain('id="close-field-panel"');
    });
});

describe("the field panel of an Element with its original in another Model", () => {
    const order = pizza([
        { op: "set_title", title: "Order" },
        field("size"),
        field("quantity", { type: "whole_number" }),
    ]);
    const kitchen = applyChanges(
        emptyModel(),
        [
            { op: "add_element", id: "a", kind: "command", label: "Add Pizza" },
            { op: "set_reference", id: "a", model: 12, original: "add" },
        ],
        { room: { number: 3, models: [{ number: 12, model: order }] } },
    );
    const shown = (original: Model) => panel(resolveReferences(kitchen, [{ number: 12, model: original }]), "a");

    test("shows the original's fields, undecided ones red, and links to its Model", () => {
        const html = shown(order);
        expect(html).toContain('↗ <a href="/app/rooms/AbCdEfGhIjKlMnOpQr-_09/models/12">Order</a>');
        expect(words(html)).toEndWith("↗ Order size undecided quantity whole number");
        expect(gaps(html)).toEqual(["undecided"]);
    });

    test("says red that the original was removed", () => {
        const html = shown(applyChanges(order, [{ op: "remove_element", id: "add" }]));
        expect(words(html)).toEndWith("Add Pizza Command ✕ No longer in Order");
        expect(gaps(html)).toEqual(["No longer in "]);
    });
});

describe("a Read Model or Domain Event in the field panel", () => {
    const added: Change[] = [
        { op: "add_element", id: "added", kind: "domain_event", label: "Pizza Added" },
        { op: "add_link", from: "added", to: "view" },
    ];

    test("shows how the Read Model is found, and each Projection with what it reads and its steps", () => {
        const model = pizza([
            ...added,
            { op: "add_element", id: "menu", kind: "read_model", label: "Menu" },
            { op: "set_carries_no_data", id: "view", carriesNoData: true },
            {
                op: "add_field",
                id: "cart-ID",
                of: "view",
                part: "inputs",
                name: "cart ID",
                type: "id",
                identifies: "Cart",
            },
            { op: "add_step", id: "s", of: "view", on: "added", text: "Add <it>." },
            { op: "add_read", of: "view", on: "added", readModel: "menu" },
        ]);
        const html = panel(model, "view");
        expect(words(html)).toContain(
            "Carries no data Lookup Found by cart ID ID of Cart On Pizza Added Reads Menu Add &lt;it&gt;.",
        );
        expect(gaps(html)).toEqual([]);
    });

    test("shows red that nobody said how it is found, but not that its steps are missing", () => {
        const html = panel(pizza(added), "view");
        expect(gaps(html)).toEqual(["No fields described", "Lookup undecided"]);
        expect(words(html)).toContain("On Pizza Added Steps not described");
        const one = panel(pizza([{ op: "set_only_one", id: "view", onlyOne: true }]), "view");
        expect(words(one)).toContain("There is only one");
    });

    test("shows where a Domain Event comes from that no Command produces", () => {
        const from = (...changes: Change[]) => panel(pizza([...added, ...changes]), "added");
        expect(gaps(from())).toEqual(["Origin undecided", "No fields described"]);
        const point: Change = { op: "set_event_origin", domainEvent: "added", origin: "point_in_time" };
        expect(gaps(from(point))).toEqual(["Point in time not described", "No fields described"]);
        expect(words(from({ ...point, when: "At noon." }))).toContain("Point in time: At noon.");
        expect(words(from({ ...point, origin: "outside" }))).toContain("Comes from outside");
    });
});

describe("an ID in the field panel", () => {
    const MODELS = "/app/rooms/AbCdEfGhIjKlMnOpQr-_09/models";
    const menu = applyChanges(emptyModel(), [
        { op: "set_title", title: "Menu Care" },
        { op: "add_element", id: "menu", kind: "component", label: "Menu" },
        { op: "add_ddd_element", id: "p", kind: "entity", name: "Pizza", belongsTo: "menu" },
    ]);
    const reference = { type: "id", identifies: "Pizza", refersTo: "p", refersToModel: 12 } as const;
    const order = applyChanges(pizza(), [field("pizza ID", reference)], {
        room: { number: 3, models: [{ number: 12, model: menu }] },
    });
    const shown = (now: Model) => panel(resolveReferences(order, [{ number: 12, model: now }]), "add");

    test("shows the Entity of another Model, with a link inside its Component there", () => {
        const html = shown(menu);
        expect(words(html)).toEndWith("pizza ID ID of Pizza ↗ Entity Pizza in Menu , from “Menu Care”");
        expect(html).toContain(`<a href="${MODELS}/12?view=time&amp;inside=menu&amp;kind=component">Menu</a>`);
        expect(gaps(html)).toEqual([]);
    });

    test("shows an aggregate of this Model, with a link inside its Component", () => {
        const html = panel(pizza([field("cart ID", { type: "id", identifies: "Cart", refersTo: "cart" })]), "add");
        expect(words(html)).toEndWith("cart ID ID of Cart ↗ Aggregate Shopping Cart");
        expect(html).toContain(`hx-get="${BASE}/main?view=time&amp;inside=cart&amp;kind=component"`);
    });

    test("is red once what it refers to was removed", () => {
        const html = shown(applyChanges(menu, [{ op: "remove_ddd_element", id: "p" }]));
        expect(words(html)).toEndWith("ID of Pizza No longer in Menu Care");
        expect(gaps(html)).toEqual(["ID of Pizza"]);
        expect(html).toContain(`<a href="${MODELS}/12">Menu Care</a>`);
    });
});

describe("what opens the field panel", () => {
    const booked = pizza([
        { op: "add_element", id: "added", kind: "domain_event", label: "Pizza Added" },
        { op: "add_link", from: "cart", to: "added", command: "add" },
        { op: "add_link", from: "added", to: "view" },
        { op: "add_element", id: "why", kind: "hot_spot", label: "Why?" },
    ]);

    test.each<View>(["time", "responsibility"])(
        "is every copy of a Command, Domain Event or Read Model, in the %s View",
        (view) => {
            const aliases = diagramAliases(booked, view);
            const opens = openedBy(booked, aliases);
            const drawn = ["add", "pay", "view", "added"].flatMap((id) => (aliases[id] ?? []).map((a) => [a, id]));
            expect(Object.entries(opens).sort()).toEqual(drawn.sort() as [string, string][]);
            expect(Object.values(opens)).toContain("add");
            expect(Object.values(opens)).toContain("added");
        },
    );

    test("is each of several copies of the same Element", () => {
        expect(openedBy(booked, { add: ["left", "right"], customer: ["c"], why: ["w"], gone: ["g"] })).toEqual({
            left: "add",
            right: "add",
        });
    });

    test("is written for the drawing it belongs to", () => {
        const html = String(<Openers model={booked} aliases={{ add: ["e4"] }} hash="h7" />);
        expect(html).toBe(
            '<div id="openers" hidden="" data-hash="h7" data-elements="{&quot;e4&quot;:&quot;add&quot;}"></div>',
        );
    });
});
