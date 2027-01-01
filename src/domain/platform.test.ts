import { describe, expect, test } from "bun:test";
import { Ajv2020 } from "ajv/dist/2020";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { choose } from "./chosen-models";
import type { GapReason } from "./gaps";
import { applyChanges, type Change, emptyModel } from "./model";
import { DELIVERY, MENU, ORDER, pizzaRoomWithDelivery } from "./pizza-models";
import { type Adapter, type Crossing, crossingsOf, type Platform, platformOf } from "./platform";
import type { RoomModel } from "./references";
import SCHEMA from "./schemas/blueprint/6.json";
import { undecidedIn } from "./undecided";

const ROOM = pizzaRoomWithDelivery();
/** The Room after a later Statement in one of its Models. */
const changed = (number: number, changes: Change[], room = ROOM): RoomModel[] =>
    room.map((m) =>
        m.number === number ? { ...m, model: applyChanges(m.model, changes, { room: { number, models: room } }) } : m,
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
            eventBus: { publishes: ["m7/e2"] },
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
        expect(web([ORDER]).eventBus).toEqual({ publishes: ["m7/e2"] });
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
        // The Shopping Cart belongs to the Component of the same name, and Order Placed comes from another one.
        link("e2", "r2"),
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
            eventBus: { publishes: ["m7/e2"], inTheSameProcess: true },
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
        expect(new Set(all.map((c) => c.crossing)).size).toBe(12);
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
            "event subscription adapter",
            "Inbound Event Adapter",
            "call of its own",
            "Outbound Event Adapter",
            "Outbound Event Adapter",
        ]);
        expect(JSON.stringify(ofEvents)).not.toContain("stdout");
    });
});

describe("a Domain Event of a Component", () => {
    /** What its operation and the event bus publish. Both always say the same. */
    const published = (numbers: number[], room = ROOM) => {
        const { models, platforms } = blueprintOf(choose(numbers, room), ["web application", "CLI"]);
        const services = models
            .flatMap((m) => [...m.ddd.components, ...m.ddd.policies])
            .flatMap((m) => m.application.applicationServices);
        const operations = services.flatMap((s) => s.operations);
        const byOperations = operations.flatMap((o) => ("publishes" in o && o.publishes) || []);
        for (const { eventBus } of platforms) expect(eventBus.publishes.toSorted()).toEqual(byOperations.toSorted());
        return byOperations;
    };

    test("isn't published if it only updates Read Models of its own Component, which happens in the operation", () => {
        expect(published([MENU])).toEqual([]);
        expect(web([MENU]).eventBus).toEqual({ publishes: [] });
        expect(web([MENU]).projections).toEqual(["m4/r1/on-e1"]);
        expect(ofKind("event subscription adapter", [MENU])).toEqual([]);
    });

    test("isn't published if nothing uses it", () => {
        const unused = changed(ORDER, [{ op: "remove_link", from: "e4", to: "r3" }]);
        expect(published([ORDER, DELIVERY], unused)).toEqual(["m7/e2"]);
    });

    test("is published if a Policy reacts to it, also one in another Model of the export", () => {
        const alone = changed(ORDER, [{ op: "remove_link", from: "e2", to: "p1" }]);
        expect(published([ORDER, DELIVERY], alone)).toEqual(["m7/e2"]);
        const without = changed(DELIVERY, [{ op: "remove_link", from: "e1", to: "p1" }], alone);
        expect(published([ORDER, DELIVERY], without)).toEqual([]);
    });

    test("is published if it goes outside: as an Outcome, or because a Model outside refers to it", () => {
        const outcome = changed(ORDER, [{ op: "set_role", id: "e4", role: "outcome" }]);
        expect(published([ORDER], outcome)).toEqual(["m7/e2", "m7/e4"]);
        // Delivery refers to it, and that is its only use.
        const alone = changed(ORDER, [{ op: "remove_link", from: "e2", to: "p1" }]);
        expect(published([ORDER], alone)).toEqual(["m7/e2"]);
    });

    test("is handed over and results from its Command as before, whether it is published or not", () => {
        const [menu] = blueprintOf(choose([MENU], ROOM)).models;
        expect(menu!.ddd.components[0]!.domain.aggregate!.operations[0]).toMatchObject({ handsOver: ["m4/e1"] });
        expect(menu!.eventStorming.domainEvents[0]!.resultsFrom).toBe("m4/c1");
    });

    /** What the crossings of this Read Model become on both archetypes. */
    const updating = (projection: string, numbers: number[], room: RoomModel[]) =>
        [web(numbers, room), cli(numbers, room)].map(({ adapters }) =>
            adapters.filter((a) => "runs" in a && a.runs?.includes(projection)),
        );
    const answers = (command: string, numbers: number[], room: RoomModel[]) =>
        [web(numbers, room), cli(numbers, room)].flatMap(({ adapters }) =>
            adapters.flatMap((a) => ("answersWith" in a && a.parses === command ? [a.answersWith] : [])),
        );

    describe("that updates a Read Model of another Model", () => {
        /** Without its Policies, so that only the Read Model uses Order Placed. The Customer sees it. */
        const room = changed(
            DELIVERY,
            [
                { op: "remove_link", from: "e1", to: "p1" },
                add("component", "k1", "Tour"),
                add("actor", "a1", "Customer"),
                add("read_model", "r1", "Open Deliveries"),
                link("e1", "r1"),
                link("r1", "a1"),
            ],
            changed(ORDER, [{ op: "remove_link", from: "e2", to: "p1" }]),
        );

        test("is published, and an event subscription adapter runs the Projection", () => {
            expect(published([ORDER, DELIVERY], room)).toEqual(["m7/e2"]);
            const adapter = {
                kind: "event subscription adapter",
                domainEvent: "m7/e2",
                calls: [],
                runs: ["m9/r1/on-e1"],
            };
            expect(updating("m9/r1/on-e1", [ORDER, DELIVERY], room)).toEqual([
                [adapter],
                [{ ...adapter, finishedBeforeProgramEnds: true }],
            ]);
            expect(web([ORDER, DELIVERY], room).projections).toContain("m9/r1/on-e1");
        });

        test("isn't in the answer to its Command, but the Actor sees the Read Model on request", () => {
            expect(answers("m7/c2", [ORDER, DELIVERY], room)).toEqual([["m7/r3"], ["m7/r3"]]);
            expect(ofKind("HTTP answer", [ORDER, DELIVERY], room)).toContainEqual({
                kind: "HTTP answer",
                actor: "m9/a1",
                shows: "m9/r1",
            });
        });

        test("comes through an Inbound Event Adapter if only that Model is exported", () => {
            const inbound = {
                kind: "Inbound Event Adapter",
                domainEvent: "m9/e1",
                calls: [],
                runs: ["m9/r1/on-e1"],
            };
            expect(updating("m9/r1/on-e1", [DELIVERY], room)).toEqual([
                [{ ...inbound, as: "HTTP endpoint" }],
                [{ ...inbound, as: "a call that reads stdin" }],
            ]);
        });
    });

    test("has an adapter for its Read Model, but isn't published yet, while no Component has its Command", () => {
        const room = changed(ORDER, [
            { op: "add_element", id: "s", kind: "system", label: "Us", systemUnderDesign: true },
            add("command", "c5", "Rate Pizza"),
            link("c5", "s"),
            add("domain_event", "e5", "Pizza Rated"),
            link("s", "e5", "c5"),
            link("e5", "r3"),
        ]);
        expect(published([ORDER], room)).toEqual(["m7/e2"]);
        expect(updating("m7/r3/on-e5", [ORDER], room)[0]).toEqual([
            { kind: "event subscription adapter", domainEvent: "m7/e5", calls: [], runs: ["m7/r3/on-e5"] },
        ]);
    });

    test("that updates a Read Model of the first of two Components reaches it through the event bus", () => {
        // The Shopping Cart is updated by its own Pizza Added, and by Order Baked of the Component "Order".
        const room = changed(ORDER, [link("e4", "r2"), link("a1", "c4")]);
        expect(published([ORDER, DELIVERY], room)).toEqual(["m7/e2", "m7/e4"]);
        const adapter = { kind: "event subscription adapter", domainEvent: "m7/e4", calls: [], runs: ["m7/r2/on-e4"] };
        expect(updating("m7/r2/on-e4", [ORDER, DELIVERY], room)).toEqual([
            [adapter],
            [{ ...adapter, finishedBeforeProgramEnds: true }],
        ]);
        // Within the first Component everything stays in the transaction and in the answer.
        expect(updating("m7/r2/on-e1", [ORDER, DELIVERY], room)).toEqual([[], []]);
        expect(answers("m7/c1", [ORDER, DELIVERY], room)).toEqual([["m7/r2"], ["m7/r2"]]);
        expect(answers("m7/c4", [ORDER, DELIVERY], room)).toEqual([["m7/r3"], ["m7/r3"]]);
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

describe("the fields of a Command that an Actor supplies", () => {
    const customerId = (id: string, of: string): Change => ({
        op: "add_field",
        id,
        of,
        name: "customer ID",
        type: "id",
        identifies: "Customer",
    });
    const said = (
        actor: string,
        of: string,
        field: string,
        origin: "entered" | "from_actor" | "left_out",
        fromField?: string,
    ): Change => ({ op: "set_actor_origin", actor, of, field, origin, fromField });
    /** What the adapters for this Command say about each Actor, or about the Models outside, on both archetypes. */
    const suppliers = (command: string, numbers: number[], room: RoomModel[]) => {
        const [onWeb, onCli] = [web(numbers, room), cli(numbers, room)].map(({ adapters }) =>
            adapters.flatMap((a) =>
                "parses" in a && a.parses === command
                    ? [
                          {
                              by: "actor" in a ? a.actor : a.comesFrom,
                              ...("origins" in a && { origins: a.origins }),
                              ...("leavesOut" in a && { leavesOut: a.leavesOut }),
                          },
                      ]
                    : [],
            ),
        );
        expect(onCli).toEqual(onWeb);
        return onWeb;
    };
    const fromCustomer = { field: "customer ID", from: "m7/a1", fromField: "customer ID" };
    const KNOWN = changed(ORDER, [
        customerId("known", "a1"),
        customerId("ordered-by", "c2"),
        add("actor", "a2", "Support Agent"),
        add("actor", "a3", "Visitor"),
        link("a2", "c2"),
        link("a3", "c2"),
        said("a2", "c2", "ordered-by", "entered"),
        said("a3", "c2", "ordered-by", "left_out"),
        {
            op: "change_field",
            id: "ordered-by",
            name: "customer ID",
            type: "id",
            identifies: "Customer",
            optional: true,
        },
    ]);

    test("differ between the adapters of one Command, and a Policy outside supplies them all", () => {
        expect(suppliers("m7/c2", [ORDER], KNOWN)).toEqual([
            { by: "m7/a1", origins: [fromCustomer] },
            { by: "m7/a2" },
            { by: "m7/a3", leavesOut: ["customer ID"] },
            { by: DELIVERY_OUTSIDE },
        ]);
    });

    test("leave a Policy that issues the Command as it is", () => {
        const policy = (room: RoomModel[]) =>
            JSON.stringify(web([ORDER, DELIVERY], room).adapters.filter((a) => !("actor" in a)));
        expect(policy(KNOWN)).toBe(policy(ROOM));
    });

    test("may have another name at the Actor, and then only that one comes from them", () => {
        const room = changed(ORDER, [
            customerId("known", "a1"),
            add("command", "c5", "Transfer Points"),
            link("a1", "c5"),
            link("c5", "k2"),
            { ...customerId("sender", "c5"), name: "sender ID" } as Change,
            { ...customerId("recipient", "c5"), name: "recipient ID" } as Change,
            said("a1", "c5", "sender", "from_actor", "customer ID"),
            said("a1", "c5", "recipient", "entered"),
        ]);
        expect(suppliers("m7/c5", [ORDER], room)).toEqual([
            { by: "m7/a1", origins: [{ ...fromCustomer, field: "sender ID" }] },
        ]);
    });

    test("are marked while Dictastorm asks about them, and so is a required one that the Actor leaves out", () => {
        const marked = (reason: GapReason) => ({ field: "customer ID", marks: [{ mark: "gap" as const, reason }] });
        const room = changed(ORDER, [
            customerId("known", "a1"),
            customerId("ordered-by", "c2"),
            add("actor", "a2", "Support Agent"),
            add("actor", "a3", "Visitor"),
            link("a2", "c2"),
            link("a3", "c2"),
            said("a3", "c2", "ordered-by", "left_out"),
        ]);
        expect(suppliers("m7/c2", [ORDER], room)).toEqual([
            { by: "m7/a1", origins: [fromCustomer] },
            { by: "m7/a2", origins: [marked("origin unknown")] },
            { by: "m7/a3", origins: [marked("required, but left out")], leavesOut: ["customer ID"] },
            { by: DELIVERY_OUTSIDE },
        ]);
        const { chosen } = choose([ORDER], room);
        const reasons = undecidedIn(chosen[0]!.model).gaps.map((g) => g.reason);
        expect(reasons).toContain("origin unknown");
        expect(reasons).toContain("required, but left out");
        const validate = new Ajv2020({ allErrors: true }).compile(SCHEMA);
        expect(validate(blueprintOf(choose([ORDER], room)))).toBe(true);
    });

    test("are those that the Actor supplies in any Model of the export, and what is dictated wins", () => {
        const described = changed(ORDER, [customerId("ordered-by", "c2")]);
        const elsewhere = (...changes: Change[]) =>
            changed(
                DELIVERY,
                [add("actor", "a1", "Customer"), customerId("known", "a1"), link("a1", "c2"), ...changes],
                described,
            );
        expect(suppliers("m7/c2", [ORDER, DELIVERY], elsewhere())).toEqual([{ by: "m7/a1", origins: [fromCustomer] }]);
        const entered = elsewhere(said("a1", "c2", "customer ID", "entered"));
        expect(suppliers("m7/c2", [ORDER, DELIVERY], entered)).toEqual([{ by: "m7/a1" }]);
    });

    describe("if two Models of the export differ", () => {
        const optional: Change = {
            op: "change_field",
            id: "ordered-by",
            name: "customer ID",
            type: "id",
            identifies: "Customer",
            optional: true,
        };
        /** The Support Agent issues Place Order in both Models, and the Customer has the customer ID. */
        const both = (inOrder: Change[], inDelivery: Change[]): RoomModel[] =>
            changed(
                DELIVERY,
                [
                    add("actor", "a1", "Customer"),
                    add("actor", "a2", "Support Agent"),
                    link("a1", "c2"),
                    link("a2", "c2"),
                    ...inDelivery,
                ],
                changed(ORDER, [
                    customerId("known", "a1"),
                    customerId("ordered-by", "c2"),
                    add("actor", "a2", "Support Agent"),
                    link("a2", "c2"),
                    ...inOrder,
                ]),
            );
        const agent = (room: RoomModel[]) =>
            suppliers("m7/c2", [ORDER, DELIVERY], room)!.find(({ by }) => by === "m7/a2");
        const inOrder = (origin: "entered" | "from_actor" | "left_out", fromField?: string) =>
            said("a2", "c2", "ordered-by", origin, fromField);
        const inDelivery = (origin: "entered" | "from_actor" | "left_out", fromField?: string) =>
            said("a2", "c2", "customer ID", origin, fromField);
        const marked = (...reasons: GapReason[]) => ({
            by: "m7/a2",
            origins: [{ field: "customer ID", marks: reasons.map((reason) => ({ mark: "gap" as const, reason })) }],
        });

        test("an open question wins over what is dictated in the other one", () => {
            expect(agent(both([inOrder("entered")], []))).toEqual(marked("origin unknown"));
            expect(agent(both([], [inDelivery("entered")]))).toEqual(marked("origin unknown"));
            expect(agent(both([inOrder("entered")], [inDelivery("entered")]))).toEqual({ by: "m7/a2" });
        });

        test("two contradicting decisions make the origin unknown, in whatever order the Models are", () => {
            expect(agent(both([optional, inOrder("entered")], [inDelivery("left_out")]))).toEqual(
                marked("origin unknown"),
            );
            expect(agent(both([optional, inOrder("left_out")], [inDelivery("entered")]))).toEqual(
                marked("origin unknown"),
            );
            const agentId = (name: string) => ({ ...customerId(name, "a2"), name }) as Change;
            const known = [agentId("agent ID"), agentId("employee ID")];
            expect(
                agent(both([...known, inOrder("from_actor", "agent ID")], [inDelivery("from_actor", "employee ID")])),
            ).toEqual(marked("origin unknown"));
        });

        test("that one leaves out a required field is always marked", () => {
            const contradiction = marked("origin unknown", "required, but left out");
            expect(agent(both([inOrder("entered")], [inDelivery("left_out")]))).toEqual(contradiction);
            expect(agent(both([inOrder("left_out")], [inDelivery("entered")]))).toEqual(contradiction);
            expect(agent(both([inOrder("left_out")], [inDelivery("left_out")]))).toEqual({
                ...marked("required, but left out"),
                leavesOut: ["customer ID"],
            });
        });
    });

    describe("if another Model says what the Actor is known by", () => {
        /** Place Order carries the customer ID, and only Models outside the export describe the Customer. */
        const outside = (...types: ("id" | "text")[]): RoomModel[] => [
            ...changed(ORDER, [customerId("ordered-by", "c2")]),
            ...types.map(
                (type, i): RoomModel => ({
                    number: 20 + i,
                    boundedContext: { number: 5, name: "Marketing" },
                    model: applyChanges(emptyModel(), [
                        { op: "set_title", title: `Newsletter ${i + 1}` },
                        add("actor", "x", "customer"),
                        type === "id"
                            ? customerId("k", "x")
                            : { op: "add_field", id: "k", of: "x", name: "customer ID", type },
                    ]),
                }),
            ),
        ];
        const exported = (room: RoomModel[]) => blueprintOf(choose([ORDER], room));
        const customer = (room: RoomModel[]) => exported(room).models[0]!.eventStorming.actors[0]!;
        const gap = (reason: GapReason) => ({ marks: [{ mark: "gap" as const, reason }] });

        test("come from the Actor, who has the field also in an export without that Model", () => {
            const room = outside("id");
            expect(suppliers("m7/c2", [ORDER], room)![0]).toEqual({ by: "m7/a1", origins: [fromCustomer] });
            expect(customer(room).fields).toEqual([{ name: "customer ID", type: "ID", identifies: "Customer" }]);
            const off = room.map((m) => (m.number === 20 ? { ...m, takenOff: true } : m));
            expect(suppliers("m7/c2", [ORDER], off)![0]).toEqual({ by: "m7/a1" });
            expect(customer(off)).not.toHaveProperty("fields");
        });

        test("are unknown while two Models say two different types, and a strict Blueprint would stop", () => {
            const room = outside("id", "text");
            expect(suppliers("m7/c2", [ORDER], room)![0]).toEqual({
                by: "m7/a1",
                origins: [{ field: "customer ID", ...gap("origin unknown") }],
            });
            expect(customer(room).fields).toEqual([
                { name: "customer ID", type: "ID", identifies: "Customer", ...gap("two different types") },
                { name: "customer ID", type: "text", ...gap("two different types") },
            ]);
            const [order] = choose([ORDER], room).chosen;
            expect(undecidedIn(order!.model, (n) => n === ORDER).gaps.map((g) => g.reason)).toContain(
                "two different types",
            );
            const validate = new Ajv2020({ allErrors: true }).compile(SCHEMA);
            expect(validate(exported(room))).toBe(true);
        });
    });
});

describe("the inputs of a Lookup that an Actor supplies", () => {
    const customerId = (id: string, of: string): Change => ({
        op: "add_field",
        id,
        of,
        ...(of === "r9" && { part: "inputs" as const }),
        name: "customer ID",
        type: "id",
        identifies: "Customer",
    });
    /** The Customer, the Support Agent and the Visitor see My Orders, which Place Order updates. */
    const room = changed(ORDER, [
        customerId("known", "a1"),
        add("read_model", "r9", "My Orders"),
        link("e2", "r9"),
        customerId("whose", "r9"),
        add("actor", "a2", "Support Agent"),
        add("actor", "a3", "Visitor"),
        add("actor", "a4", "Auditor"),
        ...["a1", "a2", "a3", "a4"].map((actor) => link("r9", actor)),
        { op: "set_actor_origin", actor: "a2", of: "r9", field: "whose", origin: "entered" },
        { op: "set_actor_origin", actor: "a3", of: "r9", field: "whose", origin: "left_out" },
    ]);
    const showing = (readModel: string, adapters: Adapter[]) =>
        adapters.flatMap(({ kind: _, ...a }) => ("shows" in a && a.shows === readModel ? [a] : []));
    const marked = (reason: GapReason) => [{ field: "customer ID", marks: [{ mark: "gap" as const, reason }] }];
    const fromCustomer = { field: "customer ID", from: "m7/a1", fromField: "customer ID" };

    test("stand at the adapter of each Actor, on both archetypes", () => {
        const expected = [
            { actor: "m7/a1", shows: "m7/r9", origins: [fromCustomer] },
            { actor: "m7/a2", shows: "m7/r9" },
            {
                actor: "m7/a3",
                shows: "m7/r9",
                origins: marked("required, but left out"),
                leavesOut: ["customer ID"],
            },
            { actor: "m7/a4", shows: "m7/r9", origins: marked("origin unknown") },
        ];
        for (const platform of [web([ORDER], room), cli([ORDER], room)]) {
            expect(showing("m7/r9", platform.adapters)).toEqual(expected as never);
        }
        const validate = new Ajv2020({ allErrors: true }).compile(SCHEMA);
        validate(blueprintOf(choose([ORDER], room)));
        expect(validate.errors ?? []).toEqual([]);
    });

    test("have such an adapter also for each Read Model in the answer to a Command", () => {
        const issuing = web([ORDER], room).adapters.flatMap((a) =>
            "answersWith" in a && a.answersWith.includes("m7/r9") ? [a] : [],
        );
        expect(issuing.map((a) => a.actor)).toEqual(["m7/a1"]);
        // `about` says to go by that one, so the answer needs no list of its own.
        expect(showing("m7/r9", web([ORDER], room).adapters)[0]).toMatchObject({
            actor: "m7/a1",
            origins: [fromCustomer],
        });
        const { about } = blueprintOf(choose([ORDER], room));
        expect(about).toContain("the adapter with 'shows' for the same Actor and Read Model");
    });

    test("are those of the original, if the Actor sees it in another Model of the export", () => {
        const elsewhere = changed(
            DELIVERY,
            [
                add("actor", "a7", "Clerk"),
                { ...customerId("clerk", "a7") },
                add("read_model", "r7", "My Orders"),
                link("r7", "a7"),
                { op: "set_reference", id: "r7", model: ORDER, original: "r9" },
            ],
            room,
        );
        expect(showing("m7/r9", web([ORDER, DELIVERY], elsewhere).adapters).at(-1)).toEqual({
            actor: "m9/a7",
            shows: "m7/r9",
            origins: [{ ...fromCustomer, from: "m9/a7" }],
        } as never);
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
        expect(crossings([1, ORDER], [...ROOM, { number: 1, boundedContext: DEFAULT_CONTEXT, model }])).toEqual(
            crossings([ORDER]),
        );
    });
});

test("the crossings are the same in whatever order the Models were ticked, and name no archetype", () => {
    expect(crossings([DELIVERY, ORDER, MENU])).toEqual(crossings([MENU, ORDER, DELIVERY]));
    const sorts = new Set(crossings([MENU, ORDER, DELIVERY]).map((c): Crossing["crossing"] => c.crossing));
    expect(sorts.size).toBe(9);
    expect(JSON.stringify(crossings([MENU, ORDER, DELIVERY]))).not.toMatch(/HTTP|stdin|stdout/);
});

describe("a Read Model that a second Component starts to update", () => {
    const handled = (command: string, event: string, component: string): Change[] => [
        add("command", command, command),
        add("domain_event", event, event),
        link(command, component),
        link(component, event, command),
    ];
    const owners = applyChanges(emptyModel(), [
        add("actor", "administrator", "Administrator"),
        add("component", "agent", "Agent"),
        add("component", "user", "User"),
        ...handled("register-agent", "agent-registered", "agent"),
        ...handled("register-owner", "owner-registered", "user"),
        add("read_model", "registered-owners", "Registered Owners"),
        link("administrator", "register-owner"),
        link("owner-registered", "registered-owners"),
        link("registered-owners", "administrator"),
    ]);
    const adapters = (changes: Change[]) =>
        web([1], [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: applyChanges(owners, changes) }]).adapters;

    test("still answers the Command of the first one, although the second one stands before it in the Model", () => {
        const both = adapters([link("agent-registered", "registered-owners")]);
        expect(both).toContainEqual(
            expect.objectContaining({ parses: "m1/register-owner", answersWith: ["m1/registered-owners"] }),
        );
        expect(both.filter((a) => a.kind === "event subscription adapter")).toEqual([
            {
                kind: "event subscription adapter",
                domainEvent: "m1/agent-registered",
                calls: [],
                runs: ["m1/registered-owners/on-agent-registered"],
            },
        ]);
    });
});
