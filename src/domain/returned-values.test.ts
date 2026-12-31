import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { gapsOf, isOfEventStorming } from "./gaps";
import { generateInsidePuml } from "./inside";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model } from "./model";
import { outlineOf } from "./outline";
import { type RoomModel, resolveReferences } from "./references";
import SCHEMA from "./schemas/blueprint/5.json";
import { explainGap, sentenceText } from "./sentences";
import { complete, emptyState, startProcessing, submit } from "./state";
import { placeOfGap } from "./undecided";
import { insideDiagram } from "./views";

const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });
const field = (of: string, name: string, more: Partial<Extract<Change, { op: "add_field" }>> = {}): Change => ({
    op: "add_field",
    id: `${of}-${name}`,
    of,
    name,
    type: "text",
    ...more,
});
const origin = (of: string, name: string, from: string | null, fromField?: string): Change => ({
    op: "set_field_origin",
    of,
    field: name,
    from,
    fromField,
});
const returns = (command: string, name: string, isReturned = true): Change => ({
    op: "set_returns",
    command,
    field: name,
    returns: isReturned,
});

/** Register Agent creates an Agent, and Renew Agent Key changes one. */
const AGENT: Change[] = [
    { op: "add_element", id: "agent", kind: "component", label: "Agent" },
    { op: "add_element", id: "register", kind: "command", label: "Register Agent" },
    { op: "add_element", id: "renew", kind: "command", label: "Renew Agent Key" },
    { op: "add_element", id: "directory", kind: "read_model", label: "Directory" },
    link("register", "agent"),
    link("renew", "agent"),
    field("register", "name"),
    field("renew", "agent ID", { type: "id", identifies: "Agent" }),
    field("directory", "team"),
    field("agent", "name"),
    field("agent", "key"),
];
const agent = (...changes: Change[]): Model => applyChanges(emptyModel(), [...AGENT, ...changes]);
const worksOutKey = (command: string) => origin(command, "agent-key", "agent");

const operation = (model: Model, command: string) => {
    const [its] = blueprintOf({ chosen: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model }], outside: [] }).models;
    const operations = its!.ddd.components.flatMap((c) =>
        c.application.applicationServices.flatMap((s) => s.operations),
    );
    return operations.find((o) => "from" in o && o.from === `m1/${command}`) as unknown as Record<string, unknown>;
};
const inside = (model: Model) => generateInsidePuml(model, model.elements.find((e) => e.id === "agent")!, []);
/** The fields of the operations of Commands whose origin is unknown. */
const unknown = (model: Model) =>
    gapsOf(model).flatMap((g) =>
        g.reason === "origin unknown" && g.element.endsWith("/operation") ? [`${g.element} ${g.field}`] : [],
    );

describe("what a Command returns besides the ID", () => {
    const KEY = { name: "key", type: "text" };

    test("is a field that its operation has just worked out, when it creates an aggregate", () => {
        const model = agent(worksOutKey("register"), returns("register", "agent-key"));
        expect(operation(model, "register")).toMatchObject({
            result: { name: "ID", type: "ID", identifies: "Agent" },
            alsoReturns: [KEY],
        });
        expect(operation(model, "renew")).not.toHaveProperty("alsoReturns");
        expect(inside(model)).toContain("creates Agent, returns ID and key<");
        expect(unknown(model)).toEqual([]);
    });

    test("is there too when it changes an aggregate, which returns no ID", () => {
        const model = agent(worksOutKey("register"), worksOutKey("renew"), returns("renew", "agent-key"));
        expect(operation(model, "renew")).toMatchObject({ onAggregate: "changes", alsoReturns: [KEY] });
        expect(operation(model, "renew")).not.toHaveProperty("result");
        expect(inside(model)).toContain(">returns key<");
    });

    test("can be several values, in the order of the aggregate, and each only once", () => {
        const model = agent(
            field("agent", "secret"),
            worksOutKey("register"),
            origin("register", "agent-secret", "agent"),
            returns("register", "agent-secret"),
            returns("register", "agent-key"),
            returns("register", "agent-key"),
        );
        expect(operation(model, "register").alsoReturns).toEqual([KEY, { name: "secret", type: "text" }]);
        expect(inside(model)).toContain("returns ID, key and secret");
    });

    test("can be taken away again", () => {
        const model = agent(worksOutKey("register"), returns("register", "agent-key"));
        const back = applyChanges(model, [returns("register", "agent-key", false)]);
        expect(back).toEqual(agent(worksOutKey("register")));
        expect(() => applyChanges(back, [returns("register", "agent-key", false)])).toThrow("doesn't return");
    });

    test("is never inferred, and returning nothing else is no Gap", () => {
        const model = agent(worksOutKey("register"));
        expect(operation(model, "register")).not.toHaveProperty("alsoReturns");
        expect(gapsOf(model)).toEqual(gapsOf(agent(worksOutKey("register"), returns("register", "agent-key"))));
    });

    test("has the Gap “origin unknown” while nobody has said where it comes from", () => {
        expect(unknown(agent(returns("register", "agent-key")))).toEqual(["register/operation agent-key"]);
        // Without the return, neither an optional field nor a Command that changes the aggregate needs an origin.
        const optional = [field("agent", "hint", { optional: true }), worksOutKey("register")];
        expect(unknown(agent(...optional))).toEqual([]);
        expect(unknown(agent(...optional, returns("register", "agent-hint")))).toEqual([
            "register/operation agent-hint",
        ]);
        expect(unknown(agent(...optional, returns("renew", "agent-key")))).toEqual(["renew/operation agent-key"]);
    });

    test.each<[string, Change[], string]>([
        ["the Command has it", [returns("register", "agent-name")], "comes from the Command"],
        [
            "the Command has it under another name",
            [origin("register", "agent-key", "register", "name"), returns("register", "agent-key")],
            "comes from the Command",
        ],
        [
            "a Read Model has it",
            [origin("register", "agent-key", "directory", "team"), returns("register", "agent-key")],
            'comes from the Read Model "Directory"',
        ],
    ])("is refused if it was there already: %s", (_, changes, why) => {
        expect(() => agent(...changes)).toThrow(why);
        expect(() => agent(...changes)).toThrow("returns: false");
    });

    test("stays refused when a later Statement says that it was there already", () => {
        const model = agent(worksOutKey("register"), returns("register", "agent-key"));
        const later = [field("register", "key"), origin("register", "agent-key", "register")];
        expect(() => applyChanges(model, later)).toThrow("comes from the Command");
        const both = applyChanges(model, [...later, returns("register", "agent-key", false)]);
        expect(both.ddd).not.toHaveProperty("returns");
    });

    test("is refused for the ID, which is returned by itself or known already", () => {
        const id = field("agent", "agent ID", { type: "id", identifies: "Agent" });
        for (const command of ["register", "renew"]) {
            expect(() => agent(id, returns(command, "agent-agent ID"))).toThrow("the ID of the aggregate");
        }
    });

    test("is refused if it is no outermost field of the Command's own aggregate", () => {
        const other: Change[] = [
            { op: "add_element", id: "team", kind: "component", label: "Team" },
            field("team", "motto"),
        ];
        expect(() => agent(...other, returns("register", "team-motto"))).toThrow("no outermost field");
        expect(() => agent(returns("register", "directory-team"))).toThrow("no outermost field");
        expect(() =>
            agent(
                field("agent", "access", { type: "group" }),
                field("agent", "token", { parent: "agent-access" }),
                returns("register", "agent-token"),
            ),
        ).toThrow("no outermost field");
        expect(() => agent(returns("directory", "agent-key"))).toThrow("is no Command");
    });

    test("is refused at once if there is no such field or Command yet, whatever the Statement adds after it", () => {
        const secret = field("agent", "secret");
        expect(() => agent(returns("register", "nope"), secret)).toThrow('no field with ID "nope"');
        expect(() => agent(returns("register", "agent-secret"), field("agent", "hint"), secret)).toThrow(
            'no field with ID "agent-secret"',
        );
        expect(() => agent(returns("nope", "agent-key"), secret)).toThrow('"nope" is no Command');
    });

    test("is refused if it holds an Entity, which never leaves its Component, but not for a Value Object", () => {
        const holding = (kind: "entity" | "value_object"): Change[] => [
            { op: "add_ddd_element", id: "badge", kind, name: "Badge", belongsTo: "agent" },
            field("badge", "text"),
            field("agent", "badge", { type: "ddd_element", holds: "badge" }),
            worksOutKey("register"),
            origin("register", "agent-badge", "agent"),
            returns("register", "agent-badge"),
        ];
        expect(() => agent(...holding("entity"))).toThrow("holds an Entity");
        expect(operation(agent(...holding("value_object")), "register").alsoReturns).toEqual([
            { name: "badge", holds: "m1/badge" },
        ]);
    });

    test("goes with its field, its Command, or the Command's move to another Component", () => {
        const model = agent(worksOutKey("register"), returns("register", "agent-key"));
        for (const changes of [
            [{ op: "remove_field", id: "agent-key" }],
            [{ op: "remove_element", id: "register" }],
            [
                { op: "add_element", id: "team", kind: "component", label: "Team" },
                { op: "remove_link", from: "register", to: "agent" },
                link("register", "team"),
            ],
        ] as Change[][]) {
            expect(applyChanges(model, changes).ddd).not.toHaveProperty("returns");
        }
    });

    test("is in the Blueprint of each archetype, as the schema describes it", () => {
        const model = agent(worksOutKey("register"), returns("register", "agent-key"));
        const validate = new Ajv2020({ allowUnionTypes: true }).compile(SCHEMA);
        for (const archetype of ["web application", "CLI"] as const) {
            const blueprint = blueprintOf(
                { chosen: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model }], outside: [] },
                [archetype],
            );
            validate(blueprint);
            expect(validate.errors).toBeNull();
            expect(JSON.stringify(blueprint.models)).toContain('"alsoReturns":[{"name":"key","type":"text"}]');
            expect(blueprint.about).toContain("'alsoReturns' lists what the operation returns besides");
            expect(blueprint.about).toContain("A Command never returns data that was there already.");
        }
    });

    test("is marked in the Blueprint while its type is undecided", () => {
        const model = agent({ op: "change_field", id: "agent-key", name: "key" }, returns("register", "agent-key"));
        expect(operation(model, "register").alsoReturns).toEqual([
            { name: "key", marks: [{ mark: "gap", reason: "type undecided" }] },
        ]);
    });

    test("is outlined at the Application Service after the Statement that said it", () => {
        const model = agent(worksOutKey("register"));
        const started = startProcessing(
            submit({ ...emptyState(), model }, { id: "s1", text: "x", modeler: "Ann" }),
            "s1",
        );
        const state = complete(started, "s1", applyChanges(model, [returns("register", "agent-key")]), "Returned key");
        expect(outlineOf(state, insideDiagram("agent")).aliases).toEqual(["service"]);
    });

    test("doesn't touch the result of a dictated operation of the aggregate", () => {
        const model = agent(
            worksOutKey("register"),
            { op: "add_operation", id: "make-key", of: "agent", name: "Make Key", commands: ["register"] },
            field("make-key", "length", { part: "result", type: "whole_number" }),
        );
        expect(operation(model, "register")).not.toHaveProperty("alsoReturns");
        expect(operation(applyChanges(model, [returns("register", "agent-key")]), "register").alsoReturns).toEqual([
            KEY,
        ]);
    });

    test("is the same when a Policy issues the Command", () => {
        const model = agent(
            { op: "add_element", id: "hired", kind: "domain_event", label: "Agent Hired" },
            { op: "add_element", id: "policy", kind: "policy", label: "Register Every Agent" },
            link("hired", "policy"),
            link("policy", "register"),
            worksOutKey("register"),
            returns("register", "agent-key"),
        );
        expect(operation(model, "register").alsoReturns).toEqual([KEY]);
    });
});

describe("a Returned Value that is not stored", () => {
    const TOKEN = { name: "token", type: "text" };
    const unstored = (command: string, name = "token", more: Partial<Extract<Change, { op: "add_field" }>> = {}) =>
        field(command, name, { id: `${command}-returned-${name}`, part: "result", ...more });
    const place = "register/operation";
    const COLLIDING = "without storing it";

    test("belongs to the Command, and is no field of the Aggregate", () => {
        const model = agent(worksOutKey("register"), unstored("register"));
        expect(model.ddd?.aggregates).toEqual(agent().ddd?.aggregates);
        expect(operation(model, "register")).toMatchObject({
            result: { name: "ID", type: "ID", identifies: "Agent" },
            alsoReturns: [TOKEN],
        });
        expect(operation(model, "renew")).not.toHaveProperty("alsoReturns");
    });

    test("needs no origin, also when the Command changes the Aggregate", () => {
        const before = agent(worksOutKey("register"));
        const model = applyChanges(before, [unstored("register"), unstored("renew")]);
        expect(gapsOf(model)).toEqual(gapsOf(before));
        expect(operation(model, "renew")).toMatchObject({ onAggregate: "changes", alsoReturns: [TOKEN] });
        expect(operation(model, "renew")).not.toHaveProperty("result");
        expect(() => applyChanges(model, [origin("register", "register-returned-token", "agent")])).toThrow(
            "is not stored needs no origin",
        );
    });

    test("comes after the values that are stored", () => {
        const model = agent(worksOutKey("register"), unstored("register"), returns("register", "agent-key"));
        expect(operation(model, "register").alsoReturns).toEqual([{ name: "key", type: "text" }, TOKEN]);
    });

    test("can be changed, and taken away again", () => {
        const model = agent(unstored("register"));
        const changed = applyChanges(model, [
            { op: "change_field", id: "register-returned-token", name: "code", type: "whole_number" },
        ]);
        expect(operation(changed, "register").alsoReturns).toEqual([{ name: "code", type: "whole number" }]);
        expect(applyChanges(model, [{ op: "remove_field", id: "register-returned-token" }])).toEqual(agent());
        expect(() => applyChanges(model, [returns("register", "register-returned-token", false)])).toThrow(
            "remove_field",
        );
    });

    test("can be several, a list, a group or a Value Object, but never an Entity", () => {
        const badge = (kind: "entity" | "value_object"): Change[] => [
            { op: "add_ddd_element", id: "badge", kind, name: "Badge", belongsTo: "agent" },
            field("badge", "text"),
            unstored("register", "codes", { list: true }),
            unstored("register", "access", { type: "group" }),
            unstored("register", "secret", { parent: "register-returned-access" }),
            unstored("register", "badge", { type: "ddd_element", holds: "badge" }),
        ];
        expect(operation(agent(...badge("value_object")), "register").alsoReturns).toEqual([
            { name: "codes", type: "text", list: true },
            { name: "access", fields: [{ name: "secret", type: "text" }] },
            { name: "badge", holds: "m1/badge" },
        ]);
        expect(() => agent(...badge("entity"))).toThrow("never leaves its aggregate");
    });

    test("is a Gap of the operation while its type is undecided", () => {
        const model = agent({ op: "add_field", id: "t", of: "register", part: "result", name: "token" });
        const gap = { element: place, field: "t", reason: "type undecided" as const };
        expect(gapsOf(model)).toContainEqual(gap);
        expect(operation(model, "register").alsoReturns).toEqual([
            { name: "token", marks: [{ mark: "gap", reason: "type undecided" }] },
        ]);
        expect(placeOfGap(model, gap)).toBe("Operation of Command “Register Agent”, field “token”");
        expect(sentenceText(explainGap(model, gap).sentences[0]!)).toBe(
            "The returned value “token” of the command Register Agent is a text.",
        );
        expect(inside(model)).toContain("token: <color:#B00020>undecided");
        expect(isOfEventStorming(gap)).toBe(false);
    });

    test("gives nothing to a Domain Event or a Read Model", () => {
        const registered: Change[] = [
            { op: "add_element", id: "registered", kind: "domain_event", label: "Agent Registered" },
            link("agent", "registered", "register"),
            link("registered", "directory"),
            field("registered", "token"),
            field("directory", "token"),
            unstored("register"),
        ];
        const reasons = gapsOf(agent(...registered)).filter((g) => g.reason === "origin unknown");
        expect(reasons).toContainEqual({ element: "registered", field: "registered-token", reason: "origin unknown" });
        for (const from of ["register", "agent"]) {
            expect(() =>
                agent(...registered, origin("register", "registered-token", from, "register-returned-token")),
            ).toThrow('has no field "register-returned-token"');
        }
    });

    test("is in no Domain Event of an event-sourced Component, and that is no Gap", () => {
        const sourced: Change[] = [
            { op: "set_storage_style", id: "agent", storageStyle: "event_sourced" },
            { op: "add_element", id: "registered", kind: "domain_event", label: "Agent Registered" },
            link("agent", "registered", "register"),
            field("registered", "name"),
        ];
        const lost = (model: Model) => gapsOf(model).filter((g) => g.reason === "in no Domain Event");
        expect(lost(agent(...sourced, unstored("register"))).map((g) => g.field)).toEqual(["agent-key"]);
    });

    test.each<[string, Change[]]>([
        ["the field of the Aggregate", [unstored("register", "Key", { type: "whole_number" })]],
        ["the value", [{ op: "remove_field", id: "agent-key" }, unstored("register", "Key"), field("agent", "key")]],
        ["the field of the Command", [unstored("register", "Name", { type: "date" })]],
        ["the value, before the Command carried it", [unstored("register"), field("register", "token")]],
    ])("can't have the name of a field there, and first came %s", (_, changes) => {
        expect(() => agent(...changes)).toThrow(COLLIDING);
        const [last, ...others] = changes.toReversed();
        expect(() => applyChanges(agent(...others.toReversed()), [last!])).toThrow("Hot Spot");
    });

    test("takes the place of a field that is no longer stored, in one Statement", () => {
        const model = agent(worksOutKey("register"), returns("register", "agent-key"));
        const after = applyChanges(model, [unstored("register", "key"), { op: "remove_field", id: "agent-key" }]);
        expect(operation(after, "register").alsoReturns).toEqual([{ name: "key", type: "text" }]);
        expect(after.ddd).not.toHaveProperty("returns");
        expect(after.ddd?.aggregates?.[0]?.fields?.map((f) => f.name)).toEqual(["name"]);
    });

    test("can't be the ID of the Aggregate, but another ID", () => {
        const id = (identifies: string) => unstored("register", "some ID", { type: "id", identifies });
        expect(() => agent(id("Agent"))).toThrow("the ID of the aggregate");
        expect(operation(agent(id("Session")), "register").alsoReturns).toHaveLength(1);
    });

    describe("of a Component that keeps no data", () => {
        const CALCULATOR: Change[] = [
            { op: "add_element", id: "agent", kind: "component", label: "Price Calculator" },
            { op: "set_keeps_data", id: "agent", keepsData: false },
            { op: "add_element", id: "calculate", kind: "command", label: "Calculate Price" },
            link("calculate", "agent"),
            field("calculate", "size"),
        ];
        const price = unstored("calculate", "price", { type: "amount_of_money" });
        const calculator = (...changes: Change[]) => applyChanges(emptyModel(), [...CALCULATOR, ...changes]);

        test("is returned and shown there too", () => {
            const model = calculator(price);
            expect(operation(model, "calculate").alsoReturns).toEqual([{ name: "price", type: "amount of money" }]);
            expect(inside(model)).toContain("price: amount of money");
            expect(gapsOf(model)).toEqual(gapsOf(calculator()));
        });

        test("can't be what the Command carries", () => {
            expect(() => calculator(unstored("calculate", "size"))).toThrow(COLLIDING);
        });
    });

    test("needs a Component that handles the Command", () => {
        const pay: Change[] = [{ op: "add_element", id: "pay", kind: "command", label: "Pay" }, unstored("pay")];
        expect(() => agent(...pay)).toThrow("is no Command that a Component of this Model handles");
        expect(() => agent(field("directory", "token", { part: "result" }))).toThrow('has no part "result"');
    });

    test("goes with its Command, and stays when that moves to another Component", () => {
        const model = agent(unstored("register"));
        const removed = applyChanges(model, [{ op: "remove_element", id: "register" }]);
        expect(removed.ddd).not.toHaveProperty("returnsUnstored");
        const moved = applyChanges(model, [
            { op: "add_element", id: "team", kind: "component", label: "Team" },
            { op: "remove_link", from: "register", to: "agent" },
            link("register", "team"),
        ]);
        expect(operation(moved, "register").alsoReturns).toEqual([TOKEN]);
        const elsewhere = applyChanges(model, [
            { op: "add_element", id: "bank", kind: "system", label: "Bank" },
            { op: "remove_link", from: "register", to: "agent" },
            link("register", "bank"),
        ]);
        expect(elsewhere.ddd).not.toHaveProperty("returnsUnstored");
    });

    test("is shown inside the Component with its type, and that it is not stored", () => {
        const puml = inside(agent(worksOutKey("register"), unstored("register")));
        expect(puml).toContain("creates Agent, returns ID<");
        expect(puml).toMatch(/returns, not stored<.*\n.*token: text/);
    });

    test("is outlined at the Application Service after the Statement that said it", () => {
        const model = agent();
        const started = startProcessing(
            submit({ ...emptyState(), model }, { id: "s1", text: "x", modeler: "Ann" }),
            "s1",
        );
        const state = complete(started, "s1", applyChanges(model, [unstored("register")]), "Returned token");
        expect(outlineOf(state, insideDiagram("agent")).aliases).toEqual(["service"]);
    });

    test("is in the Blueprint of each archetype, and `about` says not to store it", () => {
        const model = agent(unstored("register"));
        const validate = new Ajv2020({ allowUnionTypes: true }).compile(SCHEMA);
        for (const archetype of ["web application", "CLI"] as const) {
            const blueprint = blueprintOf(
                { chosen: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model }], outside: [] },
                [archetype],
            );
            validate(blueprint);
            expect(validate.errors).toBeNull();
            expect(JSON.stringify(blueprint.models)).toContain('"alsoReturns":[{"name":"token","type":"text"}]');
            expect(blueprint.about).toContain("exists only in this answer: never store or log it");
        }
    });

    describe("in a Room where another Model has the Component", () => {
        const room = (own: Model, other: Model): RoomModel[] => [
            { number: 1, boundedContext: DEFAULT_CONTEXT, model: own },
            { number: 2, boundedContext: DEFAULT_CONTEXT, model: other },
        ];
        const REVIEW: Change[] = [
            { op: "add_element", id: "agent-here", kind: "component", label: "Agent" },
            { op: "set_reference", id: "agent-here", model: 1, original: "agent" },
            { op: "add_element", id: "review", kind: "command", label: "Review Agent" },
            link("review", "agent-here"),
        ];
        const review = (...changes: Change[]) =>
            applyChanges(emptyModel(), [...REVIEW, ...changes], {
                room: { number: 2, models: room(agent(), emptyModel()) },
            });

        test("is shown inside the whole Component", () => {
            const models = room(agent(), review(unstored("review")));
            const own = resolveReferences(models[0]!.model, models, 1);
            expect(inside(own)).toContain("token: text");
        });

        test("can't have the name of a field at the original, in either order", () => {
            expect(() => review(unstored("review", "key"))).toThrow(COLLIDING);
            const models = room(agent(), review(unstored("review")));
            const options = { room: { number: 1, models } };
            expect(() => applyChanges(models[0]!.model, [field("agent", "token")], options)).toThrow("in Model 2");
            expect(() => applyChanges(models[0]!.model, [field("agent", "hint")], options)).not.toThrow();
        });

        test("says only what can be done in the open Model about a clash with the other one", () => {
            const refusal = (step: () => unknown): string => {
                try {
                    step();
                } catch (e) {
                    return (e as Error).message;
                }
                return "";
            };
            const models = room(agent(), review(unstored("review")));
            const atOriginal = refusal(() =>
                applyChanges(models[0]!.model, [field("agent", "token")], { room: { number: 1, models } }),
            );
            expect(atOriginal).toContain('Hot Spot attached to "agent"');
            const atCommand = refusal(() => review(unstored("review", "key")));
            expect(atCommand).toContain("only in Model 1");
            for (const message of [atOriginal, atCommand]) expect(message).not.toContain("remove_field");
        });

        test("doesn't refuse a later Statement for a clash that is there already", () => {
            const models = room(agent(field("agent", "token")), review(unstored("review")));
            const rename: Change = { op: "rename_element", id: "review", label: "Check Agent" };
            expect(() => applyChanges(models[1]!.model, [rename], { room: { number: 2, models } })).not.toThrow();
            const hint = field("agent", "hint");
            expect(() => applyChanges(models[0]!.model, [hint], { room: { number: 1, models } })).not.toThrow();
        });

        test("goes when its Command gets a reference, and the summary can say so", () => {
            const { model, notes } = applyWithNotes(
                agent(unstored("register")),
                [{ op: "set_reference", id: "register", model: 2, original: "review" }],
                { room: { number: 1, models: room(agent(unstored("register")), review()) } },
            );
            expect(model.ddd).not.toHaveProperty("returnsUnstored");
            expect(notes).toContainEqual(
                expect.objectContaining({ kind: "droppedForReference", fields: ["name", "token"] }),
            );
        });
    });
});
