import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { gapsOf } from "./gaps";
import { generateInsidePuml } from "./inside";
import { insidesOf } from "./insides";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model } from "./model";
import { outlineOf } from "./outline";
import { MENU, ORDER, pizzaRoom, resolvedIn } from "./pizza-models";
import { resolveReferences } from "./references";
import SCHEMA from "./schemas/blueprint/5.json";
import { complete, emptyState, startProcessing, submit } from "./state";

const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });
const field = (of: string, name: string, more: Partial<Extract<Change, { op: "add_field" }>> = {}): Change => ({
    op: "add_field",
    id: `${of}-${name.replaceAll(" ", "-")}`,
    of,
    name,
    type: "text",
    ...more,
});
const id = (of: string, name: string, identifies: string, more = {}) =>
    field(of, name, { type: "id", identifies, ...more });
const amount = (of: string, name = "amount") => field(of, name, { type: "amount_of_money" });
const origin = (command: string, of: string, from: string | null, fromField?: string): Change => ({
    op: "set_field_origin",
    of: command,
    field: of,
    from,
    fromField,
});

/** What the Blueprint says about the operations of one Component. */
function operations(model: Model, component: string, number = 1) {
    const { components } = blueprintOf({ chosen: [{ number, boundedContext: DEFAULT_CONTEXT, model }], outside: [] })
        .models[0]!.ddd;
    const { application, domain } = components.find((c) => c.from === `m${number}/${component}`)!;
    return {
        ofService: application.applicationServices.flatMap((s) => s.operations) as object[] as Record<
            string,
            unknown
        >[],
        aggregate: domain.aggregate as { onlyOne?: true; operations: { name: string; inputs?: unknown }[] } | undefined,
    };
}
const ofService = (model: Model, component: string) => operations(model, component).ofService[0]!;
const unknownOrigins = (model: Model) =>
    gapsOf(model)
        .filter((g) => g.reason === "origin unknown")
        .map((g) => `${g.element} ${g.field}`);

// The expected values are written down from the prototype's second Blueprint, not from what the code gives.
describe("the pizza example, as in the prototype's second Blueprint", () => {
    const room = pizzaRoom();
    const menu = resolvedIn(room, MENU);
    const order = resolvedIn(room, ORDER);

    test("says what each operation creates, reads and returns", () => {
        const said = (model: Model, component: string, number: number) =>
            operations(model, component, number).ofService.map(({ name, onAggregate, reads, result, origins }) => ({
                name,
                onAggregate,
                reads,
                ...(result !== undefined && { result }),
                ...(origins !== undefined && { origins }),
            }));
        expect(said(menu, "k1", MENU)).toEqual([
            { name: "Put Pizza on Menu", onAggregate: "creates if missing", reads: [] },
        ]);
        expect(said(order, "k1", ORDER)).toEqual([
            { name: "Add Pizza to Shopping Cart", onAggregate: "creates if missing", reads: [] },
        ]);
        expect(said(order, "k2", ORDER)).toEqual([
            {
                name: "Place Order",
                onAggregate: "creates",
                reads: ["m7/r2"],
                result: { name: "order ID", type: "ID", identifies: "Order" },
            },
            { name: "Record Baked Pizza", onAggregate: "changes", reads: [] },
        ]);
    });

    test("says that there is only one Menu", () => {
        expect(operations(menu, "k1", MENU).aggregate!.onlyOne).toBe(true);
        expect(operations(order, "k1", ORDER).aggregate).not.toHaveProperty("onlyOne");
        expect(operations(order, "k2", ORDER).aggregate).not.toHaveProperty("onlyOne");
    });

    test("says where each input of the aggregates comes from", () => {
        const inputs = (model: Model, component: string, number: number) =>
            operations(model, component, number).aggregate!.operations.map((o) => [o.name, o.inputs]);
        expect(inputs(menu, "k1", MENU)).toEqual([
            [
                "Put Pizza on Menu",
                [
                    { field: "name", from: "m4/c1" },
                    { field: "price", from: "m4/c1" },
                    { field: "size", from: "m4/c1" },
                ],
            ],
        ]);
        expect(inputs(order, "k1", ORDER)).toEqual([
            [
                "Add Pizza to Shopping Cart",
                [
                    { field: "pizza ID", from: "m7/c1" },
                    { field: "quantity", from: "m7/c1" },
                    { field: "special wishes", from: "m7/c1" },
                ],
            ],
        ]);
        expect(inputs(order, "k2", ORDER)).toEqual([
            [
                "Place Order",
                [
                    { field: "lines", from: "m7/r2" },
                    { field: "delivery address", from: "m7/c2" },
                ],
            ],
            ["Record Baked Pizza", [{ field: "pizza ID", from: "m7/c4" }]],
        ]);
    });

    test("has the two Gaps of the prototype, and no origin is unknown", () => {
        expect(gapsOf(menu)).toEqual([]);
        expect(gapsOf(order)).toEqual([
            { element: "c1", field: "c1-special-wishes", reason: "type undecided" },
            { element: "k2/aggregate", rule: "has-a-line", reason: "rejection not named" },
        ]);
    });

    test("keeps to the schema", () => {
        const validate = new Ajv2020({ allowUnionTypes: true }).compile(SCHEMA);
        validate(
            blueprintOf({ chosen: [{ number: MENU, boundedContext: DEFAULT_CONTEXT, model: menu }], outside: [] }),
        );
        expect(validate.errors).toBeNull();
        validate(
            blueprintOf({ chosen: [{ number: ORDER, boundedContext: DEFAULT_CONTEXT, model: order }], outside: [] }),
        );
        expect(validate.errors).toBeNull();
    });

    test("has the Gap again when the source, its field or what was said about it is removed", () => {
        const without = (...changes: Change[]) => resolvedIn(pizzaRoom({ order: changes }), ORDER);
        const gap = ["c2/operation k2-lines"];
        for (const change of [
            { op: "remove_element", id: "r2" },
            { op: "remove_field", id: "r2-lines" },
            origin("c2", "k2-lines", null),
        ] satisfies Change[]) {
            const model = without(change);
            expect(unknownOrigins(model)).toEqual(gap);
            expect(model.ddd!.origins!.some((o) => o.of === "c2")).toBe(false);
            const { ofService, aggregate } = operations(model, "k2", ORDER);
            expect(ofService[0]!.reads).toEqual([]);
            expect(aggregate!.operations[0]!.inputs).toContainEqual({
                field: "lines",
                marks: [{ mark: "gap", reason: "origin unknown" }],
            });
        }
        // The Shopping Cart's ID was only there to find the Read Model. Now nobody knows what it is for.
        expect(
            operations(without({ op: "remove_element", id: "r2" }), "k2", ORDER).aggregate!.operations[0]!.inputs,
        ).toEqual([
            { field: "lines", marks: [{ mark: "gap", reason: "origin unknown" }] },
            { field: "shopping cart ID", from: "m7/c2" },
            { field: "delivery address", from: "m7/c2" },
        ]);
    });

    test("loses an origin when the Command no longer carries the field", () => {
        const model = resolvedIn(pizzaRoom({ order: [{ op: "remove_field", id: "c1-quantity" }] }), ORDER);
        expect(unknownOrigins(model)).toEqual(["c1/operation k1-line-items", "e1 e1-quantity"]);
    });

    test("takes data from a Read Model of another Model, until that is gone there", () => {
        const [menuModel] = room;
        const stored = pizzaRoom({
            order: [amount("k2", "price"), origin("c2", "k2-price", "r1", "price")],
        })[1]!;
        const model = resolveReferences(stored.model, [menuModel!, stored], ORDER);
        const placed = operations(model, "k2", ORDER);
        // Without the other Model in the Blueprint, the ID is that of the Element here.
        expect(placed.ofService[0]!.reads).toEqual(["m7/r1", "m7/r2"]);
        expect(placed.aggregate!.operations[0]!.inputs).toContainEqual({ field: "price", from: "m7/r1" });
        const changed = (change: Change) => {
            const other = {
                number: MENU,
                boundedContext: DEFAULT_CONTEXT,
                model: applyChanges(menuModel!.model, [change]),
            };
            return unknownOrigins(resolveReferences(stored.model, [other, stored], ORDER));
        };
        expect(changed({ op: "remove_field", id: "r1-pizzas-price" })).toEqual(["c2/operation k2-price"]);
        expect(changed({ op: "remove_element", id: "r1" })).toEqual(["c2/operation k2-price", "r2 r2-total"]);
        expect(changed({ op: "rename_element", id: "r1", label: "Card" })).toEqual([]);
        // A Statement meanwhile keeps the origin, because an Undo there may bring the field back.
        const without = {
            number: MENU,
            boundedContext: DEFAULT_CONTEXT,
            model: applyChanges(menuModel!.model, [{ op: "remove_field", id: "r1-pizzas-price" }]),
        };
        const later = applyChanges(stored.model, [{ op: "set_title", title: "Orders" }], {
            room: { number: ORDER, models: [without, stored] },
        });
        expect(later.ddd!.origins).toEqual(stored.model.ddd!.origins!);
    });
});

/** An Account that Withdraw Money changes, with the fields that a test adds. */
const account = (...changes: Change[]): Model =>
    applyChanges(emptyModel(), [
        { op: "add_element", id: "account", kind: "component", label: "Account" },
        { op: "add_element", id: "c", kind: "command", label: "Withdraw Money" },
        { op: "add_element", id: "e", kind: "domain_event", label: "Money Withdrawn" },
        link("c", "account"),
        link("account", "e", "c"),
        ...changes,
    ]);

describe("what an operation creates", () => {
    const creation = (...changes: Change[]) => {
        const { onAggregate, result } = ofService(account(...changes), "account") as Record<string, unknown>;
        return { onAggregate, result };
    };
    const newId = { name: "ID", type: "ID", identifies: "Account" };

    test("is unknown while the fields of the Command are", () => {
        expect(creation()).toEqual({ onAggregate: undefined, result: undefined });
        expect(ofService(account(), "account")).not.toHaveProperty("reads");
    });

    test("is a new aggregate without its ID, also if the Command carries no data or another ID", () => {
        const creates = { onAggregate: "creates", result: newId };
        expect(creation({ op: "set_carries_no_data", id: "c", carriesNoData: true })).toEqual(creates);
        expect(creation(id("c", "owner ID", "Owner"))).toEqual(creates);
        // It has the name of the aggregate, but refers to something else.
        const other: Change = { op: "add_element", id: "bank", kind: "component", label: "Bank" };
        expect(creation(other, id("c", "ID", "Account", { refersTo: "bank" }))).toEqual(creates);
    });

    test("is none with its ID, which its reference or its name tells", () => {
        const changes = { onAggregate: "changes", result: undefined };
        expect(creation(id("c", "ID", "account"))).toEqual(changes);
        expect(creation(id("c", "number", "Bank Account", { refersTo: "account" }))).toEqual(changes);
    });

    test("may be a new one if the ID is optional", () => {
        expect(creation(id("c", "ID", "Account", { optional: true }))).toEqual({
            onAggregate: "creates if missing",
            result: newId,
        });
    });

    test("is what Modelers say, until they take it back", () => {
        const say = (creation: Extract<Change, { op: "set_creation" }>["creation"]): Change => ({
            op: "set_creation",
            command: "c",
            creation,
        });
        expect(creation(amount("c"), say("changes")).onAggregate).toBe("changes");
        expect(creation(id("c", "ID", "Account"), say("creates")).onAggregate).toBe("creates");
        expect(creation(amount("c"), say("changes"), say(null)).onAggregate).toBe("creates");
    });

    test("is nothing in a Component that keeps no data", () => {
        const model = account(amount("c"), amount("e"), { op: "set_keeps_data", id: "account", keepsData: false });
        expect(ofService(model, "account")).toMatchObject({ reads: [] });
        expect(ofService(model, "account")).not.toHaveProperty("onAggregate");
        expect(unknownOrigins(model)).toEqual([]);
        expect(() => applyChanges(model, [{ op: "set_creation", command: "c", creation: "creates" }])).toThrow(
            "keeps no data",
        );
        expect(() => applyChanges(model, [{ op: "set_only_one", id: "account", onlyOne: true }])).toThrow("only one");
    });

    describe("with a Command that ends its aggregate", () => {
        const ends: Change = { op: "set_creation", command: "c", creation: "ends" };
        const ended = { onAggregate: "ends", result: undefined };

        test("creates nothing and returns no ID, whether the Command has the ID or not", () => {
            expect(creation(id("c", "ID", "Account"), ends)).toEqual(ended);
            expect(creation(id("c", "ID", "Account", { optional: true }), ends)).toEqual(ended);
            expect(creation(amount("c"), ends)).toEqual(ended);
            expect(creation(ends)).toEqual(ended);
        });

        test("lasts until a later Statement changes it or takes it back", () => {
            const model = account(id("c", "ID", "Account"), ends);
            const later = (creation: "creates_if_missing" | null) =>
                ofService(applyChanges(model, [{ op: "set_creation", command: "c", creation }]), "account");
            expect(later("creates_if_missing")).toMatchObject({ onAggregate: "creates if missing" });
            expect(later(null)).toMatchObject({ onAggregate: "changes" });
        });

        test("needs no origin for the fields of the aggregate", () => {
            const model = account(amount("c"), amount("account", "balance"));
            expect(unknownOrigins(model)).toEqual(["c/operation account-balance"]);
            expect(unknownOrigins(applyChanges(model, [ends]))).toEqual([]);
        });

        test("may end the only one there is", () => {
            const model = account(amount("c"), { op: "set_only_one", id: "account", onlyOne: true }, ends);
            expect(ofService(model, "account")).toMatchObject({ onAggregate: "ends" });
            expect(ofService(model, "account")).not.toHaveProperty("result");
            expect(operations(model, "account").aggregate!.onlyOne).toBe(true);
            expect(unknownOrigins(model)).toEqual([]);
        });

        describe("and moves", () => {
            const bank: Change = { op: "add_element", id: "bank", kind: "component", label: "Bank" };
            const leave: Change = { op: "remove_link", from: "c", to: "account" };
            const noLongerEnds = { kind: "noLongerEnds" as const, command: "Withdraw Money", aggregate: "Account" };
            const creations = (model: Model) => model.ddd?.creations ?? [];

            test("no longer ends anything in another Component, and the summary says so", () => {
                const { model, notes } = applyWithNotes(account(ends), [bank, leave, link("c", "bank")]);
                expect(creations(model)).toEqual([]);
                expect(notes).toContainEqual(noLongerEnds);
            });

            test("nor if it goes there in two Statements", () => {
                const left = applyWithNotes(account(ends), [leave]);
                expect(left.notes).toContainEqual(noLongerEnds);
                const later = applyWithNotes(left.model, [
                    bank,
                    { op: "remove_link", from: "c", to: left.model.elements.find((e) => e.id === "c")!.handledBy! },
                    link("c", "bank"),
                ]);
                expect(creations(later.model)).toEqual([]);
                expect(later.notes).not.toContainEqual(noLongerEnds);
            });

            test("nor if its Component is removed", () => {
                const { model, notes } = applyWithNotes(account(ends), [{ op: "remove_element", id: "account" }]);
                expect(creations(model)).toEqual([]);
                expect(notes).toContainEqual(noLongerEnds);
            });

            test("ends the other aggregate if the Statement says so", () => {
                const { model, notes } = applyWithNotes(account(ends), [bank, leave, link("c", "bank"), ends]);
                expect(creations(model)).toEqual([{ command: "c", creation: "ends" }]);
                expect(notes).not.toContainEqual(noLongerEnds);
            });

            test("still ends its aggregate if it is back in its Component at the end", () => {
                const stays = applyWithNotes(account(ends), [leave, link("c", "account")]);
                expect(creations(stays.model)).toEqual([{ command: "c", creation: "ends" }]);
                expect(stays.notes).toEqual([]);
            });

            test("keeps every other Creation", () => {
                const model = account({ op: "set_creation", command: "c", creation: "changes" });
                const moved = applyWithNotes(model, [bank, leave, link("c", "bank")]);
                expect(creations(moved.model)).toEqual([{ command: "c", creation: "changes" }]);
            });
        });

        test("is refused in a Component that keeps no data", () => {
            const model = account({ op: "set_keeps_data", id: "account", keepsData: false });
            expect(() => applyChanges(model, [ends])).toThrow("keeps no data");
        });

        test("says so inside the Component, and shows no new aggregate", () => {
            const model = account(id("c", "ID", "Account"), ends);
            const puml = generateInsidePuml(model, model.elements[0]!, []);
            expect(puml).toContain("  <color:#777777>ends Account</color>");
            expect(puml).not.toContain("creates Account");
            expect(puml).not.toContain("returns");
        });

        test("keeps to the schema of the Blueprint", () => {
            const validate = new Ajv2020({ allowUnionTypes: true }).compile(SCHEMA);
            const model = account(id("c", "ID", "Account"), ends);
            validate(blueprintOf({ chosen: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model }], outside: [] }));
            expect(validate.errors).toBeNull();
        });

        test("is never read out of a step", () => {
            const step: Change = { op: "add_step", id: "s", of: "c", text: "Remove the account from the repository." };
            expect(creation(id("c", "ID", "Account"), step).onAggregate).toBe("changes");
        });
    });

    test("is said in the summary once an operation creates something new each time", () => {
        const notes = (model: Model, ...changes: Change[]) => applyWithNotes(model, changes).notes;
        const note = { kind: "createsEachTime" as const, command: "Withdraw Money", aggregate: "Account" };
        expect(notes(account(), amount("c"))).toEqual([note]);
        expect(notes(account(amount("c")), field("c", "reason"))).toEqual([]);
        expect(notes(account(), amount("c"), id("c", "ID", "Account"))).toEqual([]);
        expect(notes(account(), amount("c"), { op: "set_only_one", id: "account", onlyOne: true })).toEqual([]);
        expect(notes(account(id("c", "ID", "Account")), { op: "remove_field", id: "c-ID" })).toEqual([]);
        expect(notes(account(id("c", "ID", "Account"), amount("c")), { op: "remove_field", id: "c-ID" })).toEqual([
            note,
        ]);
    });

    test("goes with the Command, and away with it or when another System handles it", () => {
        const model = account(
            { op: "set_creation", command: "c", creation: "changes" },
            { op: "add_element", id: "savings", kind: "component", label: "Savings" },
            { op: "add_element", id: "post", kind: "system", label: "Post" },
        );
        const move = (to: string): Change[] => [{ op: "remove_link", from: "c", to: "account" }, link("c", to)];
        expect(applyChanges(model, move("savings")).ddd).toEqual(model.ddd);
        expect(applyChanges(model, move("post")).ddd).toBeUndefined();
        expect(applyChanges(model, [{ op: "remove_element", id: "c" }]).ddd).toBeUndefined();
    });
});

describe("where a field comes from", () => {
    const ID = id("c", "account ID", "Account");

    test("is unknown for a Domain Event's field without one of the same name and type in the Command or aggregate", () => {
        const model = account(
            ID,
            amount("c"),
            amount("account", "balance"),
            amount("e"),
            amount("e", "balance"),
            field("e", "reason"),
            id("e", "account ID", "Account"),
        );
        expect(unknownOrigins(model)).toEqual(["e e-reason"]);
        const event = blueprintOf({ chosen: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model }], outside: [] })
            .models[0]!.eventStorming.domainEvents[0]!;
        expect(event.fields![2]).toEqual({
            name: "reason",
            type: "text",
            marks: [{ mark: "gap", reason: "origin unknown" }],
        });
        // The name alone isn't enough.
        expect(unknownOrigins(account(ID, field("c", "amount"), amount("e")))).toEqual(["e e-amount"]);
        expect(unknownOrigins(account(ID, field("c", "tags", { list: true }), field("e", "tags")))).toEqual([
            "e e-tags",
        ]);
    });

    test("isn't asked while the Command or the field itself is undecided", () => {
        expect(unknownOrigins(account(amount("e")))).toEqual([]);
        expect(unknownOrigins(account(ID, field("e", "extras", { type: null })))).toEqual([]);
    });

    test("is asked only for Domain Events that a Component produces", () => {
        const model = account(
            ID,
            { op: "add_element", id: "post", kind: "system", label: "Post" },
            { op: "add_element", id: "send", kind: "command", label: "Send Letter" },
            { op: "add_element", id: "sent", kind: "domain_event", label: "Letter Sent" },
            { op: "add_element", id: "month", kind: "domain_event", label: "End of Month Reached" },
            link("post", "sent", "send"),
            field("send", "text"),
            field("sent", "receipt"),
            field("month", "month"),
        );
        expect(unknownOrigins(model)).toEqual([]);
    });

    test("isn't guessed when a Command uses two aggregates of the same kind", () => {
        const two = [id("c", "from account ID", "Account"), id("c", "to account ID", "Account"), amount("c")];
        const model = account(
            ...two,
            amount("account", "balance"),
            id("e", "account ID", "Account"),
            id("e", "to account ID", "Account"),
            amount("e"),
            amount("e", "balance"),
        );
        // The names decide it for "to account ID" and "amount", but not whose ID or balance the others are.
        expect(unknownOrigins(model)).toEqual(["e e-account-ID", "e e-balance"]);
        const { ofService: services, aggregate } = operations(model, "account");
        expect(services[0]!.onAggregate).toBe("changes");
        // Nobody knows which of them finds the aggregate that is called, so it gets both.
        expect(aggregate!.operations[0]!.inputs).toEqual([
            { field: "from account ID", from: "m1/c" },
            { field: "to account ID", from: "m1/c" },
            { field: "amount", from: "m1/c" },
        ]);
        const said = applyChanges(model, [origin("c", "e-account-ID", "c", "from account ID")]);
        expect(unknownOrigins(said)).toEqual(["e e-balance"]);
        expect(ofService(said, "account").origins).toEqual([
            { field: "account ID", of: "m1/e", from: "m1/c", fromField: "from account ID" },
        ]);
        // A list of IDs means several aggregates too.
        const list = account(id("c", "account IDs", "Account", { list: true }), id("e", "account ID", "Account"));
        expect(unknownOrigins(list)).toEqual(["e e-account-ID"]);
    });

    test("is the application for the ID of a new Entity, but not when an input has another one", () => {
        const entity: Change[] = [
            { op: "add_ddd_element", id: "card", kind: "entity", name: "Card", belongsTo: "account" },
            ID,
            id("e", "card ID", "Card"),
        ];
        expect(unknownOrigins(account(...entity))).toEqual([]);
        expect(unknownOrigins(account(...entity, id("c", "old card ID", "Card")))).toEqual(["e e-card-ID"]);
    });

    test("is asked for each required field of a new aggregate, and only then", () => {
        const fields = [
            id("account", "account ID", "Account"),
            amount("account", "balance"),
            field("account", "note", { optional: true }),
        ];
        expect(unknownOrigins(account(...fields, field("c", "owner")))).toEqual(["c/operation account-balance"]);
        expect(unknownOrigins(account(...fields, amount("c", "balance")))).toEqual([]);
        expect(unknownOrigins(account(...fields, ID))).toEqual([]);
    });

    test("can be the aggregate itself, which works the value out", () => {
        const model = account(
            field("c", "owner"),
            amount("account", "balance"),
            amount("e", "fee"),
            origin("c", "account-balance", "account"),
            origin("c", "e-fee", "account"),
        );
        expect(unknownOrigins(model)).toEqual([]);
        expect(ofService(model, "account").origins).toEqual([
            { field: "balance", of: "m1/account/aggregate", from: "m1/account/aggregate" },
            { field: "fee", of: "m1/e", from: "m1/account/aggregate" },
        ]);
    });

    test("is the operation itself in a Component that keeps no data, which has no aggregate", () => {
        const none: Change = { op: "set_keeps_data", id: "account", keepsData: false };
        const said = origin("c", "e-fee", "account");
        const fee = account(field("c", "amount"), amount("e", "fee"));
        for (const changes of [
            [none, said],
            [said, none],
        ]) {
            const model = changes.reduce((m, change) => applyChanges(m, [change]), fee);
            expect(unknownOrigins(model)).toEqual([]);
            const operation = ofService(model, "account");
            expect(operation["origins"]).toEqual([{ field: "fee", of: "m1/e", from: operation["id"] }]);
        }
    });

    test("stands at the Application Service when the Command uses dictated operations", () => {
        const model = account(
            { op: "add_element", id: "rates", kind: "read_model", label: "Rates" },
            amount("rates", "start"),
            field("c", "owner"),
            amount("account", "balance"),
            amount("account", "limit"),
            { op: "add_operation", id: "open", of: "account", name: "Open", commands: ["c"] },
            origin("c", "account-balance", "rates", "start"),
        );
        expect(ofService(model, "account")).toMatchObject({
            reads: ["m1/rates"],
            origins: [
                { field: "balance", of: "m1/account/aggregate", from: "m1/rates", fromField: "start" },
                {
                    field: "limit",
                    of: "m1/account/aggregate",
                    marks: [{ mark: "gap", reason: "origin unknown" }],
                },
            ],
        });
        const validate = new Ajv2020({ allowUnionTypes: true }).compile(SCHEMA);
        validate(blueprintOf({ chosen: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model }], outside: [] }));
        expect(validate.errors).toBeNull();
    });

    test("is refused, in words that help, where it can't be", () => {
        const model = account(
            ID,
            amount("e", "fee"),
            field("e", "address", { type: "group" }),
            field("e", "street", { parent: "e-address" }),
            { op: "add_element", id: "bank", kind: "component", label: "Bank" },
            { op: "add_element", id: "rates", kind: "read_model", label: "Rates" },
            amount("rates"),
        );
        const refused = (...changes: Change[]) => expect(() => applyChanges(model, changes));
        refused(origin("c", "e-fee", "bank")).toThrow("What another Component knows comes from a Read Model");
        refused(origin("c", "e-fee", "rates", "fee")).toThrow('it has "amount"');
        refused(origin("c", "e-street", "rates")).toThrow("the outermost one");
        refused(origin("c", "c-account-ID", "rates")).toThrow("only a field of the Aggregate");
        refused(origin("c", "nothing", "rates")).toThrow('no field with ID "nothing"');
        refused({ op: "set_creation", command: "e", creation: "creates" }).toThrow("no Command");
        // The Read Model as a whole is an origin too.
        expect(unknownOrigins(applyChanges(model, [origin("c", "e-fee", "rates")]))).toEqual([
            "e e-address",
            "rates rates-amount",
        ]);
    });

    test("stays when the source is renamed, and moves with the aggregate", () => {
        const model = account(
            ID,
            amount("account", "balance"),
            amount("e", "rest"),
            origin("c", "e-rest", "account", "balance"),
        );
        const renamed = applyChanges(model, [
            { op: "change_field", id: "account-balance", name: "saldo", type: "amount_of_money" },
        ]);
        expect(ofService(renamed, "account").origins).toEqual([
            { field: "rest", of: "m1/e", from: "m1/account/aggregate", fromField: "saldo" },
        ]);
        const moved = applyChanges(model, [
            { op: "add_element", id: "savings", kind: "component", label: "Savings" },
            { op: "move_ddd_element", id: "account", belongsTo: "savings" },
            { op: "remove_link", from: "c", to: "account" },
            link("c", "savings"),
        ]);
        expect(moved.ddd!.origins).toEqual([
            { of: "c", field: "e-rest", from: "savings", fromField: "account-balance" },
        ]);
        expect(unknownOrigins(moved)).not.toContain("e e-rest");
    });
});

describe("an origin in a Read Model that is given a reference, or whose reference ends", () => {
    const MENU_CARE = applyChanges(emptyModel(), [
        { op: "set_title", title: "Menu Care" },
        { op: "add_element", id: "r", kind: "read_model", label: "Menu" },
        field("r", "pizzas", { type: "group", list: true }),
        amount("r", "price"),
    ]);
    const room = (menu: Model) => ({
        room: { number: 2, models: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: menu }] },
    });
    const refer: Change = { op: "set_reference", id: "menu", model: 1, original: "r" };
    const own = account(
        field("c", "note"),
        amount("account", "cost"),
        { op: "add_element", id: "menu", kind: "read_model", label: "Menu" },
        amount("menu", "price"),
        amount("menu", "tax"),
        { op: "set_only_one", id: "menu", onlyOne: true },
        origin("c", "account-cost", "menu", "price"),
    );
    const notesOf = (notes: { kind: string }[]) => notes.filter((n) => n.kind === "originLost");

    test("leads to the original's field of the same name, and back to the copy", () => {
        const given = applyWithNotes(own, [refer], room(MENU_CARE));
        expect(given.model.ddd!.origins).toEqual([
            { of: "c", field: "account-cost", from: "menu", fromField: "r-price" },
        ]);
        const shown = (model: Model) =>
            resolveReferences(model, [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: MENU_CARE }], 2);
        expect(unknownOrigins(shown(given.model))).toEqual([]);
        const ended = applyWithNotes(given.model, [{ op: "end_reference", id: "menu" }], room(MENU_CARE));
        expect(ended.model.ddd!.origins).toEqual([
            { of: "c", field: "account-cost", from: "menu", fromField: "menu.r-price" },
        ]);
        expect(unknownOrigins(ended.model)).not.toContain("c/operation account-cost");
        expect(notesOf([...given.notes, ...ended.notes])).toEqual([]);
    });

    test("is lost with a note if there is no such field", () => {
        const lost = [{ kind: "originLost", fields: [{ name: "cost", of: "Account" }] }];
        const other = applyChanges(MENU_CARE, [{ op: "remove_field", id: "r-price" }]);
        const given = applyWithNotes(own, [refer], room(other));
        expect(given.model.ddd!.origins).toBeUndefined();
        expect(notesOf(given.notes)).toEqual(lost);
        const { model } = applyWithNotes(own, [refer], room(MENU_CARE));
        const ended = applyWithNotes(model, [{ op: "end_reference", id: "menu" }], room(emptyModel()));
        expect(notesOf(ended.notes)).toEqual(lost);
        // Said anew in the same Statement, it isn't lost.
        const said = applyWithNotes(own, [refer, origin("c", "account-cost", "account")], room(other));
        expect(notesOf(said.notes)).toEqual([]);
    });

    test("goes without a complaint if the same Statement also takes its Command away", () => {
        const moved = applyChanges(own, [refer, { op: "remove_link", from: "c", to: "account" }], room(MENU_CARE));
        expect(moved.ddd?.origins).toBeUndefined();
    });
});

describe("the inside of a Component", () => {
    test("shows what is created, what is dictated about origins, and which are unknown", () => {
        const order = resolvedIn(pizzaRoom({ order: [amount("k2", "discount")] }), ORDER);
        const puml = generateInsidePuml(order, order.elements.find((e) => e.id === "k2")!, []);
        expect(puml).toContain(
            [
                "  <b>Place Order</b>",
                "  <color:#777777>creates Order, returns order ID</color>",
                "  <color:#777777>takes lines from Shopping Cart</color>",
                "  <color:#B00020>discount: origin unknown</color>",
            ].join("\n"),
        );
        const menu = resolvedIn(pizzaRoom(), MENU);
        const inside = generateInsidePuml(menu, menu.elements.find((e) => e.id === "k1")!, []);
        expect(inside).toContain("creates Menu if missing");
        expect(inside).toContain("there is only one");
        const event = account(id("c", "ID", "Account"), amount("e"));
        expect(generateInsidePuml(event, event.elements[0]!, [])).toContain(
            "amount: <color:#B00020>amount of money, origin unknown</color>",
        );
    });

    test("outlines the box that a dictated creation, origin or only one changes", () => {
        const start = account(amount("c"), amount("e", "fee"));
        const outlined = (change: Change) => {
            const submitted = submit({ ...emptyState(), model: start }, { id: "s1", text: "x", modeler: "Ann" });
            const done = complete(startProcessing(submitted, "s1"), "s1", applyChanges(start, [change]), "x");
            return outlineOf(done, "inside/account").aliases;
        };
        expect(outlined({ op: "set_creation", command: "c", creation: "changes" })).toEqual(["service"]);
        expect(outlined(origin("c", "e-fee", "account"))).toEqual(["service"]);
        expect(outlined({ op: "set_only_one", id: "account", onlyOne: true })).toEqual(["aggregate"]);
    });
});

test("a Model without anything about origins is stored as before", () => {
    expect(account(amount("c"))).not.toHaveProperty("ddd");
    expect(insidesOf(account(amount("c")))[0]!.application.services[0]!.operations[0]!.origins!.dictated).toEqual([]);
});
