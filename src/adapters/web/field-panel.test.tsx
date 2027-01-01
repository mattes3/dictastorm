import { describe, expect, test } from "bun:test";
import { DEFAULT_CONTEXT } from "../../domain/bounded-contexts";
import { GAP_EXAMPLES, gapIn } from "../../domain/gap-examples";
import { applyChanges, type Change, emptyModel, type Model } from "../../domain/model";
import { OFFER_EXAMPLES } from "../../domain/offer-examples";
import { pizzaRoomWithDelivery } from "../../domain/pizza-models";
import { type RoomModel, resolveReferences } from "../../domain/references";
import { shownNames } from "../../domain/shown-names";
import { threeModels } from "../../domain/stock-item-models";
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

/** The panel opened inside a Component, where every Gap is red. */
const panel = (model: Model, element: string | null) =>
    String(<FieldPanel base={BASE} model={model} open={{ view: "time", inside: "cart" }} element={element} />);

/** The panel opened from a View. */
const panelInView = (model: Model, element: string) =>
    String(<FieldPanel base={BASE} model={model} open={{ view: "time" }} element={element} />);

/** What the panel says, without its markup, the folded example sentences and what else can be said, in one line. */
const words = (html: string) =>
    html
        .replace(/<details id="also-say">.*?<\/details>/, "")
        .replace(/<ul class="sentences">.*?<\/ul>/g, "")
        .replace(/<p class="elsewhere">.*?<\/p>/g, "")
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
    test("says in red that a Command of an event-sourced Component leads to no Domain Event", () => {
        const model = pizza([{ op: "set_storage_style", id: "cart", storageStyle: "event_sourced" }, field("size")]);
        expect(gaps(panel(model, "add"))).toContain("Leads to no Domain Event");
        expect(gaps(panel(pizza([field("size")]), "add"))).not.toContain("Leads to no Domain Event");
    });

    test("is hidden and empty while no Element is open", () => {
        const html = panel(pizza(), null);
        expect(html).toMatch(/^<section id="field-panel"[^>]* hidden/);
        expect(html).not.toContain("data-element");
        expect(words(html)).toBe("");
    });

    test("offers what else can be said, folded and in no red, in a View too", () => {
        const model = pizza([field("quantity", { type: "whole_number" })]);
        for (const html of [panel(model, "add"), panelInView(model, "add")]) {
            const [folded] = html.match(/<details id="also-say">.*?<\/details>/)!;
            expect(folded).toStartWith('<details id="also-say"><summary>You can also say…</summary>');
            expect(folded).toContain("<small>Rejection</small>");
            expect(folded).toContain(
                'data-sentence="The command Add Pizza is rejected with Shop Closed." lang="en">The command Add Pizza is rejected with <mark>Shop Closed</mark>.',
            );
            expect(folded).not.toContain("gap");
        }
        expect(panel(model, "gone")).not.toContain("also-say");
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

    test("shows what a Command returns besides the ID, once a Modeler said it", () => {
        const model = pizza([field("size", { type: "text" }), field("code", { of: "cart", type: "text" })]);
        expect(words(panel(model, "add"))).not.toContain("Returns");
        const returning = applyChanges(model, [{ op: "set_returns", command: "add", field: "code", returns: true }]);
        for (const html of [panel(returning, "add"), panelInView(returning, "add")]) {
            expect(words(html)).toContain("Returns ID and code");
        }
    });

    test("shows what a Command returns and nobody stores, with its type", () => {
        const model = pizza([field("size", { type: "text" }), field("token", { part: "result", type: "text" })]);
        for (const html of [panel(model, "add"), panelInView(model, "add")]) {
            expect(words(html)).toMatch(/Returns ID\s+Returns, not stored\s+token\s+text/);
        }
        const undecided = pizza([field("size", { type: "text" }), field("token", { part: "result" })]);
        expect(gaps(panel(undecided, "add"))).toEqual(["undecided"]);
        // In a View, it is one of the questions for the design.
        expect(words(panelInView(undecided, "add"))).toContain("1 more question for the design");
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
        { room: { number: 3, models: [{ number: 12, boundedContext: DEFAULT_CONTEXT, model: order }] } },
    );
    const shown = (original: Model) =>
        panel(resolveReferences(kitchen, [{ number: 12, boundedContext: DEFAULT_CONTEXT, model: original }], 3), "a");

    test("shows the original's fields, undecided ones red, and links to its Model", () => {
        const html = shown(order);
        expect(html).toContain('↗ <a href="/app/rooms/AbCdEfGhIjKlMnOpQr-_09/models/12">Order</a>');
        expect(words(html)).toEndWith("↗ Order size undecided quantity whole number");
        expect(gaps(html)).toEqual(["undecided"]);
    });

    test("says for a Command where its Component is described, and leads inside it there (#133)", () => {
        const stock: Change = { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" };
        const room = (boundedContext = DEFAULT_CONTEXT) => [
            { number: 12, boundedContext, model: order },
            { number: 3, boundedContext: DEFAULT_CONTEXT, model: emptyModel() },
        ];
        const own = applyChanges(
            emptyModel(),
            [
                stock,
                { op: "set_reference", id: "cart", model: 12, original: "cart" },
                { op: "add_element", id: "a", kind: "command", label: "Empty Cart" },
                { op: "add_link", from: "a", to: "cart" },
            ],
            { room: { number: 3, models: room() } },
        );
        const html = panel(resolveReferences(own, room(), 3), "a");
        expect(html).toContain(
            '↗ <a href="/app/rooms/AbCdEfGhIjKlMnOpQr-_09/models/12?view=time&amp;inside=cart&amp;kind=component">Order</a>',
        );
        const apart = panel(resolveReferences(own, room({ number: 2, name: "Purchasing" }), 3), "a");
        expect(words(apart)).toContain("In another Bounded Context: Order");
    });

    test("names its Bounded Context, if that is another one", () => {
        const models = [
            { number: 12, boundedContext: { number: 2, name: "Purchasing" }, model: order },
            { number: 3, boundedContext: DEFAULT_CONTEXT, model: kitchen },
        ];
        expect(words(panel(resolveReferences(kitchen, models, 3), "a"))).toContain("↗ Purchasing: Order size");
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

    test("shows red what the Domain Event lacks to find it, and one gray line in a View", () => {
        const model = pizza([
            ...added,
            { op: "set_carries_no_data", id: "view", carriesNoData: true },
            { op: "set_carries_no_data", id: "added", carriesNoData: true },
            field("id", { of: "view", part: "inputs", name: "cart ID", type: "id", identifies: "Cart" }),
        ]);
        const html = panel(model, "view");
        expect(words(html)).toContain("On Pizza Added cart ID to find Cart &lt;View&gt;: origin unknown");
        expect(html).toContain("The domain event Pizza Added also carries the field “cart ID”.</button>");
        const inView = panelInView(model, "view");
        expect(gaps(inView)).toEqual([]);
        expect(words(inView)).toContain("1 more question for the design Domain Event “Pizza Added”, Lookup of");
    });

    test("shows where a Domain Event comes from that no Command produces", () => {
        const from = (...changes: Change[]) => panel(pizza([...added, ...changes]), "added");
        expect(gaps(from())).toEqual(["Origin undecided", "No fields described"]);
        const point: Change = { op: "set_event_origin", domainEvent: "added", origin: "point_in_time" };
        expect(gaps(from(point))).toEqual(["Point in time not described", "No fields described"]);
        expect(words(from({ ...point, when: "At noon." }))).toContain("Point in time: At noon.");
        expect(words(from({ ...point, origin: "outside" }))).toContain("Comes from outside");
    });

    test("says that a Domain Event is private, also where it is shown from another Model", () => {
        const command = { op: "add_link", from: "cart", to: "added", command: "add" } as const;
        const model = pizza([...added, command]);
        const withPrivate = applyChanges(model, [{ op: "set_private", id: "added", private: true }]);
        expect(words(panel(model, "added"))).not.toMatch(/private/i);
        expect(words(panel(withPrivate, "added"))).toContain("Private: it never leaves its Component");
        const referring = applyChanges(
            emptyModel(),
            [
                { op: "add_element", id: "start", kind: "domain_event", label: "Pizza Added" },
                { op: "set_reference", id: "start", model: 1, original: "added" },
            ],
            { room: { number: 2, models: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model }] } },
        );
        const shown = resolveReferences(
            referring,
            [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: withPrivate }],
            2,
        );
        const inView = panelInView(shown, "start");
        expect(words(inView)).toContain("Private in Model 1");
        expect(inView).toContain("The domain event Pizza Added now belongs to this Model.</button>");
        expect(inView).not.toContain("No fields described");
    });
});

describe("a Gap in the field panel", () => {
    /** What is not folded away: the summaries, without what they unfold. */
    const red = (html: string) => gaps(html.replace(/<details id="design-gaps">.*?<\/details>/, ""));

    test("unfolds its example sentences, with the parts to replace marked", () => {
        const html = panel(pizza([field("size")]), "add");
        expect(html).toMatch(
            /<details id="gap-[0-9a-f]+"><summary><span>size<\/span><span class="gap">undecided<\/span><\/summary><ul class="sentences">/,
        );
        expect(html).toContain(
            '<button type="button" data-sentence="The field “size” of the command Add Pizza is a text." lang="en">' +
                "The field “size” of the command Add Pizza is <mark>a text</mark>.</button>",
        );
    });

    test("escapes the names from the Model in a sentence", () => {
        const html = panel(pizza(), "view");
        expect(html).toContain('data-sentence="The read model Cart &lt;View&gt; carries no data."');
        expect(html).not.toContain("Cart <View>");
    });

    test("is red in a View if it is one of the Event Storming Layer, and one gray line otherwise", () => {
        const model = pizza([
            { op: "add_element", id: "added", kind: "domain_event", label: "Pizza Added" },
            { op: "add_link", from: "added", to: "view" },
        ]);
        const html = panelInView(model, "view");
        expect(red(html)).toEqual(["No fields described"]);
        expect(words(html)).toContain(
            "1 more question for the design Lookup of Read Model “Cart &lt;View&gt;”: lookup undecided",
        );
        expect(html).not.toContain("<h3>Lookup</h3>");
        expect(html).toContain("The read model Cart &lt;View&gt; is found by <mark>its ID</mark>.");
        expect(red(panelInView(model, "added"))).toEqual(["No fields described"]);
        expect(red(panelInView(model, "pay"))).toEqual(["Not assigned to a Component", "No fields described"]);
        expect(panel(model, "view")).not.toContain("more question");
    });

    test("counts the questions for the design", () => {
        const model = pizza([
            { op: "add_field", id: "total", of: "view", name: "total", type: "amount_of_money" },
            { op: "add_field", id: "count", of: "view", name: "count", type: "whole_number" },
        ]);
        const html = panelInView(model, "view");
        expect(red(html)).toEqual([]);
        expect(words(html)).toContain("total amount of money count whole number 3 more questions for the design");
    });

    test("leads to the Model of the original, if it can be closed only there", () => {
        const order = applyChanges(pizza(), [{ op: "set_title", title: "Order" }]);
        const models = [{ number: 12, boundedContext: DEFAULT_CONTEXT, model: order }];
        const kitchen = applyChanges(
            emptyModel(),
            [
                { op: "add_element", id: "a", kind: "command", label: "Add Pizza" },
                { op: "set_reference", id: "a", model: 12, original: "add" },
            ],
            { room: { number: 3, models } },
        );
        const html = panel(resolveReferences(kitchen, models, 3), "a");
        expect(html).toContain('Dictate it in <a href="/app/rooms/AbCdEfGhIjKlMnOpQr-_09/models/12">Order</a>');
        expect(html.replace(/<details id="also-say">.*?<\/details>/, "")).not.toContain("data-sentence");
    });
});

describe("a Command sent to another Bounded Context, in the field panel", () => {
    test("is red also in a View, until a Modeler says which Command it is there", () => {
        const { model, gap } = gapIn(GAP_EXAMPLES.find((e) => e.reason === "original not named")!);
        const html = panelInView(model, gap.element);
        expect(gaps(html)).toEqual(["Original not named"]);
        expect(html).toContain("Reserve Stock is the one from the ");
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
        room: { number: 3, models: [{ number: 12, boundedContext: DEFAULT_CONTEXT, model: menu }] },
    });
    const shown = (now: Model) =>
        panel(resolveReferences(order, [{ number: 12, boundedContext: DEFAULT_CONTEXT, model: now }], 3), "add");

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

describe("the field panel of an Actor", () => {
    const known = [
        field("customer ID", { of: "customer", type: "id", identifies: "Customer" }),
        field("tier", { of: "customer" }),
    ];

    test("says what the application knows about them, and what is undecided, in a View too", () => {
        for (const html of [panel(pizza(known), "customer"), panelInView(pizza(known), "customer")]) {
            expect(words(html)).toBe("Customer Actor ✕ Known by customer ID ID of Customer tier undecided");
            expect(gaps(html)).toEqual(["undecided"]);
        }
    });

    test("has nothing red while nobody has said it", () => {
        const html = panel(pizza(), "customer");
        expect(words(html)).toBe("Customer Actor ✕ Nobody has said what this Actor is known by");
        expect(gaps(html)).toEqual([]);
        expect(html).toContain("The actor Customer is known by");
    });
});

describe("the field panel of an Actor whom other Models of the Room describe too", () => {
    const customerId = { name: "customer ID", type: "id", identifies: "Customer" } as const;
    const other = (number: number, title: string, more: Partial<Extract<Change, { op: "add_field" }>>) => ({
        number,
        boundedContext: { number, name: `Context ${number}` },
        model: applyChanges(emptyModel(), [
            { op: "set_title", title },
            { op: "add_element", id: "c", kind: "actor", label: "customer" },
            field("known", { of: "c", ...more }),
        ]),
    });
    const inRoom = (others: ReturnType<typeof other>[], ...changes: Change[]) => {
        const model = pizza([field("customer ID", customerId), ...changes]);
        return resolveReferences(model, [{ number: 3, boundedContext: DEFAULT_CONTEXT, model }, ...others], 3);
    };
    const ORDER = other(1, "Order", customerId);
    const CRM = other(2, "CRM", { name: "customer ID", type: "text" });

    test("has their fields, each with a link to its Model, and says what comes from the Actor", () => {
        const model = inRoom([ORDER], field("tier", { of: "customer", type: "text" }));
        const html = panel(model, "customer");
        expect(words(html)).toBe("Customer Actor ✕ Known by tier text customer ID ID of Customer ↗ Order");
        expect(html).toContain('↗ <a href="/app/rooms/AbCdEfGhIjKlMnOpQr-_09/models/1">Order</a>');
        expect(words(panel(model, "add"))).toContain("When Customer issues it From the Actor: customer ID");
    });

    test("shows two different types red, in a View too, and that the origin is unknown", () => {
        const model = inRoom([CRM], field("own", { of: "customer", ...customerId }));
        for (const html of [panel(model, "customer"), panelInView(model, "customer")]) {
            expect(gaps(html)).toEqual(["ID of Customer, two different types"]);
            expect(words(html)).toEndWith("customer ID text ↗ CRM");
            expect(html).toContain(
                "The field “customer ID” of the actor Customer has the same type as in the Model “CRM”.",
            );
        }
        const command = panel(model, "add");
        expect(gaps(command)).toContain("Origin unknown: customer ID");
        expect(words(command)).not.toContain("Entered");
    });

    test("leads to one of the other Models if only they say the two types", () => {
        const html = panel(inRoom([ORDER, CRM]), "customer");
        expect(gaps(html)).toEqual(["ID of Customer, two different types"]);
        expect(html).toMatch(/Dictate it in <a href="[^"]*models\/1">Order<\/a>, where it was said\./);
    });
});

describe("what each Actor of a Command supplies, in the field panel", () => {
    const customerId = { type: "id", identifies: "Customer" } as const;
    const carried = [field("customer ID", customerId), field("size", { type: "text" })];
    const visitor: Change[] = [
        { op: "add_element", id: "visitor", kind: "actor", label: "Visitor" },
        { op: "add_link", from: "visitor", to: "add" },
    ];
    const known = field("known", { ...customerId, of: "customer", name: "customer ID" });
    const leftOut: Change = {
        op: "set_actor_origin",
        actor: "visitor",
        of: "add",
        field: "customer ID",
        origin: "left_out",
    };

    test("stands below the fields, for each Actor on their own, in a View too", () => {
        const model = pizza([...carried, ...visitor, known, leftOut]);
        for (const html of [panel(model, "add"), panelInView(model, "add")]) {
            expect(words(html)).toContain(
                "customer ID ID of Customer size text " +
                    "When Customer issues it From the Actor: customer ID Entered: size " +
                    "When Visitor issues it Entered: size Left out: customer ID",
            );
        }
    });

    test("names the field of the Actor if it has another name", () => {
        const from: Change = { ...leftOut, actor: "customer", field: "size", origin: "from_actor", fromField: "tier" };
        const model = pizza([...carried, field("tier", { of: "customer", type: "text" }), from]);
        expect(words(panel(model, "add"))).toContain(
            "When Customer issues it From the Actor: size (their tier) Entered: customer ID",
        );
    });

    test("has a red question for each field that nobody has decided, and in a View one gray line for them", () => {
        const model = pizza([...carried, ...visitor, known]);
        const question = "Add Pizza: does the Visitor enter the customer ID, or leave it out?";
        const html = panel(model, "add");
        expect(gaps(html)).toContain("Origin unknown: customer ID");
        expect(words(html)).toContain(question);
        expect(html).toContain("the actor Visitor enters the field “customer ID”.");
        const inView = panelInView(model, "add");
        expect(gaps(inView)).toEqual([]);
        expect(words(inView)).toContain(
            "When Visitor issues it Entered: size Origin unknown: customer ID 1 more question",
        );
        expect(words(inView)).toContain(question);
    });

    test("shows red that an Actor leaves out what the Command requires", () => {
        const html = panel(pizza([...carried, ...visitor, known, leftOut]), "add");
        expect(gaps(html)).toContain("Required, but left out: customer ID");
        expect(words(html)).toContain(
            "Add Pizza: the Visitor leaves out the customer ID, but the Command requires it.",
        );
    });

    test("names the group of a field inside it", () => {
        const recipient = [
            field("recipient", { type: "group" }),
            field("whose", { ...customerId, name: "customer ID", parent: "recipient" }),
        ];
        const model = pizza([...recipient, known]);
        const html = panel(model, "add");
        expect(gaps(html)).toContain("Origin unknown: customer ID in the recipient");
        expect(words(html)).toContain(
            "Add Pizza: is the customer ID in the recipient that of the Customer, or does the Customer enter it?",
        );
        const from: Change = { ...leftOut, actor: "customer", field: "whose", origin: "from_actor" };
        from.fromField = "customer ID";
        expect(words(panel(pizza([...recipient, known, from]), "add"))).toContain(
            "When Customer issues it From the Actor: customer ID in the recipient Entered: the rest of recipient",
        );
    });

    test("is left out while no Actor of the Command has fields and nothing is dictated", () => {
        expect(words(panel(pizza([...carried, ...visitor]), "add"))).not.toContain("issues it");
        expect(words(panel(pizza([...visitor, known]), "add"))).not.toContain("issues it");
        expect(words(panel(pizza([...carried, ...visitor, leftOut]), "add"))).toContain("When Visitor issues it");
    });
});

describe("what each Actor of a Read Model supplies, in the field panel", () => {
    const customerId = { type: "id", identifies: "Customer" } as const;
    const MY_ORDERS: Change[] = [
        { op: "add_element", id: "mine", kind: "read_model", label: "My Orders" },
        { op: "add_element", id: "agent", kind: "actor", label: "Support Agent" },
        { op: "add_link", from: "mine", to: "customer" },
        { op: "add_link", from: "mine", to: "agent" },
        field("known", { ...customerId, of: "customer", name: "customer ID" }),
        field("whose", { ...customerId, of: "mine", part: "inputs", name: "customer ID" }),
        field("year", { of: "mine", part: "inputs", type: "whole_number", optional: true }),
    ];
    const says = (field: string, origin: "entered" | "left_out"): Change => ({
        op: "set_actor_origin",
        actor: "agent",
        of: "mine",
        field,
        origin,
    });

    test("stands below what it is found by, for each Actor on their own, in a View too", () => {
        const model = pizza([...MY_ORDERS, says("whose", "entered"), says("year", "left_out")]);
        for (const html of [panel(model, "mine"), panelInView(model, "mine")]) {
            expect(words(html)).toContain(
                "Found by customer ID ID of Customer year optional whole number " +
                    "When Customer sees it From the Actor: customer ID Entered: year " +
                    "When Support Agent sees it Entered: customer ID Left out: year",
            );
        }
    });

    test("has a red question for each input that nobody has decided, and in a View one in the gray line", () => {
        const model = pizza(MY_ORDERS);
        const question = "My Orders: does the Support Agent enter the customer ID, or leave it out?";
        const html = panel(model, "mine");
        expect(gaps(html)).toContain("Origin unknown: customer ID");
        expect(words(html)).toContain(question);
        const inView = panelInView(model, "mine");
        expect(gaps(inView)).not.toContain("Origin unknown: customer ID");
        expect(words(inView)).toContain("When Support Agent sees it Entered: year Origin unknown: customer ID");
        expect(words(inView)).toContain(question);
    });

    test("is left out without a Lookup, and if there is only one", () => {
        const without = MY_ORDERS.filter((c) => c.op !== "add_field" || c.of !== "mine");
        for (const changes of [without, [...without, { op: "set_only_one", id: "mine", onlyOne: true } as Change]]) {
            expect(words(panel(pizza(changes), "mine"))).not.toContain("sees it");
        }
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
        "is every copy of a Command, Domain Event, Read Model or Actor, in the %s View",
        (view) => {
            const aliases = diagramAliases(booked, view);
            const opens = openedBy(booked, aliases);
            const drawn = ["customer", "add", "pay", "view", "added"].flatMap((id) =>
                (aliases[id] ?? []).map((a) => [a, id]),
            );
            expect(Object.entries(opens).sort()).toEqual(drawn.sort() as [string, string][]);
            expect(Object.values(opens)).toContain("add");
            expect(Object.values(opens)).toContain("added");
        },
    );

    test("is each of several copies of the same Element", () => {
        expect(openedBy(booked, { add: ["left", "right"], customer: ["c"], why: ["w"], gone: ["g"] })).toEqual({
            left: "add",
            right: "add",
            c: "customer",
        });
    });

    test("is written for the drawing it belongs to", () => {
        const html = String(<Openers model={booked} aliases={{ add: ["e4"] }} hash="h7" />);
        expect(html).toBe(
            '<div id="openers" hidden="" data-hash="h7" data-elements="{&quot;e4&quot;:&quot;add&quot;}" data-boxes="{}"></div>',
        );
    });
});

test("the field panel shows no name that `shownNames` doesn't have, so a Script has it too", () => {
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
        text
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
            .replace(/&quot;/g, '"')
            .replace(/&#39;/g, "'")
            .replace(/&amp;/g, "&");
    /** Titles, headings, fields, links, and the names after "Reads", "Returns" and the like. */
    const namesIn = (html: string): string[] => {
        const said = html
            .replace(/<details id="(?:also-say|design-gaps)">.*?<\/details>/g, "")
            .replace(/<ul class="sentences">.*?<\/ul>/g, "")
            .replace(/<p class="elsewhere">.*?<\/p>/g, "");
        const all = (pattern: RegExp) => [...said.matchAll(pattern)].flatMap(([, ...found]) => found);
        return [
            ...all(/<h2>([^<]*?) </g),
            ...all(/<h3>(On [^<]*)</g),
            ...all(/<h3>\s*When ([^<]*?) (?:sees|issues) it/g),
            ...all(/<li><span>([^<]*)</g),
            ...all(/<li><details[^>]*><summary><span>([^<]*)</g),
            ...all(/<a [^>]*>([^<]*)</g),
            ...all(/<span class="(?:type|gap)">(?:list of )?ID of ([^<,]*)/g),
            ...all(/<span class="(?:type|gap)">(?:list of )?choice: ([^<]*)</g).flatMap((list) => list!.split(", ")),
            ...all(/<p>Takes ([^<,]*?) from (?:([^<,]*?) of )?([^<,]*)</g),
            ...all(/<p>(?:Reads|Returns|From the Actor:|Entered:|Left out:) ([^<]*)</g).flatMap((list) =>
                list!
                    .replace(/\(their (.*?)\)/g, ", $1")
                    .replace(/the rest of /g, "")
                    .split(/ ?, | and | in the /),
            ),
        ].flatMap((name) => (name ? [plain(name)] : []));
    };
    const missing = new Set<string>();
    let count = 0;
    for (const room of rooms) {
        for (const { number, model } of room) {
            const resolved = resolveReferences(model, room, number);
            const listed = new Set(shownNames(resolved).map((n) => n.name));
            for (const { id } of resolved.elements) {
                // A Model without a Title has only a number, and that is no name.
                for (const name of namesIn(panel(resolved, id)).filter((n) => !/^Model \d+$/.test(n))) {
                    count++;
                    if (!listed.has(name)) missing.add(name);
                }
            }
        }
    }
    expect([...missing]).toEqual([]);
    expect(count).toBeGreaterThan(1000);
});
