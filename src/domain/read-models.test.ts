import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { type Blueprint, blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { choose } from "./chosen-models";
import { GAP_REASONS, gapsOf } from "./gaps";
import { generateInsidePuml } from "./inside";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model } from "./model";
import { MENU, ORDER, pizzaRoom, resolvedIn } from "./pizza-models";
import SCHEMA from "./schemas/blueprint/5.json";
import { changedElements, complete, emptyState, startProcessing, submit, undo } from "./state";

const element = (kind: Extract<Change, { op: "add_element" }>["kind"], id: string, label: string): Change => ({
    op: "add_element",
    id,
    kind,
    label,
});
const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });
const field = (of: string, name: string, more: Partial<Extract<Change, { op: "add_field" }>> = {}): Change => ({
    op: "add_field",
    id: `${of}-${more.part ?? "has"}-${name}`,
    of,
    name,
    type: "text",
    ...more,
});
const step = (of: string, on: string | undefined, text: string): Change => ({
    op: "add_step",
    id: `step-${text}`,
    of,
    on,
    text,
});
const read = (of: string, readModel: string, on?: string): Change => ({ op: "add_read", of, on, readModel });

/** The Read Models of the Blueprint, those of a Component and then those of none. */
const readModels = (model: Model, number = 1) =>
    readModelsIn(blueprintOf({ chosen: [{ number, boundedContext: DEFAULT_CONTEXT, model }], outside: [] }).models[0]!);
function readModelsIn({ ddd: { components, readModels = [] } }: Blueprint["models"][number]) {
    return [...components.flatMap((c) => c.application.readModels), ...readModels];
}
const gaps = (model: Model) => gapsOf(model).map((g) => [g.element, g.field, g.reason].filter(Boolean).join(": "));

/** Parcel Sent and Parcel Lost come from outside and update Tracking. Prices is updated by nothing. */
const TRACKING: Change[] = [
    element("domain_event", "sent", "Parcel Sent"),
    element("domain_event", "lost", "Parcel Lost"),
    element("read_model", "tracking", "Tracking"),
    element("read_model", "prices", "Prices"),
    link("sent", "tracking"),
    link("lost", "tracking"),
    field("sent", "address"),
    { op: "set_carries_no_data", id: "lost", carriesNoData: true },
    { op: "set_carries_no_data", id: "tracking", carriesNoData: true },
    { op: "set_carries_no_data", id: "prices", carriesNoData: true },
    { op: "set_event_origin", domainEvent: "sent", origin: "outside" },
    { op: "set_event_origin", domainEvent: "lost", origin: "outside" },
    { op: "set_only_one", id: "tracking", onlyOne: true },
    { op: "set_only_one", id: "prices", onlyOne: true },
];
const tracking = (...changes: Change[]) => applyChanges(applyChanges(emptyModel(), TRACKING), changes);
const refused = (...changes: Change[]) => expect(() => tracking(...changes));

describe("the pizza example, as in the prototype's second Blueprint", () => {
    const room = pizzaRoom();

    test("says how each Read Model is found and updated", () => {
        const id = (name: string, identifies: string, refersTo: string) => ({ name, type: "ID", identifies, refersTo });
        expect(readModels(resolvedIn(room, MENU), MENU)).toEqual([
            {
                from: "m4/r1",
                lookup: { onlyOne: true },
                projections: [
                    { id: "m4/r1/on-e1", domainEvent: "m4/e1", reads: [], steps: ["Add the pizza to the pizzas."] },
                ],
            },
        ]);
        // The Menu here has its original in the other Model, so it isn't among them.
        expect(readModelsIn(blueprintOf(choose([MENU, ORDER], room)).models[1]!)).toEqual([
            {
                from: "m7/r2",
                lookup: { inputs: [id("shopping cart ID", "Shopping Cart", "m7/k1/aggregate")] },
                projections: [
                    {
                        id: "m7/r2/on-e1",
                        domainEvent: "m7/e1",
                        reads: ["m4/r1"],
                        origins: [{ field: "total", from: "m4/r1" }],
                        steps: [
                            "Raise the quantity of the line for this pizza, or add a new line.",
                            "The total is the sum of price times quantity, with the price from the Menu.",
                        ],
                    },
                ],
            },
            {
                from: "m7/r3",
                lookup: { inputs: [id("order ID", "Order", "m7/k2/aggregate")] },
                projections: [
                    {
                        id: "m7/r3/on-e2",
                        domainEvent: "m7/e2",
                        reads: [],
                        origins: [{ field: "status", from: "m7/r3" }],
                        steps: ["Set the status to placed."],
                    },
                    { id: "m7/r3/on-e4", domainEvent: "m7/e4", reads: [], steps: ["Set the status to baked."] },
                ],
            },
        ]);
    });

    test("has the lookup of the original at a Read Model that refers to it", () => {
        const menu = resolvedIn(room, ORDER).elements.find((e) => e.id === "r1")!;
        expect(menu.original!.lookup).toEqual({ onlyOne: true });
    });
});

describe("how a Read Model is found", () => {
    const lookup = (...changes: Change[]) => readModels(tracking(...changes)).map((r) => r.lookup)[0];
    const number = field("tracking", "number", { part: "inputs", type: "id", identifies: "Parcel" });

    test("is what Modelers said last: there is only one, or by its inputs", () => {
        expect(lookup()).toEqual({ onlyOne: true });
        const byNumber = { inputs: [{ name: "number", type: "ID", identifies: "Parcel" }] };
        expect(lookup(number)).toEqual(byNumber);
        expect(lookup(number, { op: "set_only_one", id: "tracking", onlyOne: false })).toEqual(byNumber);
        expect(lookup(number, { op: "set_only_one", id: "tracking", onlyOne: true })).toEqual({ onlyOne: true });
    });

    test("is a Gap while nobody has said it, and has the Gaps of its inputs", () => {
        const undecided = { marks: [{ mark: "gap" as const, reason: "lookup undecided" as const }] };
        const notOne: Change = { op: "set_only_one", id: "tracking", onlyOne: false };
        expect(lookup(notOne)).toEqual(undecided);
        expect(lookup(number, { op: "remove_field", id: "tracking-inputs-number" })).toEqual(undecided);
        expect(gaps(tracking(notOne))).toEqual(["tracking/lookup: lookup undecided"]);
        expect(gaps(tracking(field("tracking", "day", { part: "inputs", type: undefined })))).toEqual([
            "tracking/lookup: tracking-inputs-day: type undecided",
        ]);
    });

    test("keeps its inputs apart from the fields of the Read Model", () => {
        const model = tracking(number, field("tracking", "number"));
        expect(model.elements.find((e) => e.id === "tracking")!.fields).toHaveLength(1);
        refused({ op: "set_only_one", id: "sent", onlyOne: true }).toThrow("only one of a Read Model");
    });
});

describe("a Projection", () => {
    const projections = (model: Model) => readModels(model).find((r) => r.from === "m1/tracking")!.projections;

    test("is there for each Domain Event that updates the Read Model, also if that belongs to no Component", () => {
        const notDescribed = { reads: [], marks: [{ mark: "steps not described" as const }] };
        expect(projections(tracking())).toEqual([
            { id: "m1/tracking/on-sent", domainEvent: "m1/sent", ...notDescribed },
            { id: "m1/tracking/on-lost", domainEvent: "m1/lost", ...notDescribed },
        ]);
    });

    test("has steps and what it reads, until its Link is removed", () => {
        const model = tracking(
            step("tracking", "sent", "Set the state to sent."),
            step("tracking", "lost", "Set the state to lost."),
            read("tracking", "prices", "sent"),
        );
        expect(projections(model)[0]).toEqual({
            id: "m1/tracking/on-sent",
            domainEvent: "m1/sent",
            reads: ["m1/prices"],
            steps: ["Set the state to sent."],
        });
        const later = applyChanges(model, [{ op: "remove_link", from: "sent", to: "tracking" }]);
        expect(later.ddd!.steps!.map((s) => s.on)).toEqual(["lost"]);
        expect(later.ddd).not.toHaveProperty("reads");
        const back = applyChanges(later, [link("sent", "tracking")]);
        expect(projections(back)[0]).toMatchObject({ marks: [{ mark: "steps not described" }] });
    });

    test("can be taken back what it reads", () => {
        const took: Change = { op: "remove_read", of: "tracking", on: "sent", readModel: "prices" };
        expect(tracking(read("tracking", "prices", "sent"), took).ddd).not.toHaveProperty("reads");
        refused(took).toThrow("nobody said");
    });

    test("has only steps, and only for a Domain Event that updates its Read Model", () => {
        refused(step("tracking", undefined, "Set it.")).toThrow('put the ID of one into "on" ("sent", "lost")');
        refused(step("prices", "sent", "Set it.")).toThrow("none yet");
        refused({ op: "add_rule", id: "r", of: "tracking", on: "sent", text: "At most 3." }).toThrow("only steps");
        refused(read("tracking", "tracking", "sent")).toThrow("its own Read Model");
        refused(read("tracking", "prices", "nothing")).toThrow("linked to");
        refused(read("tracking", "lost", "sent")).toThrow("Hot Spot");
        refused(read("sent", "prices")).toThrow("only the operation of a Command");
    });
});

describe("where a field of a Read Model comes from", () => {
    const origin = (from: string | null, more: { on?: string; fromField?: string; field?: string } = {}): Change => ({
        op: "set_field_origin",
        of: "tracking",
        on: "sent",
        field: "tracking-has-state",
        from,
        ...more,
    });
    const state = field("tracking", "state");
    const unknown = ["tracking: tracking-has-state: origin unknown"];

    test("is a field of a Domain Event with the same name and type, or of what the Projection reads", () => {
        expect(gaps(tracking(field("tracking", "address")))).toEqual([]);
        expect(gaps(tracking(state))).toEqual(unknown);
        expect(gaps(tracking(state, field("prices", "state")))).toEqual([
            "tracking: tracking-has-state: origin unknown",
            "prices: prices-has-state: origin unknown",
        ]);
        expect(gaps(tracking(state, field("prices", "state"), read("tracking", "prices", "lost")))).toEqual([
            "prices: prices-has-state: origin unknown",
        ]);
    });

    test("is what Modelers say, also that the Projection works it out", () => {
        expect(gaps(tracking(state, origin("tracking")))).toEqual([]);
        expect(gaps(tracking(state, origin("sent", { fromField: "address" })))).toEqual([]);
        expect(gaps(tracking(state, origin("prices")))).toEqual([]);
        expect(gaps(tracking(state, origin("tracking"), origin(null)))).toEqual(unknown);
    });

    test("isn't asked while a Domain Event has no described fields or the field has no type", () => {
        expect(gaps(tracking(state, { op: "set_carries_no_data", id: "lost", carriesNoData: false }))).toEqual([
            "lost: no fields described",
        ]);
        expect(gaps(tracking(field("tracking", "state", { type: undefined })))).toEqual([
            "tracking: tracking-has-state: type undecided",
        ]);
    });

    test("is refused, in words that help, where it can't be", () => {
        refused(state, origin("tracking", { on: "nothing" })).toThrow("one Projection for each Domain Event");
        refused(state, origin("lost")).toThrow("memory");
        refused(state, origin("sent", { fromField: "nothing" })).toThrow("nothing");
        refused(state, origin("sent", { field: "sent-has-address" })).toThrow("no outermost field");
    });
});

describe("where a Domain Event comes from", () => {
    const say = (origin: "point_in_time" | "outside" | null, when?: string): Change => ({
        op: "set_event_origin",
        domainEvent: "sent",
        origin,
        when,
    });
    const sent = (...changes: Change[]) =>
        blueprintOf({
            chosen: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: tracking(...changes) }],
            outside: [],
        }).models[0]!.eventStorming.domainEvents[0]!;

    test("is from outside, or a point in time with a sentence that says when", () => {
        expect(sent().origin).toEqual({ kind: "outside" });
        const midnight = say("point_in_time", "Every day at midnight.");
        expect(sent(midnight).origin).toEqual({ kind: "point in time", when: "Every day at midnight." });
        expect(gaps(tracking(midnight))).toEqual([]);
    });

    test("is a Gap while nobody has said it, or when", () => {
        expect(gaps(tracking(say(null)))).toEqual(["sent: origin undecided"]);
        expect(sent(say("point_in_time")).marks).toEqual([{ mark: "gap", reason: "point in time not described" }]);
    });

    test("is no question once a Command produces it", () => {
        const produced = [
            element("command", "send", "Send Parcel"),
            element("system", "post", "Post"),
            link("send", "post"),
            link("post", "sent", "send"),
        ];
        const model = tracking(...produced);
        expect(model.ddd!.eventOrigins!.map((o) => o.domainEvent)).toEqual(["lost"]);
        expect(gaps(model)).toEqual(["send: no fields described"]);
        refused(...produced, say("point_in_time", "At noon.")).toThrow('results from the Command "send"');
        refused(say("outside", "At noon.")).toThrow('leave "when" empty');
        refused({ ...say("outside"), domainEvent: "prices" } as Change).toThrow("only a Domain Event");
    });
});

test("Policies and Commands read what Modelers say", () => {
    const model = tracking(
        element("policy", "p", "Tell Customer"),
        element("command", "tell", "Tell"),
        element("component", "k", "Mail"),
        link("sent", "p"),
        link("p", "tell"),
        link("tell", "k"),
        read("p", "prices", "sent"),
        read("tell", "tracking"),
    );
    const { components, policies } = blueprintOf({
        chosen: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model }],
        outside: [],
    }).models[0]!.ddd;
    const reads = [...policies, ...components].map((x) => ({
        ...x.application.applicationServices[0]!.operations[0]!,
    }));
    expect(reads.map((o) => "reads" in o && o.reads)).toEqual([["m1/prices"], ["m1/tracking"]]);
});

describe("the details of a Read Model or Domain Event", () => {
    const DETAILS = tracking(
        field("tracking", "state"),
        field("tracking", "number", { part: "inputs" }),
        step("tracking", "sent", "Set the state."),
        read("tracking", "prices", "sent"),
        { op: "set_field_origin", of: "tracking", on: "lost", field: "tracking-has-state", from: "tracking" },
    );

    test("go away with it", () => {
        const { ddd } = applyChanges(DETAILS, [{ op: "remove_element", id: "tracking" }]);
        expect(ddd).toEqual({
            lookups: [{ readModel: "prices", onlyOne: true }],
            eventOrigins: [
                { domainEvent: "sent", origin: "outside" },
                { domainEvent: "lost", origin: "outside" },
            ],
        });
        const withoutEvent = applyChanges(DETAILS, [{ op: "remove_element", id: "sent" }]).ddd!;
        expect(withoutEvent.eventOrigins).toHaveLength(1);
        expect(withoutEvent).not.toHaveProperty("steps");
        expect(withoutEvent).not.toHaveProperty("reads");
        expect(withoutEvent.origins).toHaveLength(1);
        expect(applyChanges(DETAILS, [{ op: "remove_element", id: "prices" }]).ddd).not.toHaveProperty("reads");
    });

    test("come back with Undo, also after a Link was removed", () => {
        for (const change of [
            { op: "remove_element", id: "tracking" },
            { op: "remove_element", id: "sent" },
            { op: "remove_link", from: "sent", to: "tracking" },
        ] satisfies Change[]) {
            const started = submit({ ...emptyState(), model: DETAILS }, { id: "s1", text: "x", modeler: "Ann" });
            const after = applyChanges(DETAILS, [change]);
            expect(after.ddd).not.toEqual(DETAILS.ddd);
            expect(undo(complete(startProcessing(started, "s1"), "s1", after, "x")).model).toEqual(DETAILS);
        }
    });

    test("are named when the original turns out to be in another Model, which has its own", () => {
        const other = applyChanges(emptyModel(), [element("read_model", "r", "Tracking")]);
        const { model, notes } = applyWithNotes(
            DETAILS,
            [{ op: "set_reference", id: "tracking", model: 2, original: "r" }],
            { room: { number: 1, models: [{ number: 2, boundedContext: DEFAULT_CONTEXT, model: other }] } },
        );
        expect(notes[0]).toMatchObject({ fields: ["state", "number"], sentences: ["Set the state."] });
        expect(model.ddd!.lookups).toHaveLength(1);
        expect(model.ddd).not.toHaveProperty("steps");
        expect(model.ddd).not.toHaveProperty("reads");
    });

    test("fit the schema of the Blueprint", () => {
        const validate = new Ajv2020({ allowUnionTypes: true }).compile(SCHEMA);
        for (const model of [DETAILS, tracking({ op: "set_only_one", id: "tracking", onlyOne: false })]) {
            validate(
                JSON.parse(
                    JSON.stringify(
                        blueprintOf({ chosen: [{ number: 1, boundedContext: DEFAULT_CONTEXT, model }], outside: [] }),
                    ),
                ),
            );
            expect(validate.errors).toBeNull();
        }
    });
});

describe("what a Modeler sees", () => {
    test("inside a Component is how its Read Models are found and updated", () => {
        const order = resolvedIn(pizzaRoom(), ORDER);
        const puml = generateInsidePuml(order, order.elements.find((e) => e.id === "k1")!, []);
        for (const said of ["found by", "On Pizza Added", "takes total from Menu", "1. Raise the quantity"]) {
            expect(puml).toContain(said);
        }
        const bare = applyChanges(pizzaRoom()[0]!.model, [
            { op: "remove_step", id: "add-pizza" },
            { op: "set_only_one", id: "r1", onlyOne: false },
        ]);
        const inside = generateInsidePuml(bare, bare.elements.find((e) => e.id === "k1")!, []);
        expect(inside).toContain("<b>On Pizza Put on Menu</b>\n<color:#777777>steps not described</color>");
        expect(inside).toContain("<color:#B00020>lookup undecided</color>");
    });

    test("is outlined at the Read Model or Domain Event whose details changed", () => {
        const changed = (...changes: Change[]) => {
            const start = tracking();
            const submitted = submit({ ...emptyState(), model: start }, { id: "s1", text: "x", modeler: "Ann" });
            return changedElements(complete(startProcessing(submitted, "s1"), "s1", applyChanges(start, changes), "x"));
        };
        expect(changed(step("tracking", "sent", "Set it."))).toEqual(["tracking"]);
        expect(changed(read("tracking", "prices", "sent"))).toEqual(["tracking"]);
        expect(changed(field("prices", "day", { part: "inputs" }))).toEqual(["prices"]);
        expect(changed({ op: "set_only_one", id: "prices", onlyOne: false })).toEqual(["prices"]);
        expect(changed({ op: "set_event_origin", domainEvent: "sent", origin: "point_in_time" })).toEqual(["sent"]);
    });
});

test("the schema of the Blueprint has and explains every reason of a Gap", () => {
    const { enum: listed, description } = SCHEMA.$defs.mark.properties.reason;
    expect([...GAP_REASONS]).toEqual(listed as (typeof GAP_REASONS)[number][]);
    for (const reason of GAP_REASONS) expect(description).toContain(`'${reason}'`);
});
