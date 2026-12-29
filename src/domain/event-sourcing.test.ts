import { describe, expect, test } from "bun:test";
import { aggregateDetails } from "./ddd";
import { impliedFieldsOf } from "./event-sourcing";
import { gapsOf } from "./gaps";
import { generatePuml } from "./generator";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { MENU, ORDER as ORDER_MODEL, pizzaRoom, resolvedIn } from "./pizza-models";

type Style = Extract<Change, { op: "set_storage_style" }>["storageStyle"];
type AddField = Extract<Change, { op: "add_field" }>;

const style = (id: string, storageStyle: Style): Change => ({ op: "set_storage_style", id, storageStyle });
const EVENT_SOURCED = style("order", "event_sourced");
const field = (of: string, id: string, name: string, more: Partial<AddField> = {}): Change => ({
    op: "add_field",
    id,
    of,
    name,
    type: "text",
    ...more,
});
const FINDER: Change = { op: "add_operation", id: "late", of: "order", name: "Find Late", finder: true };
const NO_DATA: Change = { op: "set_keeps_data", id: "order", keepsData: false };

/** The Command Place Order, which the Component Order handles. */
const ORDER = applyChanges(emptyModel(), [
    { op: "add_element", id: "place", kind: "command", label: "Place Order" },
    { op: "add_element", id: "order", kind: "component", label: "Order" },
    { op: "add_link", from: "place", to: "order" },
]);

const styleOf = (model: Model, id = "order") => aggregateDetails(model, id)?.storageStyle;
function refusal(model: Model, ...changes: Change[]): string {
    try {
        applyChanges(model, changes);
    } catch (e) {
        return (e as Error).message;
    }
    throw new Error("nothing was refused");
}

describe("the Storage Style of a Component", () => {
    test("is what Modelers said last, and can be left open again", () => {
        const eventSourced = applyChanges(ORDER, [EVENT_SOURCED]);
        expect(styleOf(eventSourced)).toBe("event_sourced");
        expect(styleOf(applyChanges(eventSourced, [style("order", "state_based")]))).toBe("state_based");
        expect(applyChanges(eventSourced, [style("order", null)])).toEqual(ORDER);
    });

    test("is no Gap and changes no diagram while nobody has said it", () => {
        const said = applyChanges(ORDER, [style("order", "state_based")]);
        expect(gapsOf(said)).toEqual(gapsOf(ORDER));
        expect(generatePuml(said, [])).toBe(generatePuml(ORDER, []));
    });

    test("is only for a Component, and one of the two", () => {
        expect(refusal(ORDER, style("place", "event_sourced"))).toContain("only a Component");
        expect(refusal(ORDER, style("order", "snapshots" as Style))).toContain("allowed: state_based, event_sourced");
    });

    test("stays when the Component is renamed or its aggregate moves", () => {
        const model = applyChanges(ORDER, [
            EVENT_SOURCED,
            { op: "rename_element", id: "order", label: "Purchase" },
            { op: "add_element", id: "sale", kind: "component", label: "Sale" },
            { op: "move_ddd_element", id: "order", belongsTo: "sale" },
        ]);
        expect(styleOf(model, "sale")).toBe("event_sourced");
        expect(styleOf(model)).toBeUndefined();
    });

    test("isn't chosen by the backend when two Components with different ones become one", () => {
        const both = applyChanges(ORDER, [
            EVENT_SOURCED,
            { op: "add_element", id: "sale", kind: "component", label: "Sale" },
            style("sale", "state_based"),
        ]);
        const move: Change = { op: "move_ddd_element", id: "order", belongsTo: "sale" };
        expect(refusal(both, move)).toContain("Storage Style");
        expect(styleOf(applyChanges(both, [style("sale", "event_sourced"), move]), "sale")).toBe("event_sourced");
    });

    test("contradicts that the Component keeps no data, in either order", () => {
        for (const said of [EVENT_SOURCED, style("order", "state_based")]) {
            for (const [first, second] of [
                [said, NO_DATA],
                [NO_DATA, said],
            ] as const) {
                const message = refusal(applyChanges(ORDER, [first]), second);
                expect(message).toContain("the Storage Style (set_storage_style)");
                expect(message).toContain("Leave what was said first as it is, and add a Hot Spot");
            }
        }
    });

    test("leaves no place for a finder when it is event-sourced, in either order", () => {
        for (const [first, second] of [
            [EVENT_SOURCED, FINDER],
            [FINDER, EVENT_SOURCED],
        ] as const) {
            const message = refusal(applyChanges(ORDER, [first]), second);
            expect(message).toContain('the finder "Find Late"');
            expect(message).toContain("a Read Model takes the place of a finder");
            expect(message).toContain("Leave what was said first as it is, and add a Hot Spot");
        }
        expect(() => applyChanges(ORDER, [style("order", "state_based"), FINDER])).not.toThrow();
        const decided: Change[] = [{ op: "remove_operation", id: "late" }, EVENT_SOURCED];
        expect(styleOf(applyChanges(applyChanges(ORDER, [FINDER]), decided))).toBe("event_sourced");
    });
});

/** What the Gaps with this reason are at: the field if they name one, or else the Element. */
const gapsFor = (reason: string, model: Model) => gapsOf(model).flatMap((g) => (g.reason === reason ? [g] : []));
const notReplayed = (model: Model) =>
    gapsFor("in no Domain Event", model).map(({ element, field }) => [element, field]);
const withoutEvent = (model: Model) => gapsFor("leads to no Domain Event", model).map((g) => g.element);

/** The event-sourced Component Order: Place Order leads to Order Placed, which carries the quantity. */
const PLACED = applyChanges(ORDER, [
    EVENT_SOURCED,
    { op: "add_element", id: "placed", kind: "domain_event", label: "Order Placed" },
    { op: "add_link", from: "order", to: "placed", command: "place" },
    field("placed", "placed-quantity", "quantity", { type: "whole_number" }),
    field("order", "order-id", "order ID", { type: "id", identifies: "Order", refersTo: "order" }),
    field("order", "order-quantity", "quantity", { type: "whole_number" }),
]);
const entity = (id: string, name: string, kind: "entity" | "value_object" = "entity"): Change => ({
    op: "add_ddd_element",
    id,
    kind,
    name,
    belongsTo: "order",
});
const holding = (id: string, name: string, holds: string, more: Partial<AddField> = {}) =>
    field("order", id, name, { type: "ddd_element", holds, ...more });

describe("a Command that an event-sourced Component handles", () => {
    test("has a Gap while it leads to no Domain Event, also when it ends its aggregate", () => {
        const eventSourced = applyChanges(ORDER, [EVENT_SOURCED]);
        expect(withoutEvent(eventSourced)).toEqual(["place"]);
        expect(
            withoutEvent(applyChanges(eventSourced, [{ op: "set_creation", command: "place", creation: "ends" }])),
        ).toEqual(["place"]);
        expect(withoutEvent(PLACED)).toEqual([]);
        expect(withoutEvent(applyChanges(PLACED, [{ op: "set_private", id: "placed", private: true }]))).toEqual([]);
    });

    test("has none in a state-based Component", () => {
        expect(withoutEvent(ORDER)).toEqual([]);
        expect(withoutEvent(applyChanges(ORDER, [style("order", "state_based")]))).toEqual([]);
    });
});

describe("a field of an event-sourced Component", () => {
    const WISH = field("order", "wish", "wish", { optional: true });

    test("is a Gap while no Domain Event carries it, also an optional one, but never the ID of the aggregate", () => {
        expect(notReplayed(PLACED)).toEqual([]);
        const model = applyChanges(PLACED, [WISH]);
        expect(notReplayed(model)).toEqual([["order/aggregate", "wish"]]);
        expect(notReplayed(applyChanges(model, [style("order", "state_based")]))).toEqual([]);
        expect(notReplayed(applyChanges(model, [style("order", null)]))).toEqual([]);
        expect(notReplayed(applyChanges(model, [field("placed", "placed-wish", "wish")]))).toEqual([]);
    });

    test("needs the same name and type in the Domain Event", () => {
        const model = applyChanges(PLACED, [WISH, field("placed", "placed-wish", "wish", { type: "date" })]);
        expect(notReplayed(model)).toEqual([["order/aggregate", "wish"]]);
    });

    test("may be in any Domain Event of the Component, also in a private one, but not in that of another", () => {
        const baked: Change[] = [
            WISH,
            { op: "add_element", id: "change", kind: "command", label: "Change Wish" },
            { op: "add_element", id: "changed", kind: "domain_event", label: "Wish Changed" },
            field("changed", "changed-wish", "wish"),
        ];
        const at = (component: string): Change[] => [
            { op: "add_link", from: "change", to: component },
            { op: "add_link", from: component, to: "changed", command: "change" },
        ];
        const here: Change[] = [...baked, ...at("order"), { op: "set_private", id: "changed", private: true }];
        expect(notReplayed(applyChanges(PLACED, here))).toEqual([]);
        const sale: Change = { op: "add_element", id: "sale", kind: "component", label: "Sale" };
        expect(notReplayed(applyChanges(PLACED, [sale, ...baked, ...at("sale")]))).toEqual([
            ["order/aggregate", "wish"],
        ]);
    });

    test("inside an Entity, a Value Object or a group is checked too, and is a Gap of what has it", () => {
        const model = applyChanges(PLACED, [
            entity("line", "Order Line"),
            field("line", "line-pizza", "pizza"),
            field("line", "line-baked", "baked", { type: "yes_no" }),
            entity("address", "Address", "value_object"),
            field("address", "address-city", "city"),
            field("address", "address-floor", "floor"),
            holding("lines", "lines", "line", { list: true }),
            holding("to", "delivery address", "address"),
            field("order", "contact", "contact", { type: "group" }),
            field("order", "contact-name", "name", { parent: "contact" }),
            field("order", "contact-phone", "phone", { parent: "contact" }),
            // As a group of the same name, or beside everything else.
            field("placed", "placed-lines", "lines", { type: "group", list: true }),
            field("placed", "placed-pizza", "pizza", { parent: "placed-lines" }),
            field("placed", "placed-city", "city"),
            field("placed", "placed-contact", "contact", { type: "group" }),
            field("placed", "placed-name", "name", { parent: "placed-contact" }),
        ]);
        expect(notReplayed(model)).toEqual([
            ["line", "line-baked"],
            ["address", "address-floor"],
            ["order/aggregate", "contact-phone"],
        ]);
    });

    test("that holds something is one Gap while nothing inside it is in a Domain Event", () => {
        const model = applyChanges(PLACED, [
            entity("address", "Address", "value_object"),
            field("address", "address-city", "city"),
            field("address", "address-street", "street"),
            holding("to", "delivery address", "address"),
            holding("bill", "billing address", "address"),
            field("placed", "placed-to", "delivery address", { type: "ddd_element", holds: "address" }),
        ]);
        expect(notReplayed(model)).toEqual([["order/aggregate", "bill"]]);
    });

    test("isn't asked for while it, or a Domain Event, is a Gap itself", () => {
        const undecided = applyChanges(PLACED, [
            field("order", "note", "note", { type: null }),
            entity("line", "Line"),
        ]);
        expect(notReplayed(applyChanges(undecided, [holding("lines", "lines", "line")]))).toEqual([]);
        const undescribed = applyChanges(PLACED, [WISH, { op: "remove_field", id: "placed-quantity" }]);
        expect(notReplayed(undescribed)).toEqual([]);
        expect(gapsFor("no fields described", undescribed).map((g) => g.element)).toContain("placed");
        const empty: Change = { op: "set_carries_no_data", id: "placed", carriesNoData: true };
        expect(notReplayed(applyChanges(undescribed, [empty])).length).toBe(2);
    });

    test("that holds something isn't asked for while the field of that name in a Domain Event is undecided", () => {
        const undecided = (of: string, id: string, name: string, more: Partial<AddField> = {}) =>
            field(of, id, name, { type: null, ...more });
        const lines = applyChanges(PLACED, [
            entity("line", "Order Line"),
            field("line", "line-pizza", "pizza"),
            holding("lines", "lines", "line", { list: true }),
        ]);
        expect(notReplayed(lines)).toEqual([["order/aggregate", "lines"]]);
        for (const list of [true, false]) {
            const model = applyChanges(lines, [undecided("placed", "placed-lines", "lines", { list })]);
            expect(notReplayed(model)).toEqual([]);
            expect(gapsFor("type undecided", model).map((g) => g.field)).toEqual(["placed-lines"]);
        }
        const nested = applyChanges(PLACED, [
            field("order", "contact", "contact", { type: "group" }),
            field("order", "phones", "phones", { type: "group", parent: "contact" }),
            field("order", "mobile", "mobile", { parent: "phones" }),
            field("placed", "placed-contact", "contact", { type: "group" }),
            undecided("placed", "placed-phones", "phones", { parent: "placed-contact" }),
        ]);
        expect(notReplayed(nested)).toEqual([]);
    });

    test("is no Gap if it is the ID of the aggregate, also after the Component was renamed", () => {
        const byName = applyChanges(PLACED, [
            { op: "remove_field", id: "order-id" },
            field("order", "own-id", "order ID", { type: "id", identifies: "Order" }),
            field("order", "customer-id", "customer ID", { type: "id", identifies: "Customer" }),
        ]);
        const customer = [["order/aggregate", "customer-id"]];
        const rename = (label: string): Change => ({ op: "rename_element", id: "order", label });
        expect(notReplayed(byName)).toEqual(customer);
        const renamed = applyChanges(byName, [rename("Purchase")]);
        expect(notReplayed(renamed)).toEqual(customer);
        expect(notReplayed(applyChanges(renamed, [rename("Sale")]))).toEqual(customer);
        const moved = applyChanges(byName, [
            { op: "add_element", id: "sale", kind: "component", label: "Sale" },
            { op: "move_ddd_element", id: "order", belongsTo: "sale" },
        ]);
        expect(notReplayed(moved).map(([, id]) => id)).not.toContain("own-id");
        // While it is state-based, the ID is only known by its name.
        const stateBased = applyChanges(byName, [style("order", null)]);
        expect(applyChanges(stateBased, [rename("Purchase")]).ddd).toEqual(stateBased.ddd);
    });

    test("in the pizza example: only whether an Order Line is baked", () => {
        const models = pizzaRoom({
            menu: [style("k1", "event_sourced")],
            order: ["k1", "k2"].map((k) => style(k, "event_sourced")),
        });
        expect(notReplayed(resolvedIn(models, MENU))).toEqual([]);
        expect(notReplayed(resolvedIn(models, ORDER_MODEL))).toEqual([["order-line", "order-line-baked"]]);
        expect(withoutEvent(resolvedIn(models, ORDER_MODEL))).toEqual([]);
    });
});

describe("an implied field", () => {
    const BAKED = applyChanges(PLACED, [
        field("order", "baked", "baked", { type: "yes_no" }),
        { op: "add_element", id: "bake", kind: "command", label: "Bake Order" },
        { op: "add_element", id: "was-baked", kind: "domain_event", label: "Order Baked" },
        { op: "add_link", from: "bake", to: "order" },
        { op: "add_link", from: "order", to: "was-baked", command: "bake" },
        { op: "set_carries_no_data", id: "was-baked", carriesNoData: true },
    ]);
    const implied = (text: string, domainEvent = "was-baked", of = "baked"): Change => ({
        op: "set_implied_field",
        domainEvent,
        text,
        field: of,
    });
    const said = applyChanges(BAKED, [implied(" It becomes yes. ")]);

    test("closes the Gap, until it is taken back", () => {
        expect(notReplayed(BAKED)).toEqual([["order/aggregate", "baked"]]);
        expect(notReplayed(said)).toEqual([]);
        expect(said.ddd?.impliedFields).toEqual([
            { domainEvent: "was-baked", field: "baked", text: "It becomes yes." },
        ]);
        expect(applyChanges(said, [implied("")])).toEqual(BAKED);
    });

    test("is said anew in place of what was said before", () => {
        const again = applyChanges(said, [implied("It becomes yes at once.")]);
        expect(again.ddd?.impliedFields?.map((i) => i.text)).toEqual(["It becomes yes at once."]);
    });

    test("needs a sentence", () => {
        expect(refusal(BAKED, implied(" "))).toContain("the sentence is missing");
    });

    test("covers everything inside a field that holds something, or one field in there", () => {
        const lines = applyChanges(PLACED, [
            entity("line", "Order Line"),
            field("line", "line-pizza", "pizza"),
            field("line", "line-size", "size"),
            holding("lines", "lines", "line", { list: true }),
        ]);
        expect(notReplayed(applyChanges(lines, [implied("They start empty.", "placed", "lines")]))).toEqual([]);
        expect(notReplayed(applyChanges(lines, [implied("It is small.", "placed", "line-size")]))).toEqual([
            ["line", "line-pizza"],
        ]);
    });

    test("goes away with its Domain Event or its field", () => {
        for (const change of [
            { op: "remove_element", id: "was-baked" },
            { op: "remove_field", id: "baked" },
        ] as Change[]) {
            expect(applyChanges(said, [change]).ddd).not.toHaveProperty("impliedFields");
        }
    });

    test("stays without effect while its Domain Event comes from elsewhere, and counts again after that", () => {
        const implications = (model: Model, id = "order") => impliedFieldsOf(model, id).map((i) => i.text);
        expect(implications(said)).toEqual(["It becomes yes."]);

        const away = applyChanges(said, [{ op: "remove_link", from: "bake", to: "order" }]);
        expect(implications(away)).toEqual([]);
        expect(notReplayed(away)).toEqual([["order/aggregate", "baked"]]);
        const systemUnderDesign = away.elements.find((e) => e.systemUnderDesign)!.id;
        const back = applyChanges(away, [
            { op: "remove_link", from: "bake", to: systemUnderDesign },
            { op: "add_link", from: "bake", to: "order" },
        ]);
        expect(implications(back)).toEqual(["It becomes yes."]);
        expect(notReplayed(back)).toEqual([]);

        const withoutCommand = applyChanges(said, [{ op: "remove_element", id: "bake" }]);
        expect(implications(withoutCommand)).toEqual([]);
        expect(withoutCommand.ddd?.impliedFields).toEqual(said.ddd!.impliedFields!);
        expect(applyChanges(withoutCommand, [implied("")]).ddd).not.toHaveProperty("impliedFields");
    });

    test("stays when two Components become one in two Statements", () => {
        const moved = applyChanges(said, [
            { op: "add_element", id: "sale", kind: "component", label: "Sale" },
            { op: "move_ddd_element", id: "order", belongsTo: "sale" },
        ]);
        expect(impliedFieldsOf(moved, "sale")).toEqual([]);
        const merged = applyChanges(moved, [
            { op: "remove_element", id: "order" },
            { op: "add_link", from: "place", to: "sale" },
            { op: "add_link", from: "bake", to: "sale" },
        ]);
        expect(impliedFieldsOf(merged, "sale").map((i) => i.text)).toEqual(["It becomes yes."]);
        expect(notReplayed(merged)).toEqual([]);
    });

    test("is kept while the Component is state-based", () => {
        const back = applyChanges(applyChanges(said, [style("order", "state_based")]), [EVENT_SOURCED]);
        expect(notReplayed(back)).toEqual([]);
    });

    test("is only of a Domain Event and a field of the same Component, whichever is dictated first", () => {
        expect(refusal(BAKED, implied("Yes.", "bake"))).toContain("only a Domain Event");
        expect(refusal(BAKED, implied("Yes.", "was-baked", "nothing"))).toContain(
            'there is no field with ID "nothing"',
        );
        expect(refusal(BAKED, implied("Yes.", "was-baked", "placed-quantity"))).toContain("no field of the Aggregate");
        const loose = applyChanges(BAKED, [
            { op: "add_element", id: "sent", kind: "domain_event", label: "Order Sent" },
        ]);
        expect(refusal(loose, implied("Yes.", "sent"))).toContain("results from no Command");
        const linkedLater: Change[] = [
            implied("It becomes no.", "sent"),
            { op: "add_element", id: "send", kind: "command", label: "Send Order" },
            { op: "add_link", from: "send", to: "order" },
            { op: "add_link", from: "order", to: "sent", command: "send" },
        ];
        expect(() => applyChanges(loose, linkedLater)).not.toThrow();
    });

    test("stays when the aggregate moves together with its Commands", () => {
        const model = applyChanges(said, [
            { op: "add_element", id: "sale", kind: "component", label: "Sale" },
            { op: "move_ddd_element", id: "order", belongsTo: "sale" },
            { op: "remove_element", id: "order" },
            { op: "add_link", from: "place", to: "sale" },
            { op: "add_link", from: "bake", to: "sale" },
            { op: "add_link", from: "sale", to: "placed", command: "place" },
            { op: "add_link", from: "sale", to: "was-baked", command: "bake" },
        ]);
        expect(model.ddd?.impliedFields).toHaveLength(1);
        expect(notReplayed(model)).toEqual([]);
    });
});
