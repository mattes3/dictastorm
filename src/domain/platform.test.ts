import { describe, expect, test } from "bun:test";
import { blueprintOf } from "./blueprint";
import { choose } from "./chosen-models";
import { applyChanges, type Change, emptyModel } from "./model";
import { DELIVERY, MENU, ORDER, pizzaRoomWithDelivery } from "./pizza-models";
import { type Crossing, crossingsOf, type Platform, platformOf } from "./platform";
import type { RoomModel } from "./references";
import { undecidedIn } from "./undecided";

const ROOM = pizzaRoomWithDelivery();
/** The Room after a later Statement in one of its Models. */
const changed = (number: number, changes: Change[], room = ROOM): RoomModel[] =>
    room.map((m) =>
        m.number === number ? { number, model: applyChanges(m.model, changes, { room: { number, models: room } }) } : m,
    );
const crossings = (numbers: number[], room = ROOM) => crossingsOf(choose(numbers, room));
const web = (numbers: number[], room = ROOM) => platformOf(crossings(numbers, room), "web application");
const ofKind = (kind: string, numbers: number[], room = ROOM) =>
    web(numbers, room).adapters.filter((a) => a.kind === kind);

const cli = (numbers: number[], room = ROOM) => platformOf(crossings(numbers, room), "CLI");

const needed = (topic: string) => [{ mark: "mapping rule needed" as const, topic }];
const DELIVERY_OUTSIDE = [{ model: "Delivery", outsideThisExport: true as const }];
const add = (kind: Extract<Change, { op: "add_element" }>["kind"], id: string, label: string): Change => ({
    op: "add_element",
    id,
    kind,
    label,
});
const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });
const refer = (id: string, model: number, original: string): Change => ({ op: "set_reference", id, model, original });

describe("the Platform Layer of the pizza example", () => {
    test("is that of the prototype's second Blueprint, with lists for what may be several, and the Projections", () => {
        expect(web([MENU, ORDER])).toEqual({
            archetype: "web application",
            adapters: [
                { kind: "HTTP adapter", actor: "m4/a1", parses: "m4/c1", calls: ["m4/c1/operation"], answersWith: [] },
                {
                    kind: "HTTP adapter",
                    actor: "m7/a1",
                    parses: "m7/c1",
                    calls: ["m7/c1/operation"],
                    answersWith: ["m7/r2"],
                },
                {
                    kind: "HTTP adapter",
                    actor: "m7/a1",
                    parses: "m7/c2",
                    calls: ["m7/c2/operation"],
                    answersWith: ["m7/r3"],
                },
                // Not in the prototype: there, Delivery only refers to Order Placed. Here its Policy issues Place Order.
                { kind: "HTTP adapter", comesFrom: DELIVERY_OUTSIDE, parses: "m7/c2", calls: ["m7/c2/operation"] },
                { kind: "HTTP answer", actor: "m7/a1", shows: "m4/r1" },
                { kind: "HTTP answer", actor: "m7/a1", shows: "m7/r2" },
                { kind: "HTTP answer", actor: "m7/a1", shows: "m7/r3" },
                { kind: "event subscription adapter", domainEvent: "m7/e2", calls: ["m7/p1/on-e2"] },
                {
                    kind: "Inbound Event Adapter",
                    as: "HTTP endpoint",
                    domainEvent: "m7/e3",
                    sentBy: "m7/s1",
                    calls: ["m7/p2/on-e3"],
                },
                {
                    kind: "Outbound Event Adapter",
                    domainEvent: "m7/e2",
                    goesTo: DELIVERY_OUTSIDE,
                    marks: needed("messaging"),
                },
                { kind: "Gateway", system: "m7/s1", operations: ["m7/c3"], marks: needed("Kitchen") },
                { kind: "repository adapter", implements: "m4/k1/repository", marks: needed("database") },
                { kind: "repository adapter", implements: "m7/k1/repository", marks: needed("database") },
                { kind: "repository adapter", implements: "m7/k2/repository", marks: needed("database") },
            ],
            eventBus: { publishes: ["m4/e1", "m7/e1", "m7/e2", "m7/e4"] },
            projections: ["m4/r1/on-e1", "m7/r2/on-e1", "m7/r3/on-e2", "m7/r3/on-e4"],
            errors: {
                "invalid data": "400",
                "not found": "404",
                rejection: "409 with its name",
                "technical error": "500 without details",
            },
        });
    });

    test("is in the Blueprint, once per archetype", () => {
        const chosen = choose([MENU, ORDER], ROOM);
        expect(blueprintOf(chosen, ["CLI"]).platforms).toEqual([cli([MENU, ORDER])]);
        // Always in the same order, so the file is the same in whatever order they were ticked.
        const both = blueprintOf(chosen, ["CLI", "web application"]);
        expect(both.platforms).toEqual([web([MENU, ORDER]), cli([MENU, ORDER])]);
    });

    test("is all that a second archetype changes in the Blueprint", () => {
        const chosen = choose([MENU, ORDER], ROOM);
        const { platforms: _, ...one } = blueprintOf(chosen, ["web application"]);
        const { platforms: __, ...both } = blueprintOf(chosen, ["web application", "CLI"]);
        expect(both).toEqual(one);
    });

    test("has marks for the mapping rules that are no Gaps", () => {
        const { chosen } = choose([MENU, ORDER], ROOM);
        const reasons: string[] = chosen.flatMap((m) => undecidedIn(m.model).gaps.map((g) => g.reason));
        expect(reasons).not.toContain("mapping rule needed");
    });

    test("is empty while no chosen Model has a Component", () => {
        expect(crossings([DELIVERY])).toEqual([]);
    });
});

describe("each crossing, for a web application", () => {
    test("an Actor who issues a Command of a Component: an HTTP adapter for each Actor", () => {
        const room = changed(ORDER, [add("actor", "a2", "Waiter"), link("a2", "c2"), link("r2", "a2")]);
        const place = ofKind("HTTP adapter", [ORDER], room).filter(
            (a) => "actor" in a && "parses" in a && a.parses === "m7/c2",
        );
        // The Waiter doesn't see the Order Status, so their answer is only "done".
        expect(place).toEqual([
            expect.objectContaining({ actor: "m7/a1", answersWith: ["m7/r3"] }),
            expect.objectContaining({ actor: "m7/a2", answersWith: [] }),
        ]);
    });

    test("a Policy in a Model outside the export that issues the Command: an HTTP adapter, but none for an Actor there", () => {
        const fromOutside = (room = ROOM) => ofKind("HTTP adapter", [ORDER], room).filter((a) => "comesFrom" in a);
        expect(fromOutside()).toEqual([
            { kind: "HTTP adapter", comesFrom: DELIVERY_OUTSIDE, parses: "m7/c2", calls: ["m7/c2/operation"] },
        ]);
        const byActor = changed(DELIVERY, [
            { op: "remove_link", from: "p2", to: "c2" },
            add("actor", "a1", "Courier"),
            link("a1", "c2"),
        ]);
        expect(fromOutside(byActor)).toEqual([]);
    });

    test("an Actor who sees a Read Model: an HTTP answer, also if no Command leads there", () => {
        expect(ofKind("HTTP answer", [ORDER])).toEqual([
            { kind: "HTTP answer", actor: "m7/a1", shows: "m7/r2" },
            { kind: "HTTP answer", actor: "m7/a1", shows: "m7/r3" },
        ]);
    });

    test("a Domain Event that triggers a Policy: an event subscription adapter for each Policy", () => {
        const room = changed(ORDER, [add("policy", "p3", "Thank the Customer"), link("e2", "p3")]);
        expect(ofKind("event subscription adapter", [ORDER], room)).toEqual([
            { kind: "event subscription adapter", domainEvent: "m7/e2", calls: ["m7/p1/on-e2"] },
            { kind: "event subscription adapter", domainEvent: "m7/e2", calls: ["m7/p3/on-e2"] },
        ]);
    });

    test("a Domain Event that updates a Read Model: a Projection", () => {
        expect(web([ORDER]).projections).toEqual(["m7/r2/on-e1", "m7/r3/on-e2", "m7/r3/on-e4"]);
    });

    test("a Component that publishes a Domain Event: the event bus, but not for one of another System", () => {
        expect(web([ORDER]).eventBus).toEqual({ publishes: ["m7/e1", "m7/e2", "m7/e4"] });
    });

    test("a Policy that sends a Command to another System: one Gateway per System, with an operation per Command", () => {
        const courier = { kind: "Gateway", system: "m9/s1", operations: ["m9/c1", "m9/c3"] };
        expect(ofKind("Gateway", [ORDER, DELIVERY])).toEqual([
            { kind: "Gateway", system: "m7/s1", operations: ["m7/c3"], marks: needed("Kitchen") },
            { ...courier, marks: needed("Courier Service") },
        ]);
        // The Courier Service of another Model of the application is the same one.
        const both = changed(ORDER, [
            add("system", "s2", "courier service"),
            add("command", "c5", "Cancel Courier"),
            link("c5", "s2"),
            link("p1", "c5"),
        ]);
        expect(ofKind("Gateway", [ORDER, DELIVERY], both).at(-1)).toMatchObject({
            system: "m7/s2",
            operations: ["m7/c5", "m9/c1", "m9/c3"],
        });
    });

    test("a Domain Event from outside: one Inbound Event Adapter that starts all that the Domain Event does", () => {
        const room = changed(ORDER, [
            add("domain_event", "e5", "Tax Rate Changed"),
            { op: "set_event_origin", domainEvent: "e5", origin: "outside" },
            add("policy", "p3", "Check the Prices"),
            add("policy", "p4", "Tell the Baker"),
            link("e5", "p3"),
            link("e5", "p4"),
            link("e5", "r3"),
        ]);
        expect(ofKind("Inbound Event Adapter", [ORDER], room)[1]).toEqual({
            kind: "Inbound Event Adapter",
            as: "HTTP endpoint",
            domainEvent: "m7/e5",
            calls: ["m7/p3/on-e5", "m7/p4/on-e5"],
            runs: ["m7/r3/on-e5"],
        });
        expect(web([ORDER], room).eventBus.publishes).not.toContain("m7/e5");
        expect(ofKind("event subscription adapter", [ORDER], room)).toHaveLength(1);
    });

    test("a point in time: a Scheduler", () => {
        expect(ofKind("Scheduler", [ORDER, DELIVERY])).toEqual([
            { kind: "Scheduler", domainEvent: "m9/e3", calls: ["m9/p3/on-e3"], marks: needed("scheduling") },
        ]);
    });

    test("a Domain Event that goes outside: an Outbound Event Adapter for an Outcome or one that a Model outside refers to", () => {
        const isOutcome = (id: string) => changed(ORDER, [{ op: "set_role", id, role: "outcome" }]);
        const outbound = (numbers: number[], room = ROOM) => ofKind("Outbound Event Adapter", numbers, room);
        expect(outbound([ORDER, DELIVERY])).toEqual([]);
        expect(outbound([ORDER, DELIVERY], isOutcome("e4"))).toEqual([
            { kind: "Outbound Event Adapter", domainEvent: "m7/e4", marks: needed("messaging") },
        ]);
        expect(outbound([ORDER])).toEqual([
            {
                kind: "Outbound Event Adapter",
                domainEvent: "m7/e2",
                goesTo: DELIVERY_OUTSIDE,
                marks: needed("messaging"),
            },
        ]);
        // The Kitchen said it, so it is outside already.
        expect(outbound([ORDER, DELIVERY], isOutcome("e3"))).toEqual([]);
    });

    test("an aggregate that is stored: a repository adapter, but none for a Component that keeps no data", () => {
        const calculator = changed(ORDER, [
            add("component", "k3", "Price Calculator"),
            { op: "set_keeps_data", id: "k3", keepsData: false },
        ]);
        expect(ofKind("repository adapter", [ORDER], calculator)).toEqual([
            { kind: "repository adapter", implements: "m7/k1/repository", marks: needed("database") },
            { kind: "repository adapter", implements: "m7/k2/repository", marks: needed("database") },
        ]);
    });
});

describe("the Platform Layer for a CLI", () => {
    /** Exported without Delivery, this Model has every sort of crossing. */
    const room = changed(ORDER, [
        add("domain_event", "e5", "Shop Closed"),
        { op: "set_event_origin", domainEvent: "e5", origin: "point_in_time", when: "every day at 22:00" },
        add("policy", "p3", "Clean the Oven"),
        link("e5", "p3"),
        link("e5", "r3"),
        { op: "set_role", id: "e4", role: "outcome" },
    ]);

    test("is that of the prototype's second Blueprint, with the same differences as for a web application", () => {
        const stdin = { kind: "stdin adapter" };
        expect(cli([MENU, ORDER])).toEqual({
            archetype: "CLI",
            adapters: [
                { ...stdin, actor: "m4/a1", parses: "m4/c1", calls: ["m4/c1/operation"], answersWith: [] },
                { ...stdin, actor: "m7/a1", parses: "m7/c1", calls: ["m7/c1/operation"], answersWith: ["m7/r2"] },
                { ...stdin, actor: "m7/a1", parses: "m7/c2", calls: ["m7/c2/operation"], answersWith: ["m7/r3"] },
                { ...stdin, comesFrom: DELIVERY_OUTSIDE, parses: "m7/c2", calls: ["m7/c2/operation"] },
                { kind: "stdout", actor: "m7/a1", shows: "m4/r1" },
                { kind: "stdout", actor: "m7/a1", shows: "m7/r2" },
                { kind: "stdout", actor: "m7/a1", shows: "m7/r3" },
                {
                    kind: "event subscription adapter",
                    domainEvent: "m7/e2",
                    calls: ["m7/p1/on-e2"],
                    finishedBeforeProgramEnds: true,
                },
                {
                    kind: "Inbound Event Adapter",
                    as: "a call that reads stdin",
                    domainEvent: "m7/e3",
                    sentBy: "m7/s1",
                    calls: ["m7/p2/on-e3"],
                },
                {
                    kind: "Outbound Event Adapter",
                    domainEvent: "m7/e2",
                    goesTo: DELIVERY_OUTSIDE,
                    marks: needed("messaging"),
                },
                { kind: "Gateway", system: "m7/s1", operations: ["m7/c3"], marks: needed("Kitchen") },
                { kind: "repository adapter", implements: "m4/k1/repository", marks: needed("database") },
                { kind: "repository adapter", implements: "m7/k1/repository", marks: needed("database") },
                { kind: "repository adapter", implements: "m7/k2/repository", marks: needed("database") },
            ],
            eventBus: { publishes: ["m4/e1", "m7/e1", "m7/e2", "m7/e4"], inTheSameProcess: true },
            projections: ["m4/r1/on-e1", "m7/r2/on-e1", "m7/r3/on-e2", "m7/r3/on-e4"],
            errors: {
                "invalid data": "stderr, exit code 2",
                "not found": "stderr, exit code 1",
                rejection: "stderr, exit code 1, with its name",
                "technical error": "stderr, exit code 3",
            },
        });
    });

    test("has a call of its own for a point in time, which something outside starts, so it needs no mapping rule", () => {
        expect(cli([ORDER], room).adapters.filter((a) => a.kind === "call of its own")).toEqual([
            { kind: "call of its own", domainEvent: "m7/e5", calls: ["m7/p3/on-e5"], runs: ["m7/r3/on-e5"] },
        ]);
    });

    test("covers the same crossings as a web application", () => {
        const all = crossings([ORDER], room);
        expect(new Set(all.map((c) => c.crossing)).size).toBe(11);
        const covered = ({ adapters, eventBus, projections }: Platform) => ({
            // Without what an archetype says about a crossing, only the crossing is left.
            adapters: adapters.map(({ kind: _, as: __, marks: ___, finishedBeforeProgramEnds: ____, ...rest }) => rest),
            publishes: eventBus.publishes,
            projections,
        });
        const { adapters, publishes, projections } = covered(cli([ORDER], room));
        expect(covered(web([ORDER], room))).toEqual({ adapters, publishes, projections });
        expect(adapters.length + publishes.length + projections.length).toBe(all.length);
    });

    test("never has a Domain Event on stdout", () => {
        const readModels = ["m7/r2", "m7/r3"];
        const { adapters } = cli([ORDER], room);
        const onStdout = adapters.flatMap((a) => ("answersWith" in a ? a.answersWith : "shows" in a ? [a.shows] : []));
        expect(new Set(onStdout)).toEqual(new Set(readModels));
        const ofEvents = adapters.filter((a) => "domainEvent" in a);
        expect(ofEvents.map((a) => a.kind)).toEqual([
            "event subscription adapter",
            "Inbound Event Adapter",
            "call of its own",
            "Outbound Event Adapter",
            "Outbound Event Adapter",
        ]);
        expect(JSON.stringify(ofEvents)).not.toContain("stdout");
    });
});

describe("an Element whose original is in another Model", () => {
    const BOTH = [ORDER, DELIVERY];
    /** The Actor of Delivery issues Place Order and sees the Order Status, both from the order Model. */
    const withActor = (name: string) =>
        changed(DELIVERY, [
            add("actor", "a1", name),
            add("read_model", "r1", "Order Status"),
            refer("r1", ORDER, "r3"),
            link("a1", "c2"),
            link("r1", "a1"),
        ]);

    test("in the export, a Domain Event that triggers a Policy comes from the event bus", () => {
        expect(ofKind("event subscription adapter", BOTH)).toEqual([
            { kind: "event subscription adapter", domainEvent: "m7/e2", calls: ["m7/p1/on-e2"] },
            { kind: "event subscription adapter", domainEvent: "m7/e2", calls: ["m9/p1/on-e1"] },
        ]);
        expect(ofKind("Inbound Event Adapter", BOTH).map((a) => "domainEvent" in a && a.domainEvent)).toEqual([
            "m7/e3",
            "m9/e2",
        ]);
    });

    test("in the export, a Command issued by a Policy is a direct call, so it needs no Platform Element", () => {
        const { adapters } = web(BOTH);
        expect(adapters.filter((a) => "comesFrom" in a)).toEqual([]);
        expect(JSON.stringify(adapters.filter((a) => a.kind === "Gateway"))).not.toContain("/c2");
    });

    test("in the export, a Command or Read Model of an Actor has the one adapter of the original", () => {
        expect(web(BOTH, withActor("Customer"))).toEqual(web(BOTH));
        // Another Actor uses the original too, through an adapter that names them.
        const more = web(BOTH, withActor("Courier")).adapters.filter((a) => "actor" in a && a.actor === "m9/a1");
        expect(more).toEqual([
            {
                kind: "HTTP adapter",
                actor: "m9/a1",
                parses: "m7/c2",
                calls: ["m7/c2/operation"],
                answersWith: ["m7/r3"],
            },
            { kind: "HTTP answer", actor: "m9/a1", shows: "m7/r3" },
        ]);
    });

    /** Delivery with a Component of its own, exported without the order Model. */
    const designed = (room = ROOM) => changed(DELIVERY, [add("component", "k1", "Tour")], room);

    test("outside, a Domain Event that triggers a Policy comes through an Inbound Event Adapter", () => {
        expect(ofKind("Inbound Event Adapter", [DELIVERY], designed())[0]).toEqual({
            kind: "Inbound Event Adapter",
            as: "HTTP endpoint",
            domainEvent: "m9/e1",
            calls: ["m9/p1/on-e1"],
        });
        expect(ofKind("event subscription adapter", [DELIVERY], designed())).toEqual([]);
    });

    test("outside, a Command issued by a Policy goes through a Gateway named after the Model", () => {
        expect(ofKind("Gateway", [DELIVERY], designed())[1]).toEqual({
            kind: "Gateway",
            model: "Order a Pizza",
            outsideThisExport: true,
            operations: ["m9/c2"],
            marks: needed("Order a Pizza"),
        });
    });

    test("outside, a Command or Read Model of an Actor becomes nothing", () => {
        expect(web([DELIVERY], designed(withActor("Customer")))).toEqual(web([DELIVERY], designed()));
    });

    test("becomes nothing once the original was removed", () => {
        const removed = changed(ORDER, [
            { op: "remove_element", id: "e2" },
            { op: "remove_element", id: "c2" },
        ]);
        for (const numbers of [BOTH, [DELIVERY]]) {
            const text = JSON.stringify(web(numbers, designed(removed)));
            for (const gone of ["m7/e2", "m7/c2", "m9/e1", "p1/on-e1", "m9/c2"]) expect(text).not.toContain(gone);
        }
    });
});

describe("what has no crossing", () => {
    test("is a Command that an Actor sends straight to another System", () => {
        const room = changed(ORDER, [
            add("command", "c5", "Pay"),
            add("system", "s2", "Bank"),
            link("a1", "c5"),
            link("c5", "s2"),
            add("domain_event", "e5", "Paid"),
            link("s2", "e5", "c5"),
        ]);
        expect(web([MENU, ORDER], room)).toEqual(web([MENU, ORDER]));
    });

    test("is a Domain Event of which nobody has said where it comes from", () => {
        const room = changed(ORDER, [
            add("domain_event", "e5", "Oven Broken"),
            add("policy", "p3", "Call the Fitter"),
            link("e5", "p3"),
            link("e5", "r3"),
        ]);
        expect(web([MENU, ORDER], room)).toEqual(web([MENU, ORDER]));
    });

    test("is a Command that isn't assigned to a Component yet", () => {
        const model = applyChanges(emptyModel(), [
            add("actor", "a1", "Customer"),
            add("command", "c1", "Order"),
            add("system", "s1", "Shop"),
            { op: "add_element", id: "s", kind: "system", label: "Us", systemUnderDesign: true },
            link("a1", "c1"),
        ]);
        expect(crossings([1, ORDER], [...ROOM, { number: 1, model }])).toEqual(crossings([ORDER]));
    });
});

test("the crossings are the same in whatever order the Models were ticked, and name no archetype", () => {
    expect(crossings([DELIVERY, ORDER, MENU])).toEqual(crossings([MENU, ORDER, DELIVERY]));
    const sorts = new Set(crossings([MENU, ORDER, DELIVERY]).map((c): Crossing["crossing"] => c.crossing));
    expect(sorts.size).toBe(9);
    expect(JSON.stringify(crossings([MENU, ORDER, DELIVERY]))).not.toMatch(/HTTP|stdin|stdout/);
});
