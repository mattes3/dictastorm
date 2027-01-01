import { describe, expect, test } from "bun:test";
import { suppliedByActors } from "./actors";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { type RoomModel, resolveReferences } from "./references";
import { changedElements, type State } from "./state";

const element = (kind: Extract<Change, { op: "add_element" }>["kind"], id: string, label: string): Change => ({
    op: "add_element",
    id,
    kind,
    label,
});
const link = (from: string, to: string): Change => ({ op: "add_link", from, to });
const id = (id: string, of: string, name: string, identifies = "Customer"): Change => ({
    op: "add_field",
    id,
    of,
    name,
    type: "id",
    identifies,
});
type Said = Extract<Change, { op: "set_actor_origin" }>;
const said = (actor: string, of: string, field: string, origin: Said["origin"], fromField?: string): Change => ({
    op: "set_actor_origin",
    actor,
    of,
    field,
    origin,
    fromField,
});

/** Place Order, which three Actors issue, and Transfer Points. Only the Customer is known by anything. */
const SHOP: Change[] = [
    element("actor", "customer", "Customer"),
    element("actor", "agent", "Support Agent"),
    element("actor", "visitor", "Visitor"),
    element("command", "place", "Place Order"),
    element("command", "transfer", "Transfer Points"),
    element("component", "order", "Order"),
    link("place", "order"),
    link("transfer", "order"),
    link("customer", "place"),
    link("agent", "place"),
    link("visitor", "place"),
    link("customer", "transfer"),
    id("known", "customer", "customer ID"),
    id("place-customer", "place", "Customer ID"),
    { op: "add_field", id: "place-lines", of: "place", name: "lines", type: "text", list: true },
    id("sender", "transfer", "sender ID"),
    id("recipient", "transfer", "recipient ID"),
];
const build = (...changes: Change[]): Model => applyChanges(emptyModel(), changes);
const shop = (...changes: Change[]): Model => applyChanges(build(...SHOP), changes);

/** For each Actor of the Command, where its fields come from, in words. */
const supplied = (model: Model, command = "place") =>
    Object.fromEntries(
        suppliedByActors(model, model.elements.find((e) => e.id === command)!).map(({ actor, fields }) => [
            actor.label,
            fields.map((f) => `${f.field.name}: ${f.origin}${f.fromField ? ` ${f.fromField.name}` : ""}`),
        ]),
    );

const COMPUTED = {
    Customer: ["Customer ID: from_actor customer ID", "lines: entered"],
    "Support Agent": ["Customer ID: unknown", "lines: entered"],
    Visitor: ["Customer ID: unknown", "lines: entered"],
};

describe("a field of a Command that an Actor issues", () => {
    test("comes from the Actor if they have one with the same name and type, for each Actor on their own", () => {
        expect(supplied(shop())).toEqual(COMPUTED);
    });

    test("is entered if only the name or only the type is the same", () => {
        const other = shop(
            { op: "change_field", id: "known", name: "customer ID", type: "text" },
            id("number", "customer", "account ID", "Account"),
        );
        expect(supplied(other).Customer).toEqual(["Customer ID: entered", "lines: entered"]);
    });

    test("says nothing while no Actor of the Command has fields and nothing is dictated", () => {
        const unknown = shop({ op: "remove_field", id: "known" });
        expect(supplied(unknown)).toEqual({});
        const dictated = applyChanges(unknown, [said("visitor", "place", "place-customer", "left_out")]);
        expect(supplied(dictated).Visitor).toEqual(["Customer ID: left_out", "lines: entered"]);
    });
});

describe("what a Modeler dictates about a field of a Command and an Actor", () => {
    test("wins over what is computed, for this Actor only", () => {
        const model = shop(
            said("customer", "place", "place-customer", "entered"),
            said("visitor", "place", "place-customer", "left_out"),
        );
        expect(supplied(model)).toEqual({
            Customer: ["Customer ID: entered", "lines: entered"],
            "Support Agent": ["Customer ID: entered", "lines: entered"],
            Visitor: ["Customer ID: left_out", "lines: entered"],
        });
    });

    test("can name a field of the Actor with another name, by its ID or its name", () => {
        const expected = { Customer: ["sender ID: from_actor customer ID", "recipient ID: entered"] };
        for (const fromField of ["known", "Customer ID"]) {
            const model = shop(said("customer", "transfer", "sender", "from_actor", fromField));
            expect(supplied(model, "transfer")).toEqual(expected);
            expect(model.ddd?.actorOrigins).toEqual([
                { actor: "customer", of: "transfer", field: "sender", origin: "from_actor", fromField: "known" },
            ]);
        }
    });

    test("can be replaced, and taken back", () => {
        const entered = shop(said("customer", "place", "place-customer", "entered"));
        const leftOut = applyChanges(entered, [said("customer", "place", "place-customer", "left_out")]);
        expect(leftOut.ddd?.actorOrigins).toHaveLength(1);
        expect(supplied(leftOut).Customer).toEqual(["Customer ID: left_out", "lines: entered"]);
        const back = applyChanges(leftOut, [said("customer", "place", "place-customer", null)]);
        expect(supplied(back)).toEqual(COMPUTED);
        expect(back.ddd).not.toHaveProperty("actorOrigins");
    });

    test("may stand before the Link and the field of the Actor in the same Statement", () => {
        const model = applyChanges(build(...SHOP.filter((c) => !(c.op === "add_link" && c.from === "customer"))), [
            said("customer", "place", "place-customer", "from_actor", "account ID"),
            id("account", "customer", "account ID"),
            link("customer", "place"),
        ]);
        expect(supplied(model).Customer).toEqual(["Customer ID: from_actor account ID", "lines: entered"]);
    });

    test.each<[string, Change]>([
        ["the Actor", { op: "remove_element", id: "customer" }],
        ["the Command", { op: "remove_element", id: "transfer" }],
        ["the field", { op: "remove_field", id: "sender" }],
        ["the field of the Actor", { op: "remove_field", id: "known" }],
        ["the Link", { op: "remove_link", from: "customer", to: "transfer" }],
    ])("goes away with %s", (_, change) => {
        const model = shop(said("customer", "transfer", "sender", "from_actor", "known"));
        expect(applyChanges(model, [change]).ddd ?? {}).not.toHaveProperty("actorOrigins");
    });

    test("doesn't come back with a new Link in the same Statement", () => {
        const model = shop(said("customer", "transfer", "sender", "from_actor", "known"));
        const again = applyChanges(model, [
            { op: "remove_link", from: "customer", to: "transfer" },
            link("customer", "transfer"),
        ]);
        expect(again.ddd ?? {}).not.toHaveProperty("actorOrigins");
    });

    test.each<[string, Change, RegExp]>([
        ["no Actor", said("place", "place", "place-customer", "entered"), /"place" is no Actor/],
        ["no Command", said("customer", "order", "place-customer", "entered"), /"order" is no Command/],
        ["a field of another Command", said("customer", "place", "sender", "entered"), /no field "sender"/],
        ["a Command of others", said("visitor", "transfer", "sender", "entered"), /doesn't issue.*add the Link/],
        ["an unknown origin", said("visitor", "place", "place-customer", "guessed" as "entered"), /unknown origin/],
        [
            "a field that the Actor doesn't have",
            said("customer", "transfer", "sender", "from_actor"),
            /has no field "sender ID".*"customer ID"/,
        ],
        [
            "a field of the Actor that isn't used",
            said("customer", "place", "place-customer", "entered", "known"),
            /only with origin "from_actor"/,
        ],
    ])("is refused for %s", (_, change, message) => {
        expect(() => shop(change)).toThrow(message);
    });

    test("may be about a field in a group", () => {
        const group: Change[] = [
            { op: "add_field", id: "buyer", of: "place", name: "buyer", type: "group" },
            { ...(id("inner", "place", "buyer ID") as Extract<Change, { op: "add_field" }>), parent: "buyer" },
        ];
        for (const named of ["inner", "buyer > inner", "buyer > buyer ID"]) {
            expect(shop(...group, said("customer", "place", named, "entered")).ddd?.actorOrigins).toEqual([
                { actor: "customer", of: "place", field: "inner", inside: ["buyer"], origin: "entered" },
            ]);
        }
        expect(() => shop(...group, said("customer", "place", "seller > inner", "entered"))).toThrow(/has no field/);
    });

    test("shows the Command as changed", () => {
        const before = shop();
        const changed = (model: Model) =>
            changedElements({ model, statements: [{ status: "done", modelBefore: before }] } as unknown as State);
        expect(changed(before)).toEqual([]);
        expect(changed(applyChanges(before, [said("visitor", "place", "place-customer", "left_out")]))).toEqual([
            "place",
        ]);
    });
});

describe("a Command whose original is in another Model", () => {
    const original = (...more: Change[]) => shop(...more);
    const room = (own: Model, there = original()): RoomModel[] => [
        { number: 1, boundedContext: DEFAULT_CONTEXT, model: there },
        { number: 2, boundedContext: DEFAULT_CONTEXT, model: own },
    ];
    const change = (own: Model, changes: Change[], there = original()) =>
        applyChanges(own, changes, { room: { number: 2, models: room(own, there) } });
    const shown = (own: Model, there = original()) => resolveReferences(own, room(own, there), 2);
    const REFERRING = change(emptyModel(), [
        element("actor", "a", "Customer"),
        element("command", "c", "Transfer Points"),
        link("a", "c"),
        id("cid", "a", "sender ID"),
        { op: "set_reference", id: "c", model: 1, original: "transfer" },
    ]);

    test("is matched by the fields of the original", () => {
        expect(supplied(shown(REFERRING), "c")).toEqual({
            Customer: ["sender ID: from_actor sender ID", "recipient ID: entered"],
        });
    });

    test("can have a decision, with the name of the field, which outlives an Undo in the other Model", () => {
        const own = change(REFERRING, [said("a", "c", "recipient ID", "from_actor", "cid")]);
        const expected = ["sender ID: from_actor sender ID", "recipient ID: from_actor sender ID"];
        expect(supplied(shown(own), "c").Customer).toEqual(expected);
        const without = original({ op: "remove_field", id: "recipient" });
        expect(supplied(shown(own, without), "c").Customer).toEqual([expected[0]!]);
        const later = change(own, [{ op: "set_title", title: "Points" }], without);
        expect(supplied(shown(later), "c").Customer).toEqual(expected);
    });

    test("keeps the decision by name when the reference is given or ended", () => {
        const own = change(emptyModel(), [
            element("actor", "a", "Customer"),
            element("command", "c", "Transfer Points"),
            link("a", "c"),
            id("mine", "c", "Sender ID"),
            id("gone", "c", "witness ID"),
            said("a", "c", "mine", "left_out"),
            said("a", "c", "gone", "left_out"),
        ]);
        const given = change(own, [{ op: "set_reference", id: "c", model: 1, original: "transfer" }]);
        expect(supplied(shown(given), "c").Customer).toEqual(["sender ID: left_out", "recipient ID: unknown"]);
        expect(given.ddd?.actorOrigins).toHaveLength(1);
        const ended = change(given, [{ op: "end_reference", id: "c" }]);
        expect(supplied(ended, "c").Customer).toEqual(["sender ID: left_out", "recipient ID: entered"]);
    });

    test("says nothing once the original is gone", () => {
        expect(supplied(shown(REFERRING, original({ op: "remove_element", id: "transfer" })), "c")).toEqual({});
    });
});
