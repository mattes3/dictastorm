import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { gapsOf } from "./gaps";
import { generateInsidePuml } from "./inside";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { outlineOf } from "./outline";
import SCHEMA from "./schemas/blueprint/4.json";
import { complete, emptyState, startProcessing, submit } from "./state";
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
