import { describe, expect, test } from "bun:test";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { generateInsidePuml, insidePumlAliases } from "./inside";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { type RoomModel, resolveReferences } from "./references";

const build = (...changes: Change[]): Model => applyChanges(emptyModel(), changes);

/** The Component Shopping Cart, a Policy, the System under Design, and the Kitchen as another System. */
const PIZZA = build(
    { op: "add_element", id: "shop", kind: "system", label: "Pizza Shop", systemUnderDesign: true },
    { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
    { op: "add_element", id: "kitchen", kind: "system", label: "Kitchen" },
    { op: "add_element", id: "add", kind: "command", label: "Add Pizza" },
    { op: "add_element", id: "empty", kind: "command", label: "Empty Cart" },
    { op: "add_element", id: "cancel", kind: "command", label: "Cancel Order" },
    { op: "add_element", id: "bake", kind: "command", label: "Bake Pizza" },
    { op: "add_element", id: "added", kind: "domain_event", label: "Pizza Added" },
    { op: "add_element", id: "baked", kind: "domain_event", label: "Pizza Baked" },
    { op: "add_element", id: "policy", kind: "policy", label: "Bake Every Pizza" },
    { op: "add_element", id: "view", kind: "read_model", label: "Cart View" },
    { op: "add_link", from: "add", to: "cart" },
    { op: "add_link", from: "empty", to: "cart" },
    { op: "add_link", from: "cancel", to: "shop" },
    { op: "add_link", from: "bake", to: "kitchen" },
    { op: "add_link", from: "cart", to: "added", command: "add" },
    { op: "add_link", from: "kitchen", to: "baked", command: "bake" },
    { op: "add_link", from: "added", to: "policy" },
    { op: "add_link", from: "policy", to: "bake" },
    { op: "add_link", from: "policy", to: "cancel" },
    { op: "add_link", from: "added", to: "view" },
    { op: "add_field", id: "f1", of: "add", name: "pizza ID", type: "id", identifies: "Pizza" },
    { op: "add_field", id: "f2", of: "add", name: "size", optional: true },
    { op: "add_field", id: "f3", of: "add", name: "extras", type: "group", list: true },
    { op: "add_field", id: "f4", of: "add", parent: "f3", name: "cheese", type: "yes_no" },
    { op: "set_carries_no_data", id: "empty", carriesNoData: true },
);

const inside = (model: Model, id: string, statements: string[] = []) =>
    generateInsidePuml(model, model.elements.find((e) => e.id === id)!, statements);

/** The `.puml` after the styling, which is the same for every inside. */
const drawn = (puml: string) => puml.slice(puml.indexOf("hide empty members\n\n") + "hide empty members\n\n".length);

describe("the inside of a Component", () => {
    test("is its application and domain part, with its Commands before it and its Domain Events and Read Models after them", () => {
        expect(drawn(inside(PIZZA, "cart"))).toBe(`class "Add Pizza" as e1 <<Command>> #A7C7E7 {
--
pizza ID: ID of Pizza
size (optional): <color:#B00020>undecided</color>
extras: list of groups
<U+00A0><U+00A0><U+00A0><U+00A0>cheese: yes/no
}
class "Empty Cart" as e2 <<Command>> #A7C7E7 {
--
<color:#777777>carries no data</color>
}
class "Pizza Added" as e3 <<Domain Event>> #FFB66C {
--
<color:#B00020>no fields described</color>
}
class "Cart View" as e4 <<Read Model>> #B5E3A1 {
--
<color:#B00020>no fields described</color>
--
<color:#B00020>lookup undecided</color>
--
<b>On Pizza Added</b>
<color:#777777>steps not described</color>
}
package "Shopping Cart" as module {
  class "Shopping Cart Service" as service <<Application Service>> #FFF6CC;line.dashed {
  --
  <b>Add Pizza</b>
  <color:#777777>creates Shopping Cart, returns ID</color>
  <color:#777777>steps not described</color>
  --
  <b>Empty Cart</b>
  <color:#777777>creates Shopping Cart, returns ID</color>
  <color:#777777>steps not described</color>
  }
  class "Shopping Cart" as aggregate <<Aggregate>> #FFE066;line.dashed {
  --
  <color:#B00020>nothing dictated yet</color>
  }
  class "Shopping Cart Repository" as repository <<Repository>> #EEEEEE;line.dashed
}

service ..> aggregate
repository ..> aggregate
e1 --> service
e2 --> service
service --> e3
e3 --> e4
@enduml`);
    });

    test("is never empty, even while it handles no Command", () => {
        const model = build({ op: "add_element", id: "k", kind: "component", label: "Order" });
        const puml = inside(model, "k");
        expect(puml).toContain("<color:#777777>no operations yet</color>");
        expect(puml).toContain("<color:#B00020>nothing dictated yet</color>");
    });

    test("stays the same when only something outside it changes", () => {
        const changed = applyChanges(PIZZA, [
            { op: "remove_element", id: "kitchen" },
            { op: "rename_element", id: "policy", label: "Bake at Once" },
            { op: "set_title", title: "Pizza Online" },
        ]);
        expect(inside(changed, "cart")).toBe(inside(PIZZA, "cart"));
    });

    test("has the Statements as comments", () => {
        expect(inside(PIZZA, "cart", ["the cart\nis a component"])).toStartWith(
            "@startuml\n' the cart is a component\nleft to right direction\n",
        );
    });
});

describe("the inside of a Policy", () => {
    const POLICY = `class "Pizza Added" as e1 <<Domain Event>> #FFB66C {
--
<color:#B00020>no fields described</color>
}
class "Cancel Order" as e2 <<Command>> #A7C7E7 {
--
<color:#B00020>not assigned to a Component</color>
<color:#B00020>no fields described</color>
}
class "Bake Pizza" as e3 <<Command>> #A7C7E7 {
--
<color:#B00020>no fields described</color>
}
package "Bake Every Pizza" as module {
  class "Bake Every Pizza Service" as service <<Application Service>> #EFE3FA;line.dashed {
  --
  <b>On Pizza Added</b>
  <color:#777777>steps not described</color>
  }
}

e1 --> service
service --> e2
service --> e3
@enduml`;

    test("is its Application Service, the Domain Events it reacts to and the Commands it issues", () => {
        expect(drawn(inside(PIZZA, "policy"))).toBe(POLICY);
    });

    test("is there in a Model without Components too", () => {
        const withoutCart = applyChanges(PIZZA, [{ op: "remove_element", id: "cart" }]);
        expect(inside(withoutCart, "policy")).toContain("Bake Every Pizza Service");
    });

    test("shows the Commands it issues before it reacts to a Domain Event", () => {
        const model = build(
            { op: "add_element", id: "p", kind: "policy", label: "Remind" },
            { op: "add_element", id: "c", kind: "command", label: "Send Reminder" },
            { op: "add_link", from: "p", to: "c" },
        );
        expect(inside(model, "p")).toContain("service --> e1");
    });
});

describe("the inside of a System", () => {
    test("is only its Commands and Domain Events", () => {
        expect(drawn(inside(PIZZA, "kitchen"))).toBe(`class "Bake Pizza" as e1 <<Command>> #A7C7E7 {
--
<color:#B00020>no fields described</color>
}
class "Pizza Baked" as e2 <<Domain Event>> #FFB66C {
--
<color:#B00020>no fields described</color>
}

e1 --> e2
@enduml`);
    });
});

describe("an Element with its original in another Model", () => {
    const order = build(
        { op: "set_title", title: "Order" },
        { op: "add_element", id: "placed", kind: "domain_event", label: "Order Placed" },
        { op: "add_field", id: "f1", of: "placed", name: "order ID", type: "id", identifies: "Order" },
        { op: "add_field", id: "f2", of: "placed", name: "extras" },
    );
    const room = (model: Model): RoomModel[] => [{ number: 1, boundedContext: DEFAULT_CONTEXT, model }];
    const kitchen = applyChanges(
        emptyModel(),
        [
            { op: "add_element", id: "start", kind: "domain_event", label: "Order Placed" },
            { op: "set_reference", id: "start", model: 1, original: "placed" },
            { op: "add_element", id: "p", kind: "policy", label: "Bake" },
            { op: "add_link", from: "start", to: "p" },
        ],
        { room: { number: 2, models: room(order) } },
    );
    /** The inside of the kitchen's Policy after these changes to the order Model. */
    const after = (...changes: Change[]) =>
        drawn(inside(resolveReferences(kitchen, room(applyChanges(order, changes)), 2), "p"));

    test("shows where that is, with the original's name and fields as they are now", () => {
        const puml = after({ op: "rename_element", id: "placed", label: "Order Submitted" });
        expect(puml).toStartWith(`class "Order Submitted" as e1 <<Domain Event>> #FFB66C {
--
<color:#777777><U+2197> Order</color>
--
order ID: ID of Order
extras: <color:#B00020>undecided</color>
}
`);
        expect(puml).toContain("<b>On Order Submitted</b>");
    });

    test("says red that the original was removed, and nothing about fields", () => {
        expect(
            after({ op: "remove_element", id: "placed" }),
        ).toStartWith(`class "Order Placed" as e1 <<Domain Event>> #FFB66C {
--
<color:#B00020>no longer in Order</color>
}
`);
    });
});

describe("an event-sourced Component", () => {
    const EVENT_SOURCED: Change = { op: "set_storage_style", id: "cart", storageStyle: "event_sourced" };
    const LINES = applyChanges(PIZZA, [
        { op: "set_carries_no_data", id: "added", carriesNoData: true },
        { op: "add_ddd_element", id: "line", kind: "entity", name: "Line", belongsTo: "cart" },
        { op: "add_field", id: "paid", of: "line", name: "paid", type: "yes_no" },
        { op: "add_field", id: "size", of: "line", name: "size", type: "text" },
        { op: "add_field", id: "lines", of: "cart", name: "lines", type: "ddd_element", holds: "line", list: true },
        { op: "add_field", id: "closed", of: "cart", name: "closed", type: "yes_no" },
    ]);
    const implied: Change[] = ["paid", "closed"].map((field) => ({
        op: "set_implied_field",
        domainEvent: "added",
        text: "It becomes no.",
        field,
    }));

    test("says so in its aggregate, with its implied fields and its Gaps in red", () => {
        const puml = inside(applyChanges(LINES, [EVENT_SOURCED, ...implied]), "cart");
        expect(puml).toContain(`class "Shopping Cart" as aggregate <<Aggregate>> #FFE066 {
  --
  <color:#777777>event-sourced</color>
  --`);
        expect(puml).toContain("Pizza Added implies paid of Line: It becomes");
        expect(puml).toContain("Pizza Added implies closed: It becomes no.");
        expect(puml).toContain("size: <color:#B00020>text, in no Domain Event</color>");
        expect(puml).toContain("paid: yes/no\n");
        // Empty Cart has no Domain Event.
        expect(puml).toContain(`class "Empty Cart" as e2 <<Command>> #A7C7E7 {
--
<color:#777777>carries no data</color>
--
<color:#B00020>leads to no Domain Event</color>
}`);
        expect(inside(applyChanges(LINES, [EVENT_SOURCED]), "cart")).toContain(
            "lines: <color:#B00020>list of Line, in no Domain Event</color>",
        );
    });

    test("is drawn as before while it is state-based, whether somebody said it or not", () => {
        const said: Change = { op: "set_storage_style", id: "cart", storageStyle: "state_based" };
        const puml = inside(applyChanges(LINES, [said]), "cart");
        expect(puml).toBe(inside(LINES, "cart"));
        expect(puml).toBe(inside(applyChanges(LINES, implied), "cart"));
        expect(puml).not.toMatch(/event-sourced|state-based|no Domain Event/);
    });
});

describe("dictated words inside a box", () => {
    /** The lines of the Command "Pay" when it is called `label` and carries a text called `name`. */
    const paying = (label: string, name: string) => {
        const model = build(
            { op: "add_element", id: "bank", kind: "system", label: "Bank" },
            { op: "add_element", id: "pay", kind: "command", label },
            { op: "add_link", from: "pay", to: "bank" },
            { op: "add_field", id: "f", of: "pay", name, type: "text" },
        );
        return drawn(inside(model, "bank")).split("\n");
    };

    test("keep parentheses on their line, because the box starts with a separator", () => {
        expect(paying("Pay (now)", "amount (net)").slice(0, 3)).toEqual([
            'class "Pay (now)" as e1 <<Command>> #A7C7E7 {',
            "--",
            "amount (net): text",
        ]);
    });

    test.each([
        ["!include secret", "<U+0021>include secret: text"],
        ["}", "<U+007D>: text"],
        ["'t Hof", "<U+0027>t Hof: text"],
        ["- a--b", "<U+002D> a<U+002D><U+002D>b: text"],
        ["<b>e-mail</b>", "<U+003C>b<U+003E>e-mail<U+003C>/b<U+003E>: text"],
        ["Größe §", "Größe §: text"],
    ])("are never read as PlantUML: %s", (name, line) => {
        expect(paying("Pay", name)[2]).toBe(line);
    });

    test("can't end the name of a box", () => {
        expect(paying('Pay "now"', "x")[0]).toStartWith('class "Pay &#34;now&#34;" as e1');
    });

    test("wrap when they are long, indented from the second line on", () => {
        const name = "the address that the driver takes the ordered pizza to";
        expect(paying("Pay", name).slice(2, 4)).toEqual([
            "the address that the driver takes the",
            "<U+00A0><U+00A0><U+00A0><U+00A0>ordered pizza to: text",
        ]);
    });
});

describe("the aliases drawn inside an Element", () => {
    test("are one for each Command, Domain Event and Read Model", () => {
        const cart = PIZZA.elements.find((e) => e.id === "cart")!;
        expect(insidePumlAliases(PIZZA, cart)).toEqual({ add: ["e1"], empty: ["e2"], added: ["e3"], view: ["e4"] });
    });
});
