import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { choose } from "./chosen-models";
import { gapsOf } from "./gaps";

import { applyChanges, type Change, emptyModel, type Model } from "./model";
import type { RoomModel } from "./references";
import SCHEMA from "./schemas/blueprint/4.json";
import { undecidedIn, undecidedPlaces } from "./undecided";
import { diagramPuml, insideDiagram } from "./views";

type AddField = Extract<Change, { op: "add_field" }>;
const element = (kind: Extract<Change, { op: "add_element" }>["kind"], id: string, label: string): Change => ({
    op: "add_element",
    id,
    kind,
    label,
});
const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });
const field = (of: string, name: string, more: Partial<AddField> = {}): Change => ({
    op: "add_field",
    id: `${of}-${name}`,
    of,
    name,
    type: "text",
    ...more,
});
const without = (id: string): Change => ({ op: "set_carries_no_data", id, carriesNoData: true });

/** Whenever a parcel is lost, the Policy issues Search Parcel, which our Component handles. */
const SEARCH: Change[] = [
    element("domain_event", "lost", "Parcel Lost"),
    element("policy", "always", "Search Every Lost Parcel"),
    element("command", "search", "Search Parcel"),
    element("component", "desk", "Search Desk"),
    element("read_model", "depots", "Depots"),
    { op: "set_event_origin", domainEvent: "lost", origin: "outside" },
    { op: "set_only_one", id: "depots", onlyOne: true },
    without("depots"),
    link("lost", "always"),
    link("always", "search"),
    link("search", "desk"),
    field("lost", "address"),
    field("search", "address"),
    { op: "set_keeps_data", id: "desk", keepsData: false },
];
const model = (...changes: Change[]) => applyChanges(emptyModel(), [...SEARCH, ...changes]);
const gaps = (m: Model) => gapsOf(m).map((g) => `${g.element}: ${g.field}: ${g.reason}`);
const DEPOT = field("search", "depot");
const UNKNOWN = "always/on-lost: search-depot: origin unknown";
const origin = (from: string | null, more: Partial<Extract<Change, { op: "set_field_origin" }>> = {}): Change => ({
    op: "set_field_origin",
    of: "always",
    on: "lost",
    field: "search-depot",
    from,
    ...more,
});

describe("a field of a Command that a Policy issues", () => {
    test("is a Gap if it comes from nowhere", () => {
        expect(gaps(model())).toEqual([]);
        expect(gaps(model(DEPOT))).toEqual([UNKNOWN]);
        expect(undecidedPlaces(model(DEPOT), undecidedIn(model(DEPOT)))).toEqual([
            {
                kind: "gap",
                where: "Policy “Search Every Lost Parcel”, Command “Search Parcel”, field “depot”",
                reason: "origin unknown",
            },
        ]);
    });

    test("comes from the Domain Event, also from inside a group, or from what the Policy reads", () => {
        const route = field("lost", "route", { type: "group", list: true });
        expect(gaps(model(DEPOT, route, field("lost", "depot", { parent: "lost-route" })))).toEqual([]);
        const reads: Change = { op: "add_read", of: "always", on: "lost", readModel: "depots" };
        const shows = { ...field("depots", "depot"), id: "shown" } as Change;
        const produced = [link("lost", "depots"), field("lost", "depot")];
        expect(gaps(model(DEPOT, shows, reads)).filter((g) => g.startsWith("always"))).toEqual([]);
        expect(gaps(model(DEPOT, ...produced))).toEqual([]);
        expect(gaps(model(DEPOT, field("lost", "depot", { type: "whole_number" })))).toEqual([UNKNOWN]);
    });

    test("needs no origin if it is optional, or while something else is the Gap", () => {
        expect(gaps(model(field("search", "depot", { optional: true })))).toEqual([]);
        expect(gaps(model(field("search", "depot", { type: undefined })))).toEqual([
            "search: search-depot: type undecided",
        ]);
        const undescribed = model(DEPOT, { op: "remove_field", id: "lost-address" }, {
            op: "set_carries_no_data",
            id: "lost",
            carriesNoData: false,
        } as Change);
        expect(gaps(undescribed)).toEqual(["lost: undefined: no fields described"]);
    });

    test("needs only one of several Domain Events, because nothing says which Command follows which", () => {
        const found = [
            element("domain_event", "found", "Depot Found"),
            { op: "set_event_origin", domainEvent: "found", origin: "outside" } as Change,
            link("found", "always"),
        ];
        expect(gaps(model(DEPOT, ...found, field("found", "depot")))).toEqual([]);
        expect(gaps(model(DEPOT, ...found, without("found")))).toEqual([UNKNOWN]);
    });

    test("is no Gap of a Model without a Component, unless it is exported with one that has one", () => {
        const isAboutDesk = (c: Change) => Object.values(c).includes("desk");
        const processLevel = applyChanges(emptyModel(), [...SEARCH.filter((c) => !isAboutDesk(c)), DEPOT]);
        expect(gaps(processLevel).filter((g) => g.startsWith("always"))).toEqual([]);
        const room = [
            { number: 1, boundedContext: DEFAULT_CONTEXT, model: model() },
            { number: 2, boundedContext: DEFAULT_CONTEXT, model: processLevel },
        ];
        const file = blueprintOf(choose([1, 2], room));
        expect(JSON.stringify(file.models[1]!.ddd)).toContain("origin unknown");
        const { gaps: counted } = undecidedIn(processLevel, () => true, true);
        expect(counted.map((g) => g.element)).toContain("always/on-lost");
    });
});

describe("the origin of a field of a Command that a Policy issues", () => {
    test("is the Domain Event, a Read Model, or the Policy, which works it out", () => {
        const from = (...changes: Change[]) => model(DEPOT, ...changes).ddd?.origins;
        const place = { of: "always", on: "lost", field: "search-depot" };
        expect(from(origin("lost", { fromField: "address" }))).toEqual([
            { ...place, from: "lost", fromField: "lost-address" },
        ]);
        expect(from(origin("depots"))).toEqual([{ ...place, from: "depots" }]);
        expect(from(origin("always"))).toEqual([{ ...place, from: "always" }]);
        for (const source of ["lost", "depots", "always"]) expect(gaps(model(DEPOT, origin(source)))).toEqual([]);
        expect(gaps(applyChanges(model(DEPOT, origin("always")), [origin(null)]))).toEqual([UNKNOWN]);
    });

    test("can't be anything else", () => {
        expect(() => model(DEPOT, origin("desk"))).toThrow('"depot" can\'t come from "desk"');
        expect(() => model(DEPOT, origin("lost", { on: null }))).toThrow('put the ID of one into "on"');
        expect(() => model(DEPOT, origin("lost", { field: "lost-address" }))).toThrow(
            "no outermost field of a Command",
        );
    });

    test("goes without a word when the Policy no longer issues the Command", () => {
        const closed = model(DEPOT, origin("always"));
        const unlinked = applyChanges(closed, [{ op: "remove_link", from: "always", to: "search" }]);
        expect(unlinked.ddd?.origins).toBeUndefined();
    });

    test("may be that of a Command with its original in another Model, whose field is named", () => {
        const desk = applyChanges(emptyModel(), [
            { op: "set_title", title: "Desk" },
            element("command", "s", "Search Parcel"),
            element("component", "k", "Search Desk"),
            link("s", "k"),
            { op: "set_keeps_data", id: "k", keepsData: false },
            field("s", "depot"),
        ]);
        const others: RoomModel[] = [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: desk }];
        const room = { number: 2, models: others };
        const lost = applyChanges(
            emptyModel(),
            [
                element("domain_event", "lost", "Parcel Lost"),
                element("policy", "always", "Search Every Lost Parcel"),
                element("command", "search", "Search Parcel"),
                { op: "set_event_origin", domainEvent: "lost", origin: "outside" },
                { op: "set_reference", id: "search", model: 1, original: "s" },
                link("lost", "always"),
                link("always", "search"),
                without("lost"),
            ],
            { room },
        );
        const undecided = (model: Model) => {
            const both = choose([1, 2], [...others, { number: 2, boundedContext: DEFAULT_CONTEXT, model }]);
            return undecidedPlaces(
                both.chosen[1]!.model,
                undecidedIn(both.chosen[1]!.model, () => true, true),
            );
        };
        expect(undecided(lost)).toHaveLength(1);
        const closed = applyChanges(lost, [origin("always", { field: "depot" })], { room });
        expect(closed.ddd?.origins).toEqual([{ of: "always", on: "lost", field: "s-depot", from: "always" }]);
        expect(undecided(closed)).toEqual([]);
        const later = applyChanges(closed, [{ op: "rename_element", id: "lost", label: "Parcel Gone" }], { room });
        expect(later.ddd?.origins).toEqual(closed.ddd?.origins);
        const open = applyChanges(closed, [origin(null, { field: "depot" })], { room });
        expect(open.ddd?.origins).toBeUndefined();

        const own = applyChanges(closed, [{ op: "end_reference", id: "search" }], { room });
        expect(own.ddd?.origins).toMatchObject([{ field: "search.s-depot", from: "always" }]);
        const again = applyChanges(own, [{ op: "set_reference", id: "search", model: 1, original: "s" }], { room });
        expect(again.ddd?.origins).toEqual(closed.ddd?.origins);
    });
});

describe("inside the Policy", () => {
    const inside = (m: Model) => diagramPuml({ model: m, statements: [] }, insideDiagram("always"));

    test("the unknown origin is red, and a dictated one is named", () => {
        expect(inside(model(DEPOT))).toContain("<color:#B00020>depot of Search Parcel: origin unknown</color>");
        expect(inside(model(DEPOT, origin("always")))).toContain("works out depot");
        expect(inside(model(DEPOT, origin("depots")))).toContain("takes depot from Depots");
    });
});

describe("the Policy's operation in the Blueprint", () => {
    const validate = new Ajv2020().compile(SCHEMA);
    const operation = (m: Model) => {
        const file = blueprintOf(choose([1], [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: m }]));
        expect(validate(file) || validate.errors).toBe(true);
        const policy = file.models[0]!.ddd.policies.find((x) => x.from === "m1/always")!;
        return policy.application.applicationServices[0]!.operations[0] as { origins?: unknown; reads?: unknown };
    };

    test("says where the fields of its Commands come from", () => {
        const known = { field: "depot", of: "m1/search" };
        expect(operation(model(DEPOT)).origins).toEqual([
            { ...known, marks: [{ mark: "gap", reason: "origin unknown" }] },
        ]);
        expect(operation(model(DEPOT, origin("always"))).origins).toEqual([{ ...known, from: "m1/always/on-lost" }]);
        const read = operation(model(DEPOT, origin("depots")));
        expect(read).toMatchObject({ origins: [{ ...known, from: "m1/depots" }], reads: ["m1/depots"] });
        expect(operation(model()).origins).toBeUndefined();
    });
});
