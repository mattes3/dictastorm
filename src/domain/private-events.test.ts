import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { choose } from "./chosen-models";
import { gapsOf } from "./gaps";
import { generatePuml, generateResponsibilityPuml } from "./generator";
import { generateInsidePuml } from "./inside";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model } from "./model";
import { offeredInDiagram, offeredInPanel } from "./offered-sentences";
import { crossingsOf } from "./platform";
import { modelsReferringTo, otherModels, type RoomModel, resolveReferences } from "./references";
import SCHEMA from "./schemas/blueprint/5.json";
import { changedElements, complete, emptyState, startProcessing, submit } from "./state";
import { undecidedIn } from "./undecided";

const add = (kind: Extract<Change, { op: "add_element" }>["kind"], id: string, label: string, more = {}): Change => ({
    op: "add_element",
    id,
    kind,
    label,
    ...more,
});
const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });
const unlink = (from: string, to: string): Change => ({ op: "remove_link", from, to });
const setPrivate = (id: string, isPrivate = true): Change => ({ op: "set_private", id, private: isPrivate });
const outcome = (id: string): Change => ({ op: "set_role", id, role: "outcome" });

/** Generate Agent Key results in Agent Key Generated. Nobody has said yet which Component handles it. */
const UNHANDLED: Change[] = [
    add("command", "generate", "Generate Agent Key"),
    add("system", "app", "Agent Desk", { systemUnderDesign: true }),
    add("domain_event", "generated", "Agent Key Generated"),
    link("app", "generated", "generate"),
];
/** The same, with the Component "Agent". The Component "Audit" produces a Domain Event of its own. */
const HANDLED: Change[] = [
    add("command", "generate", "Generate Agent Key"),
    add("component", "agent", "Agent"),
    add("domain_event", "generated", "Agent Key Generated"),
    link("agent", "generated", "generate"),
    add("command", "check", "Check Agents"),
    add("component", "audit", "Audit"),
    add("domain_event", "checked", "Agents Checked"),
    link("audit", "checked", "check"),
    add("read_model", "keys", "Agent Keys"),
];
const model = (...changes: Change[]): Model => applyChanges(emptyModel(), changes);
const isPrivate = (m: Model, id = "generated") => m.elements.find((e) => e.id === id)!.private;
const roleOf = (m: Model, id = "generated") => m.elements.find((e) => e.id === id)!.role;

/** The Model "Agents", and the Model "Audit Log" that refers to its Agent Key Generated. */
const agents = model({ op: "set_title", title: "Agents" }, ...HANDLED, {
    op: "add_field",
    id: "hash",
    of: "generated",
    name: "key hash",
    type: "text",
});
const START: Change[] = [
    { op: "set_title", title: "Audit Log" },
    add("domain_event", "start", "Agent Key Generated"),
    { op: "set_reference", id: "start", model: 1, original: "generated" },
];
const roomOf = (first: Model, second: Model): RoomModel[] => [
    { number: 1, boundedContext: DEFAULT_CONTEXT, model: first },
    { number: 2, boundedContext: DEFAULT_CONTEXT, model: second },
];
const inSecond = (first: Model, second: Model, changes: Change[]) =>
    applyWithNotes(second, changes, { room: { number: 2, models: roomOf(first, second) } });
const log = inSecond(agents, emptyModel(), START).model;
const inside = (m: Model, id: string) => generateInsidePuml(m, m.elements.find((e) => e.id === id)!, []);

describe("a private Domain Event", () => {
    test("is marked by dictation, and the mark can be taken back", () => {
        for (const base of [UNHANDLED, HANDLED]) {
            const before = model(...base);
            expect(isPrivate(before)).toBeUndefined();
            const marked = applyChanges(before, [setPrivate("generated")]);
            expect(isPrivate(marked)).toBe(true);
            expect(applyChanges(marked, [setPrivate("generated", false)])).toEqual(before);
        }
    });

    test("stays private when its Component is removed and another one handles its Command", () => {
        const removed = applyChanges(model(...HANDLED, setPrivate("generated")), [
            { op: "remove_element", id: "agent" },
        ]);
        expect(isPrivate(removed)).toBe(true);
        const sud = removed.elements.find((e) => e.systemUnderDesign)!.id;
        const moved = applyChanges(removed, [unlink("generate", sud), link("generate", "audit")]);
        expect(isPrivate(moved)).toBe(true);
    });

    test("is a Domain Event", () => {
        expect(() => model(...HANDLED, setPrivate("keys"))).toThrow('only a Domain Event can be private, and "keys"');
    });

    test("is one that the application produces, and stays one", () => {
        const kitchen = [
            add("system", "bank", "Bank"),
            link("generate", "bank"),
            link("bank", "generated", "generate"),
        ];
        const cases: [Change[], string][] = [
            [[add("domain_event", "generated", "Key Lost")], "no Command"],
            [
                [
                    add("domain_event", "generated", "Month Ended"),
                    { op: "set_event_origin", domainEvent: "generated", origin: "point_in_time" },
                ],
                "no Command",
            ],
            [
                [add("command", "generate", "Generate"), add("domain_event", "generated", "Generated"), ...kitchen],
                '"bank"',
            ],
        ];
        for (const [changes, why] of cases) {
            expect(() => applyChanges(model(...changes), [setPrivate("generated")])).toThrow(why);
        }
        const marked = model(...HANDLED, setPrivate("generated"));
        const turns: [Change[], string][] = [
            [[{ op: "remove_element", id: "generate" }], "no Command"],
            [[unlink("agent", "generated")], "no Command"],
            [[unlink("generate", "agent"), add("system", "bank", "Bank"), link("generate", "bank")], '"bank"'],
        ];
        for (const [changes, why] of turns) expect(() => applyChanges(marked, changes)).toThrow(why);
        // The Statement itself may decide.
        for (const [changes] of turns) applyChanges(marked, [...changes, setPrivate("generated", false)]);
    });

    test("has its original in this Model", () => {
        const other = model({ op: "set_title", title: "Other" }, add("domain_event", "there", "Key Made"));
        const room = { number: 1, models: [{ number: 2, boundedContext: DEFAULT_CONTEXT, model: other }] };
        const refer: Change = { op: "set_reference", id: "generated", model: 2, original: "there" };
        const marked = model(...HANDLED, setPrivate("generated"));
        expect(() => applyChanges(marked, [refer], { room })).toThrow("original in Model 2");
        const referring = applyChanges(model(...HANDLED), [refer], { room });
        expect(() => applyChanges(referring, [setPrivate("generated")], { room })).toThrow("original in Model 2");
    });

    test("triggers no Policy, in whichever order it is dictated", () => {
        const policy = [add("policy", "tell", "Tell the Admin"), link("generated", "tell")];
        for (const base of [UNHANDLED, HANDLED]) {
            const marked = model(...base, setPrivate("generated"));
            expect(() => applyChanges(marked, policy)).toThrow('the Policy "tell"');
            expect(() => applyChanges(model(...base, ...policy), [setPrivate("generated")])).toThrow('Policy "tell"');
        }
        const said = () => applyChanges(model(...HANDLED, setPrivate("generated")), policy);
        expect(said).toThrow(/remove .*Link.*private: false.*Hot Spot/s);
    });

    test("updates no Read Model of another Component, in whichever order it is dictated", () => {
        const base = model(...HANDLED, link("checked", "keys"));
        const update = link("generated", "keys");
        for (const [first, second] of [
            [setPrivate("generated"), update],
            [update, setPrivate("generated")],
        ] as const) {
            expect(() => applyChanges(applyChanges(base, [first]), [second])).toThrow(
                /"generated".*Read Model "keys".*"audit"/s,
            );
        }
    });

    test("may update Read Models of its own Component, or nothing", () => {
        const own = [link("generated", "keys"), setPrivate("generated")];
        expect(isPrivate(model(...HANDLED, ...own))).toBe(true);
        expect(isPrivate(model(...HANDLED, ...own.toReversed()))).toBe(true);
    });

    test("is checked against its Read Models as soon as a Component handles its Command", () => {
        const waiting = model(
            ...UNHANDLED,
            ...HANDLED.filter((c) => !JSON.stringify(c).includes("generate")),
            link("checked", "keys"),
            link("generated", "keys"),
            setPrivate("generated"),
        );
        const handledBy = (id: string) => [unlink("generate", "app"), link("generate", id)];
        expect(() => applyChanges(waiting, handledBy("agent"))).toThrow('Read Model "keys"');
        expect(isPrivate(applyChanges(waiting, handledBy("audit")))).toBe(true);
    });

    test("keeps its Read Model in the Component when another change would move it out", () => {
        // Nobody has said yet which Component produces Agents Checked, which was linked to the Read Model first.
        const waiting = model(
            ...HANDLED,
            { op: "remove_element", id: "audit" },
            link("checked", "keys"),
            link("generated", "keys"),
            setPrivate("generated"),
        );
        const sud = waiting.elements.find((e) => e.systemUnderDesign)!.id;
        const move = [add("component", "audit", "Audit"), unlink("check", sud), link("check", "audit")];
        expect(() => applyChanges(waiting, move)).toThrow(/"generated".*"keys".*remove.*Link.*private: false/s);
        applyChanges(waiting, [...move, unlink("generated", "keys")]);
        applyChanges(waiting, [...move, setPrivate("generated", false)]);
    });

    test("is no Outcome: it loses that role, and the summary says so", () => {
        const { model: marked, notes } = applyWithNotes(model(...HANDLED, outcome("generated")), [
            setPrivate("generated"),
        ]);
        expect(roleOf(marked)).toBeNull();
        expect(notes).toEqual([{ kind: "noLongerOutcome", element: "Agent Key Generated" }]);
        expect(() => applyChanges(marked, [outcome("generated")])).toThrow("can't be an Outcome");
    });

    test("may lead only to Outcome Read Models of its own Component", () => {
        const base = model(...HANDLED, link("generated", "keys"), setPrivate("generated"));
        const ended = applyChanges(base, [outcome("keys")]);
        expect(roleOf(ended)).toBeNull();
        expect(() => applyChanges(ended, [setPrivate("generated", false)])).toThrow("ends the process");
        applyChanges(ended, [setPrivate("generated", false), outcome("generated")]);
    });

    describe("to which other Models refer", () => {
        test("refuses a new reference", () => {
            const marked = applyChanges(agents, [setPrivate("generated")]);
            expect(() => inSecond(marked, emptyModel(), START)).toThrow(/"generated" in Model 1 is private.*Hot Spot/s);
        });

        test("may become private, and the summary names those Models", () => {
            const room = { number: 1, models: roomOf(agents, log) };
            const { model: marked, notes } = applyWithNotes(agents, [setPrivate("generated")], { room });
            expect(isPrivate(marked)).toBe(true);
            expect(notes).toEqual([
                { kind: "privateButReferredTo", element: "Agent Key Generated", models: ["Audit Log"] },
            ]);
            const again = applyWithNotes(marked, [setPrivate("generated")], {
                room: { number: 1, models: roomOf(marked, log) },
            });
            expect(again.notes).toEqual([]);
        });

        test("gives none of its fields away when the reference ends or its fields are copied", () => {
            const marked = applyChanges(agents, [setPrivate("generated")]);
            const ended = inSecond(marked, log, [{ op: "end_reference", id: "start" }]).model;
            expect(ended.elements[0]).toEqual({
                id: "start",
                kind: "domain_event",
                label: "Agent Key Generated",
                role: null,
                resultsFrom: null,
            });
            const copy = [
                add("read_model", "all", "All Keys"),
                { op: "copy_fields", from: "start", to: "all" } as const,
            ];
            expect(() => inSecond(marked, log, copy)).toThrow("no fields to copy");
        });
    });
});

describe("the diagrams", () => {
    test("say on the Domain Event that it is private, in the dictation language", () => {
        const plain = model(...HANDLED);
        const marked = applyChanges(plain, [setPrivate("generated")]);
        for (const draw of [generatePuml, generateResponsibilityPuml]) {
            expect(draw(plain, [])).not.toMatch(/private/i);
            expect(draw(marked, []).match(/<size:10>private<\/size>/g)).toHaveLength(1);
            expect(draw({ ...marked, fieldsLanguage: "de" }, [])).toContain("<size:10>privat</size>");
        }
        expect(inside(plain, "agent")).not.toMatch(/private/i);
        expect(inside(marked, "agent")).toContain("<color:#777777>private</color>");
    });

    test("outline a Domain Event that was made private", () => {
        const before = model(...HANDLED);
        const state = startProcessing(
            submit({ ...emptyState(), model: before }, { id: "s", text: "it is private", modeler: "Ada" }),
            "s",
        );
        const after = complete(state, "s", applyChanges(before, [setPrivate("generated")]), "It is private");
        expect(changedElements(after)).toEqual(["generated"]);
    });
});

describe("the sentences on offer", () => {
    test("have no Policy for a private Domain Event, because it can't trigger one", () => {
        const marked = model(...HANDLED, setPrivate("generated"));
        const event = marked.elements.find((e) => e.id === "generated")!;
        expect(offeredInPanel(marked, event).map((o) => o.what)).not.toContain("Policy");
        const [whenever] = offeredInDiagram(marked, null).sentences;
        expect(JSON.stringify(whenever)).toContain("Agents Checked");
    });
});

describe("a Model that refers to a Domain Event that became private", () => {
    const withPrivate = applyChanges(agents, [link("generated", "keys"), setPrivate("generated")]);
    const withPolicy = inSecond(agents, log, [
        add("component", "log", "Log"),
        add("policy", "record", "Record Every Key"),
        add("command", "write", "Write Entry"),
        add("read_model", "entries", "Entries"),
        link("start", "record"),
        link("record", "write"),
        link("write", "log"),
        link("start", "entries"),
        outcome("start"),
    ]).model;
    const room = roomOf(withPrivate, withPolicy);
    const shown = (first = withPrivate) => resolveReferences(withPolicy, roomOf(first, withPolicy), 2);
    const start = (m: Model) => m.elements.find((e) => e.id === "start")!;

    test("shows its name and that it is private, but none of its fields", () => {
        expect(start(shown())).toMatchObject({ label: "Agent Key Generated", original: { private: true } });
        expect(start(shown()).fields).toBeUndefined();
        expect(gapsOf(shown()).filter((g) => g.element === "start")).toEqual([
            { element: "start", reason: "original is private" },
        ]);
        expect(undecidedIn(shown()).gaps.filter((g) => g.element === "start")).toHaveLength(1);
        for (const puml of [generatePuml(shown(), []), inside(shown(), "record")]) {
            expect(puml).toContain("private in Agents");
            expect(puml).not.toContain("key hash");
        }
    });

    test("shows the fields again once it is no longer private", () => {
        const back = shown(applyChanges(withPrivate, [setPrivate("generated", false)]));
        expect(start(back).fields?.map((f) => f.name)).toEqual(["key hash"]);
        expect(gapsOf(back).filter((g) => g.element === "start")).toEqual([]);
    });

    test("is still known to refer to it, so that it is drawn again", () => {
        expect(modelsReferringTo({ model: 1 }, room)).toEqual([2]);
    });

    test("is told to Claude, so that it asks and adds no second one", () => {
        const [first] = otherModels(3, room);
        expect(first!.elements.find((e) => e.id === "generated")).toEqual({
            id: "generated",
            kind: "domain_event",
            name: "Agent Key Generated",
            private: true,
        });
        expect(first!.elements.find((e) => e.id === "checked")).not.toHaveProperty("private");
    });

    describe.each([
        ["inside the export", [1, 2]],
        ["outside the export", [1]],
    ])("%s", (_, numbers) => {
        const models = choose(numbers, room);

        test("doesn't cause it to be published", () => {
            const about = JSON.stringify(crossingsOf(models).filter((c) => "domainEvent" in c));
            expect(about).not.toContain("m1/generated");
            const blueprint = blueprintOf(models, ["web application", "CLI"]);
            for (const { adapters, eventBus, projections } of blueprint.platforms) {
                expect(eventBus.publishes).not.toContain("m1/generated");
                expect(JSON.stringify(adapters)).not.toContain("m1/generated");
                // Its Projection runs in the transaction of the operation, so no adapter names it.
                expect(projections).toContain("m1/keys/on-generated");
                expect(JSON.stringify(adapters)).not.toContain("m1/keys/on-generated");
            }
        });

        test("leaves it in 'handsOver' and 'resultsFrom', and marked as private", () => {
            const blueprint = blueprintOf(models);
            const { eventStorming, ddd } = blueprint.models[0]!;
            const event = eventStorming.domainEvents.find((e) => e.id === "m1/generated")!;
            expect(event).toMatchObject({ private: true, resultsFrom: "m1/generate" });
            expect(event).not.toHaveProperty("referredToBy");
            expect(eventStorming.domainEvents.find((e) => e.id === "m1/checked")).not.toHaveProperty("private");
            const its = ddd.components.find((m) => m.from === "m1/agent")!;
            expect(its.domain.aggregate!.operations).toMatchObject([{ handsOver: ["m1/generated"] }]);
            expect(its.application.applicationServices[0]!.operations).toMatchObject([{ publishes: [] }]);
            expect(its.application.readModels.map((r) => r.from)).toEqual(["m1/keys"]);
            const validate = new Ajv2020().compile(SCHEMA);
            validate(blueprint);
            expect(validate.errors).toBeNull();
        });
    });

    test("has the Gap in the Blueprint, and no fields, whether the original is in it or not", () => {
        for (const numbers of [[1, 2], [2]]) {
            const its = blueprintOf(choose(numbers, room)).models.at(-1)!.eventStorming.domainEvents[0]!;
            expect(its).toMatchObject({
                refersTo: "m1/generated",
                marks: [{ mark: "gap", reason: "original is private" }],
            });
            expect(its).not.toHaveProperty("fields");
            expect(crossingsOf(choose(numbers, room)).filter((c) => "domainEvent" in c)).toEqual([]);
        }
    });
});

test("a private Domain Event is on no event bus while no Component handles its Command", () => {
    const waiting = model(...UNHANDLED, ...HANDLED.slice(4), link("generated", "keys"), setPrivate("generated"));
    const crossings = crossingsOf(choose([1], [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: waiting }]));
    expect(crossings.filter((c) => "domainEvent" in c)).toEqual([]);
});
