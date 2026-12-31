// The inside of a Component, Policy or System as a self-contained PlantUML class diagram (#67): its
// application and domain part from the DDD Layer, with its Commands on the left and its Domain Events on the right. The
// output depends only on the Model and the Statements, so the same input always gives the same text.

import type { BusinessRule, Dictated } from "./business-rules";
import { commandOperationId, isLinked, shownFields, shownLookup, withHeld } from "./ddd";
import { eventOriginInWords } from "./event-origins";
import type { KnownImpliedField } from "./event-sourcing";
import { allFields, type Field, type IdReference, modelFrom, ownPart, typeInWords } from "./fields";
import {
    type Gap,
    gapId,
    gapsHere,
    gapsInFields,
    gapsInLookup,
    gapsInMissing,
    gapsInOperation,
    gapsInReplay,
    gapsInRules,
    gapsShown,
} from "./gaps";
import { KIND_COLORS, oneLine, RED, wrap } from "./generator";
import {
    type Aggregate,
    type ApplicationService,
    type DictatedElement,
    type Inside,
    insideOfElement,
    type OtherService,
    type OwnAggregateOperation,
    type OwnOperation,
    type ServiceOperation,
} from "./insides";
import { type MissingInputs, missingInputs } from "./lookup-inputs";
import type { Element, ElementKind, Model } from "./model";
import { dictatedCreation, type KnownOrigin, type Origins, originInWords, otherReads, returnedNames } from "./origins";
import { projectionsOf } from "./read-models";
import { isWithheld, modelName, placeOfId, placeOfOriginal, whyWithheld } from "./references";
import { idInWhole, idWhereShown, otherPlace, type WholeComponent, wholeOf } from "./whole-components";
import { enumerated, kindName, reactionName } from "./words";

/** The kinds that a Modeler can step inside. */
export const KINDS_WITH_INSIDE: readonly ElementKind[] = ["component", "policy", "system"];
export const hasInside = (kind: ElementKind) => KINDS_WITH_INSIDE.includes(kind);

/** What the diagram of the inside of an Element shows. */
interface Drawn {
    /** The Event Storming Elements around the package, from left to right. */
    around: Element[];
    /** A System has none: nobody designs its inside here. */
    inside?: Inside;
    /** From and to: an Element, or an Application Service inside. */
    arrows: [from: Element | ApplicationService, to: Element | ApplicationService][];
}

function drawnOf(model: Model, element: Element): Drawn {
    const inside = insideOfElement(model, element);
    if (!inside) return drawnOfSystem(model, element);
    const { services } = inside.application;
    // A Policy's Commands are read from the Model, because it may issue them before it reacts to anything.
    const issued = model.elements.filter(
        (e) => element.kind === "policy" && e.kind === "command" && isLinked(model, element.id, e.id),
    );
    const served = services.map((service, i) => ({
        service,
        inputs: service.operations.map((o) => o.input),
        results: [
            ...service.operations.flatMap((o) => o.resultingEvents ?? []),
            // The first one reacts to the Domain Events, or is the only one there is before that.
            ...(i === 0 ? issued : []),
        ],
    }));
    const inputs = served.flatMap((s) => s.inputs);
    const results = served.flatMap((s) => s.results);
    const { readModels } = inside.application;
    return {
        around: [...inputs, ...results, ...readModels],
        inside,
        arrows: [
            ...served.flatMap((s) => s.inputs.map((input): Drawn["arrows"][number] => [input, s.service])),
            ...served.flatMap((s) => s.results.map((result): Drawn["arrows"][number] => [s.service, result])),
            ...results.flatMap((event) =>
                readModels
                    .filter((r) => isLinked(model, event.id, r.id))
                    .map((r): Drawn["arrows"][number] => [event, r]),
            ),
        ],
    };
}

/** Only what goes into the System and comes out of it. */
function drawnOfSystem(model: Model, system: Element): Drawn {
    const commands = model.elements.filter((e) => e.kind === "command" && e.handledBy === system.id);
    const arrows = commands.flatMap((command) =>
        model.elements
            .filter((e) => e.kind === "domain_event" && e.resultsFrom === command.id)
            .map((event): [Element, Element] => [command, event]),
    );
    return { around: [...commands, ...arrows.map(([, event]) => event)], arrows };
}

/** How many a field holds, beside the arrow to it. */
const howMany = ({ list, optional }: Field) => (list ? "*" : optional ? "0..1" : "1");

/** What the inside of an Element shows, and the Model to look it up in. */
export interface ShownInside {
    /** The Model itself or, for a Component that several Models describe, the one put together from them. */
    model: Model;
    /** The Commands, Domain Events and Read Models around the inside, with their IDs in that Model. */
    around: Element[];
    /** A System has none. */
    inside?: Inside;
}

export function shownInside(model: Model, element: Element): ShownInside {
    const { model: its, component } = wholeOf(model, element);
    const { around, inside } = drawnOf(its, component);
    return { model: its, around, ...(inside && { inside }) };
}

/**
 * The Commands, Domain Events and Read Models that the inside of the Element shows. Those of another Model have the number
 * of that Model in front of their ID.
 */
export function insideElements(model: Model, element: Element): Element[] {
    return shownInside(model, element).around.map((e) =>
        element.whole ? { ...e, id: idWhereShown(element.whole, e.id) } : e,
    );
}

/** The dictated DDD Elements that the inside of the Element shows. New sorts go to the end, so that the others keep their aliases. */
const dictatedIn = (inside: Inside | undefined): { id: string; fields?: Field[] }[] =>
    inside
        ? [
              ...inside.domain.entities,
              ...inside.domain.valueObjects,
              ...inside.application.services.filter((s) => !s.from),
              ...inside.undecidedServices,
              ...inside.domain.services,
              ...inside.domain.factories,
          ]
        : [];

/** The alias drawn inside the Element for the ID of each Element it shows, on both Layers: one each. */
export function insidePumlAliases(model: Model, element: Element): Record<string, string[]> {
    const { whole } = element;
    const { model: its, component } = wholeOf(model, element);
    return Object.fromEntries([
        ...insideElements(model, element).map((e, i) => [e.id, [aliasAt(i)]]),
        ...dictatedIn(insideOfElement(its, component)).map((d, i) => [
            whole ? idWhereShown(whole, d.id) : d.id,
            [dictatedAliasAt(i)],
        ]),
    ]);
}

/** Counted in this diagram only, so that a change elsewhere in the Model leaves its `.puml` as it is. */
const aliasAt = (index: number) => `e${index + 1}`;
const dictatedAliasAt = (index: number) => `d${index + 1}`;

/**
 * With `gapsAsLinks`, each red text is a link to its Gap (`gapId`), so that the page knows what a click means. Only
 * the drawing on the page has them: elsewhere they would lead nowhere.
 */
export function generateInsidePuml(
    model: Model,
    element: Element,
    statements: string[],
    { gapsAsLinks = false } = {},
): string {
    const { whole } = element;
    const { model: its, component } = wholeOf(model, element);
    const puml = insidePuml(its, component, statements, gapsAsLinks ? [...STYLE, ...LINK_STYLE] : STYLE, whole);
    if (!gapsAsLinks) return puml.replace(GAP_LINK, (_, _id, text) => red(text));
    return whole ? puml.replace(GAP_LINK, gapsLinkedHere(model, whole)) : puml;
}

/** Gives each link the ID that its Gap has in the Model shown. A Gap of another Model can't be closed here, so it is only red. */
function gapsLinkedHere(model: Model, whole: WholeComponent): (link: string, id: string, text: string) => string {
    const here = new Map(
        gapsHere(model).map((gap) => {
            const { element, field } = gap;
            const there = {
                ...gap,
                element: idInWhole(whole, element),
                ...(field !== undefined && { field: idInWhole(whole, field) }),
            };
            return [gapId(there), gapId(gap)];
        }),
    );
    return (link, id, text) => {
        const own = here.get(id);
        return own === undefined ? red(text) : link.replace(id, () => own);
    };
}

/** If several Models describe the Component, the `model` is the one put together in `whole`. */
function insidePuml(
    model: Model,
    element: Element,
    statements: string[],
    style: string[],
    whole?: WholeComponent,
): string {
    const { around, inside, arrows } = drawnOf(model, element);
    const dictated = dictatedIn(inside);
    const isDrawn = (id: string) => dictated.some((d) => d.id === id);
    const dictatedAlias = (id: string) => dictatedAliasAt(dictated.findIndex((d) => d.id === id));
    const serviceAlias = ({ from, id }: ApplicationService) => (from ? "service" : dictatedAlias(id));
    /** What a field holds has a box of its own here, so it is only named, or it is written inside the field. */
    const fieldsOf = (owner: Pick<Element, "fields" | "original">) => {
        const fields = shownFields(model, owner, isDrawn);
        return whole && fields ? withPlaces(fields, whole) : fields;
    };
    const placeLines = (id: string) => {
        const place = whole && otherPlace(whole, id);
        return place ? lines(`↗ ${modelName(place.model, place.title)}`).map(gray) : [];
    };
    const alias = (e: Element | ApplicationService) => ("kind" in e ? aliasAt(around.indexOf(e)) : serviceAlias(e));
    return [
        "@startuml",
        ...statements.map((s) => `' ${oneLine(s)}`),
        ...style,
        "",
        ...around.flatMap((e) =>
            stickyBox(
                e,
                alias(e),
                fieldsOf(e),
                gapsShown(model, e, fieldsOf(e)),
                detailLines(model, e, whole),
                placeLines(e.id),
            ),
        ),
        ...(inside
            ? insideLines(inside, fieldsOf, dictatedAlias, gapsInReplay(model, element), placeLines(element.id))
            : []),
        "",
        ...(inside?.domain.aggregate
            ? inside.application.services.map((service) => `${serviceAlias(service)} ..> aggregate`)
            : []),
        ...(inside?.domain.repository ? ["repository ..> aggregate"] : []),
        ...holdingArrows("aggregate", inside?.domain.aggregate),
        ...dictated.flatMap((d) => holdingArrows(dictatedAlias(d.id), d)),
        ...(inside?.domain.factories ?? []).map(
            ({ id, creates }) => `${dictatedAlias(id)} ..> ${isDrawn(creates) ? dictatedAlias(creates) : "aggregate"}`,
        ),
        ...arrows.map(([from, to]) => `${alias(from)} --> ${alias(to)}`),
        "@enduml",
    ].join("\n");

    /** One from the box to each Entity and Value Object its fields hold that has a box here. */
    function holdingArrows(from: string, owner: { fields?: Field[] } | undefined): string[] {
        const held = allFields((owner && fieldsOf(owner)) ?? []).filter((f) => f.held && isDrawn(f.held.id));
        return [...new Set(held.map((f) => `${from} *--> "${howMany(f)}" ${dictatedAlias(f.held!.id)}`))];
    }
}

const STYLE = [
    "left to right direction",
    "skinparam shadowing false",
    "skinparam defaultFontName Helvetica",
    "skinparam ArrowColor #444444",
    "skinparam ClassBorderColor #666666",
    "skinparam ClassAttributeIconSize 0",
    "skinparam ClassAttributeFontSize 12",
    "skinparam PackageBorderColor #888888",
    "skinparam nodesep 25",
    "skinparam ranksep 45",
    "hide circle",
    "hide empty members",
];

/** A link is as red as the text it stands for. */
const LINK_STYLE = [`skinparam hyperlinkColor ${RED}`, "skinparam hyperlinkUnderline false"];

const [, COMPONENT_COLOR] = KIND_COLORS.component;
/** Lighter than the Component or Policy they belong to. */
const SERVICE_COLORS: Partial<Record<ElementKind, string>> = { component: "#FFF6CC", policy: "#EFE3FA" };
const REPOSITORY_COLOR = "#EEEEEE";
const DICTATED_COLOR = "#FFFFFF";

/**
 * A Command, Domain Event or Read Model: its Model in `place`, if that is another one of the same Component, that it is
 * private, or where its original is, if that is in another Model, then
 * its fields, then what is undecided about it as a whole, and then its details.
 */
function stickyBox(
    e: Element,
    alias: string,
    data: Field[] | undefined,
    gaps: Gap[],
    details: string[][],
    place: string[],
): string[] {
    const fields = data?.length === 0 ? [gray("carries no data")] : fieldLines(data ?? [], gaps);
    const own = gaps.filter((g) => g.field === undefined).map((g) => gapLink(g));
    return box(alias, e.label, kindName(e.kind), KIND_COLORS[e.kind][1], [
        [...place, ...originLines(e)],
        fields,
        own,
        ...details,
    ]);
}

/** How a Read Model is found, and then each of its Projections; or where a Domain Event comes from. */
function detailLines(model: Model, e: Element, whole: WholeComponent | undefined): string[][] {
    if (e.kind === "domain_event") {
        const origin = eventOriginInWords(model, e.id);
        return origin ? [lines(origin).map(gray)] : [];
    }
    if (e.kind !== "read_model" || e.original?.removed) return [];
    const lookup = shownLookup(model, e);
    const gaps = gapsInLookup(e.id, lookup);
    return [
        [
            ...gaps.filter((g) => g.field === undefined).map((g) => gapLink(g)),
            ...(lookup?.onlyOne ? [gray("there is only one")] : []),
            ...(lookup?.inputs
                ? [
                      gray("found by"),
                      ...fieldLines(whole ? withPlaces(lookup.inputs, whole) : lookup.inputs, gaps, INDENT),
                  ]
                : []),
        ],
        ...projectionsOf(model, e).map(({ event, reads, origins, steps }) => [
            ...nameLines(reactionName(event)),
            ...sourceLines(origins, reads, e),
            ...missingInputs(model, e)
                .filter((m) => m.carrier.id === event.id)
                .flatMap(missingLines),
            ...dictatedLines({ steps }),
        ]),
    ];
}

/** Where fields are taken from, and which other Read Models are used. */
const sourceLines = (origins: KnownOrigin[], reads: Element[], projected?: Element): string[] => {
    const others = otherReads(reads, origins).map((r) => r.label);
    return [
        ...origins.flatMap((o) => lines(originInWords(o, projected)).map(gray)),
        ...(others.length > 0 ? lines(`reads ${others.join(", ")}`).map(gray) : []),
    ];
};

/**
 * "↗ Order", for an original in the Model "Order", or "↗ Purchasing: Order" if that is another Bounded Context; in red,
 * "no longer in Order" if it was removed there, or "private in Order" if it is private. A Domain Event that is private
 * here says that instead. A Component says in red that its original is in another Bounded Context, or that it is
 * described twice.
 */
function originLines({ id, kind, original, private: isPrivate, alsoDescribedIn }: Element): string[] {
    if (kind === "component" && alsoDescribedIn) {
        return [gapLink({ element: id, reason: "Component described twice" })];
    }
    if (!original) return isPrivate ? [gray("private")] : [];
    const model = placeOfOriginal(original);
    const reason = whyWithheld(original);
    if (!reason) return lines(`↗ ${model}`).map(gray);
    if (reason === "original in another Bounded Context") return [gapLink({ element: id, reason })];
    const where = reason === "original removed" ? "no longer in" : "private in";
    return lines(`${where} ${model}`).map((line) => gapLink({ element: id, reason }, line));
}

/**
 * The application part and the domain part in one package. Its alias stays "module", so that every `.puml` stays as
 * it was (ADR 0027). What is computed has a dashed border, and what is dictated a solid one, also the
 * aggregate once Modelers described its fields, an Invariant or an operation, or said that it is event-sourced, and the
 * repository once it has a finder. `inReplay` has the Gaps of an event-sourced Component in the fields of its aggregate,
 * and `place` says where its original is, if that is in another Model.
 */
function insideLines(
    { from, name, application, undecidedServices, domain }: Inside,
    fieldsOf: (owner: { fields?: Field[] }) => Field[] | undefined,
    aliasOf: (id: string) => string,
    inReplay: Gap[],
    place: string[],
): string[] {
    const described = (owner: { id: string; fields?: Field[] }) => {
        const fields = fieldsOf(owner);
        return fields && fieldLines(fields, [...gapsInFields(owner.id, fields), ...inReplay]);
    };
    const { aggregate } = domain;
    const origin = [...place, ...originLines(from)];
    const isEventSourced = aggregate?.storageStyle === "event_sourced";
    const isDictated =
        aggregate?.fields ||
        aggregate?.rules ||
        aggregate?.onlyOne ||
        isEventSourced ||
        (aggregate?.ownOperations.length ?? 0) > 0;
    /** What the operation takes and returns, as it is shown: what has a box of its own here is only named. */
    const ownLines = (o: OwnOperation | OwnAggregateOperation) => {
        const inputs = fieldsOf({ fields: o.inputs });
        const result = o.result && fieldsOf({ fields: [o.result] })![0];
        return ownOperationLines(o, inputs, result, gapsInOperation({ ...o, inputs, result }));
    };
    /** Its operations by ID, to name those that an Application Service calls. */
    const calledNames = new Map(aggregate?.ownOperations.map((o) => [o.id, o.name]));
    /** An Invariant of a Value Object needs no Rejection, so none is missing there. */
    const elementSections = (
        owner: { id: string; fields?: Field[]; rules?: BusinessRule[]; ownOperations: OwnOperation[] } | Aggregate,
        needsRejections: boolean,
    ) => [
        described(owner) ?? [gapLink({ element: owner.id, reason: "no fields described" })],
        ruleLines(owner.rules ?? [], needsRejections ? gapsInRules(owner.id, owner.rules) : []),
        ...owner.ownOperations.map(ownLines),
    ];
    const dictatedBox = (stereotype: string) => (d: DictatedElement) =>
        box(aliasOf(d.id), d.name, stereotype, DICTATED_COLOR, elementSections(d, d.kind === "entity"));
    /** A service with its operations: those in `own` are dictated, those before computed. */
    const serviceBox = (
        alias: string,
        { name, ownOperations }: OtherService,
        stereotype: string,
        look: string,
        computed: string[][] = [],
    ) => {
        const sections = [...computed, ...ownOperations.map(ownLines)].filter((lines) => lines.length > 0);
        return box(alias, name, stereotype, look, sections.length > 0 ? sections : [[gray("no operations yet")]]);
    };
    const boxes = [
        ...application.services.flatMap((service, i) =>
            serviceBox(
                service.from ? "service" : aliasOf(service.id),
                service,
                "Application Service",
                `${SERVICE_COLORS[from.kind]}${service.from ? ";line.dashed" : ""}`,
                [
                    // Without an aggregate, the first service says where the Component is described.
                    ...(!aggregate && i === 0 ? [origin] : []),
                    ...service.operations.map((o) => operationLines(o, calledIn(o, calledNames), aggregate?.name)),
                ],
            ),
        ),
        ...undecidedServices.flatMap((service) =>
            serviceBox(aliasOf(service.id), service, "Service", DICTATED_COLOR, [
                [gapLink({ element: service.id, reason: "sort of service undecided" })],
            ]),
        ),
        ...(aggregate
            ? box(
                  "aggregate",
                  aggregate.name,
                  "Aggregate",
                  isDictated ? COMPONENT_COLOR : `${COMPONENT_COLOR};line.dashed`,
                  isWithheld(from.original)
                      ? [origin]
                      : isDictated
                        ? [
                              origin,
                              [
                                  ...(aggregate.onlyOne ? [gray("there is only one")] : []),
                                  ...(isEventSourced ? [gray("event-sourced")] : []),
                              ],
                              ...elementSections(aggregate, true),
                              aggregate.impliedFields.flatMap((i) => sentenceLines(impliedInWords(i, aggregate))),
                          ]
                        : [
                              origin,
                              [
                                  gapLink(
                                      { element: aggregate.id, reason: "no fields described" },
                                      "nothing dictated yet",
                                  ),
                              ],
                          ],
              )
            : []),
        ...domain.entities.flatMap(dictatedBox("Entity")),
        ...domain.valueObjects.flatMap(dictatedBox("Value Object")),
        ...domain.services.flatMap((service) =>
            serviceBox(aliasOf(service.id), service, "Domain Service", DICTATED_COLOR),
        ),
        ...domain.factories.flatMap((factory) =>
            box(aliasOf(factory.id), factory.name, "Factory", DICTATED_COLOR, [ownLines(factory)]),
        ),
        ...(domain.repository
            ? box(
                  "repository",
                  domain.repository.name,
                  "Repository",
                  domain.repository.finders.length > 0 ? REPOSITORY_COLOR : `${REPOSITORY_COLOR};line.dashed`,
                  domain.repository.finders.map(ownLines),
              )
            : []),
    ];
    return [`package "${quoted(name)}" as module {`, ...boxes.map((line) => `  ${line}`), "}"];
}

/** "Order Baked implies baked of Order Line: It becomes yes." */
function impliedInWords({ event, field, groups, of, holder, text }: KnownImpliedField, aggregate: Aggregate): string {
    const path = [field.name, ...groups.toReversed()].join(" in ");
    return `${event.label} implies ${path}${of === aggregate.id ? "" : ` of ${holder}`}: ${text}`;
}

/** A box inside the Element, as a change to it is found: by what it says, not by where it stands. */
export interface InsideBox {
    /** Stays the same when anything is renamed. */
    id: string;
    alias: string;
    /**
     * What the box says, each part under the ID of what it comes from: an Element, a DDD Element, the aggregate, or
     * an operation, for what is dictated on it.
     */
    says: Record<string, string>;
}

/** Leaves out what no Statement in this Model changes: what an ID refers to in another Model as it is now. */
const ownParts = (key: string, value: unknown) => (key === "refersTo" ? ownPart(value as IdReference) : value);

/** The boxes that `insideLines` draws for the inside of the Element, with what this Model says in them; a System has none. */
export function insideBoxes(model: Model, element: Element): InsideBox[] {
    const inside = insideOfElement(model, element);
    if (!inside) return [];
    const { application, domain } = inside;
    /** What is said in the box about each dictated operation. */
    const operationsIn = (operations: (OwnOperation | OwnAggregateOperation)[]): Record<string, string> =>
        Object.fromEntries(
            operations.map(({ id, name, inputs, result, dictated, ...others }) => [
                id,
                JSON.stringify(
                    [
                        name,
                        inputs && withHeld(model, inputs),
                        result && withHeld(model, [result]),
                        "handsOver" in others && others.handsOver.map((e) => e.label),
                        dictated,
                    ],
                    ownParts,
                ),
            ]),
        );
    const describedBox = (
        box: InsideBox,
        { id, fields, rules, ownOperations }: DictatedElement | Aggregate,
        summary = "",
    ): InsideBox => ({
        ...box,
        says: {
            ...box.says,
            [id]: `${summary} ${JSON.stringify([withHeld(model, fields ?? []), rules], ownParts)}`,
            ...operationsIn(ownOperations),
        },
    });
    const named = (alias: string, { id, from, name }: { id: string; from: Element; name: string }): InsideBox => ({
        id,
        alias,
        says: { [from.id]: name },
    });
    const calledNames = new Map(domain.aggregate?.ownOperations.map((o) => [o.id, o.name]));
    const dictatedAlias = (id: string) => dictatedAliasAt(dictatedIn(inside).findIndex((d) => d.id === id));
    const dictatedBox = (sort: string, { id, name }: { id: string; name: string }, more = {}): InsideBox => ({
        id,
        alias: dictatedAlias(id),
        says: { [id]: `${sort} ${name}`, ...more },
    });
    return [
        named("module", inside),
        ...application.services.map((service) => {
            const { from } = service;
            const box = from
                ? named("service", { ...service, from })
                : dictatedBox("application_service", service, operationsIn(service.ownOperations));
            for (const operation of service.operations) {
                const { id, input, name, dictated, reads = operation.origins?.reads ?? [] } = operation;
                const origins = operation.origins ?? operation.issuedWith;
                const called = calledIn(operation, calledNames);
                // What is computed changes only with the fields, which are outlined themselves.
                const creation = dictatedCreation(model, input.id);
                const from = origins?.dictated.map((o) => originInWords(o)) ?? [];
                const others = otherReads(reads, origins?.dictated ?? []).map((r) => r.label);
                box.says[input.id] = name;
                const returned = operation.origins?.alsoReturns.map((f) => f.name) ?? [];
                const listed = [called, from, others, returned, operation.origins?.returnsUnstored ?? []];
                // Without details there is no entry, so a new Command alone isn't a change to the inside only.
                if (Object.keys(dictated).length > 0 || creation || listed.some((list) => list.length > 0)) {
                    box.says[id] = JSON.stringify([dictated, creation, ...listed], ownParts);
                }
            }
            return box;
        }),
        ...(domain.aggregate
            ? [describedBox(named("aggregate", domain.aggregate), domain.aggregate, aggregateSummary(domain.aggregate))]
            : []),
        ...[...domain.entities, ...domain.valueObjects].map((d) =>
            describedBox({ id: d.id, alias: dictatedAlias(d.id), says: {} }, d, `${d.kind} ${d.name}`),
        ),
        ...inside.undecidedServices.map((s) => dictatedBox("undecided_service", s, operationsIn(s.ownOperations))),
        ...domain.services.map((s) => dictatedBox("domain_service", s, operationsIn(s.ownOperations))),
        ...domain.factories.map(({ creates, inputs, dictated, ...factory }) =>
            dictatedBox(`factory of ${creates}`, factory, {
                [`${factory.id}/inputs`]: JSON.stringify([inputs && withHeld(model, inputs), dictated], ownParts),
            }),
        ),
        ...(domain.repository
            ? [named("repository", domain.repository)].map((box) => ({
                  ...box,
                  says: { ...box.says, ...operationsIn(domain.repository!.finders) },
              }))
            : []),
    ];
}

/** What the box of the aggregate says beside its fields, Invariants and operations. */
const aggregateSummary = (aggregate: Aggregate): string =>
    [
        ...(aggregate.onlyOne ? ["only one"] : []),
        ...(aggregate.storageStyle === "event_sourced" ? ["event-sourced"] : []),
        ...aggregate.impliedFields.map((i) => impliedInWords(i, aggregate)),
    ].join("\n");

/** The names of the dictated operations that this one calls; the computed one has its own name. */
const calledIn = ({ calls = [] }: ServiceOperation, names: ReadonlyMap<string, string>): string[] =>
    calls.flatMap((id) => names.get(id) ?? []);

const nameLines = (name: string): string[] => wrapped(name).map((line) => `<b>${line}</b>`);

const operationLines = (
    { id, name, input, dictated, origins, issuedWith, reads = origins?.reads ?? [], missing }: ServiceOperation,
    called: string[],
    aggregate: string | undefined,
): string[] => [
    ...nameLines(name),
    ...(origins && aggregate !== undefined ? creationLines(origins, aggregate) : []),
    ...unstoredLines(commandOperationId(input.id), origins?.returnsUnstored ?? []),
    ...sourceLines((origins ?? issuedWith)?.dictated ?? [], reads),
    ...(origins?.unknown ?? []).flatMap((f) => {
        const gap: Gap = { element: commandOperationId(input.id), field: f.id, reason: "origin unknown" };
        return lines(`${f.name}: origin unknown`).map((line) => gapLink(gap, line));
    }),
    ...(issuedWith?.unknown ?? []).flatMap(({ command, field }) => {
        const gap: Gap = { element: id, field: field.id, reason: "origin unknown" };
        return lines(`${field.name} of ${command.label}: origin unknown`).map((line) => gapLink(gap, line));
    }),
    ...missing.flatMap(missingLines),
    ...(called.length > 0 ? lines(`calls ${called.join(", ")}`).map(gray) : []),
    ...dictatedLines(dictated),
];

/** "customer ID to find Shopping Cart: origin unknown", in red. */
const missingLines = (missing: MissingInputs): string[] =>
    gapsInMissing(missing).flatMap((gap, i) =>
        lines(`${missing.inputs[i]!.name} to find ${missing.readModel.label}: ${gap.reason}`).map((line) =>
            gapLink(gap, line),
        ),
    );

/** What the operation creates or ends, and returns of the aggregate; nothing if it only changes an aggregate that is there. */
function creationLines(origins: Origins, aggregate: string): string[] {
    const { creation } = origins;
    const isNew = creation === "creates" || creation === "creates_if_missing";
    const returned = returnedNames(origins);
    const what = [
        ...(isNew ? [`creates ${aggregate}${creation === "creates_if_missing" ? " if missing" : ""}`] : []),
        ...(creation === "ends" ? [`ends ${aggregate}`] : []),
        ...(returned.length > 0 ? [`returns ${enumerated(returned)}`] : []),
    ];
    return what.length > 0 ? lines(what.join(", ")).map(gray) : [];
}

/** What a Command returns and nobody stores. No other box says what these values are, so their types stand here. */
const unstoredLines = (operation: string, values: Field[]): string[] =>
    values.length === 0
        ? []
        : [gray("returns, not stored"), ...fieldLines(values, gapsInFields(operation, values), INDENT)];

/** A dictated operation: its name, its inputs, what it returns and hands over, and then what is dictated on it. */
function ownOperationLines(
    { name, finder, dictated, ...others }: OwnOperation | OwnAggregateOperation,
    inputs: Field[] | undefined,
    result: Field | undefined,
    gaps: Gap[],
): string[] {
    const events = "handsOver" in others ? others.handsOver.map((e) => e.label) : [];
    return [
        ...nameLines(name),
        ...gaps.filter((g) => g.field === undefined).map((g) => gapLink(g)),
        ...(inputs?.length === 0 ? [gray("takes nothing")] : fieldLines(inputs ?? [], gaps, INDENT)),
        ...(result ? [gray("returns"), ...fieldLines([result], gaps, INDENT)] : []),
        ...(events.length > 0 ? lines(`hands over ${events.join(", ")}`).map(gray) : []),
        ...(finder ? ruleLines(dictated.rules ?? [], []) : dictatedLines(dictated)),
    ];
}

/** What is dictated on an operation: its Business Rules, its numbered steps, and the Rejections that stand at no rule. */
const dictatedLines = ({ rules = [], steps, rejections = [] }: Dictated): string[] => [
    ...ruleLines(rules, []),
    ...(steps ? steps.flatMap((step, i) => sentenceLines(`${i + 1}. ${step.text}`)) : [gray("steps not described")]),
    ...rejections.flatMap((name) => lines(`rejects with ${name}`).map(gray)),
];

/** Each Business Rule after a "§", and below it its Rejection, or in red that it needs one. */
const ruleLines = (rules: BusinessRule[], gaps: Gap[]): string[] =>
    rules.flatMap((rule) => {
        const gap = gaps.find((g) => g.rule === rule.id);
        const broken = [
            ...(rule.rejection ? lines(`otherwise ${rule.rejection}`).map(gray) : []),
            ...(rule.cannotBeBroken ? [gray("can't be broken")] : []),
            ...(gap ? [gapLink(gap)] : []),
        ];
        return [...sentenceLines(`§ ${rule.text}`), ...broken.map((line) => `${INDENT}${line}`)];
    });

/** A sentence, indented from its second line on. */
const sentenceLines = (text: string): string[] => wrapped(text).map((line, i) => `${i > 0 ? INDENT : ""}${line}`);

/**
 * A class with its sections. It starts with a separator, because PlantUML would otherwise move the
 * lines with parentheses to the end of the box, as methods.
 */
function box(alias: string, name: string, stereotype: string, look: string, sections: string[][]): string[] {
    const head = `class "${quoted(name)}" as ${alias} <<${stereotype}>> ${look}`;
    const filled = sections.filter((lines) => lines.length > 0);
    if (filled.length === 0) return [head];
    return [`${head} {`, ...filled.flatMap((lines) => ["--", ...lines]), "}"];
}

const INDENT = "<U+00A0>".repeat(4);

/** One field after the other, those of a group indented below it; what is undecided is red. */
function fieldLines(fields: Field[], gaps: Gap[], indent = ""): string[] {
    return fields.flatMap((field) => {
        const gap = gaps.find((g) => g.field === field.id);
        const name = `${field.name}${field.optional ? " (optional)" : ""}:`;
        const type = `${typeInWords(field, gap)}${whereReferred(field)}`;
        const own = gap ? wrapped(name) : wrapped(`${name} ${type}`);
        if (gap) own[own.length - 1] += ` ${gapLink(gap, type)}`;
        return [
            ...own.map((line, i) => `${indent}${i > 0 ? INDENT : ""}${line}`),
            ...fieldLines(field.fields ?? [], gaps, `${indent}${INDENT}`),
        ];
    });
}

/** The fields with the Model of what an ID refers to, if that is another one than the original's. */
const withPlaces = (fields: Field[], whole: WholeComponent): Field[] =>
    fields.map((f) => {
        const model = f.refersTo && modelFrom(f.refersTo.element);
        const title = whole.places.find((p) => p.model === model)?.title ?? null;
        return {
            ...f,
            ...(model !== undefined && { refersTo: { ...f.refersTo!, model, title } }),
            ...(f.fields && { fields: withPlaces(f.fields, whole) }),
        };
    });

/** Where the aggregate or Entity is that an ID refers to, if it is in another Model, or that it is gone. */
function whereReferred({ refersTo }: Field): string {
    if (!refersTo) return "";
    if (refersTo.removed) return `, no longer in ${placeOfId(refersTo)}`;
    return refersTo.model ? ` ↗ ${placeOfId(refersTo)}` : "";
}

/** The red text of a Gap. `escaped` leaves no bracket in a text, so no dictated one looks like this or ends it. */
const gapLink = (gap: Gap, text: string = gap.reason) => `[[#${gapId(gap)}{What can I say?} ${escaped(text)}]]`;
const GAP_LINK = /\[\[#(gap-[0-9a-f]+)\{[^}]*\} (.*?)\]\]/g;
const red = (text: string) => `<color:${RED}>${text}</color>`;
const gray = (text: string) => `<color:#777777>${escaped(text)}</color>`;

const LINE_LENGTH = 44;
const lines = (text: string): string[] => wrap(oneLine(text), LINE_LENGTH);

/** A dictated text in lines short enough for a box. */
const wrapped = (text: string): string[] => lines(text).map((line) => escaped(line));

/**
 * A dictated text as the name of a box or package. Its characters are escaped as entities, because a
 * class name that ends with `<…>` would be read as a generic type.
 */
const quoted = (text: string): string =>
    lines(text)
        .map((line) => escaped(line, (character) => `&#${character.codePointAt(0)};`))
        .join("\\n");

/**
 * The text without anything PlantUML would read as markup, a separator, a directive, a comment or the
 * end of the box. Inside a box the text stands on lines of its own, not in quotes as on a sticky.
 */
const escaped = (text: string, encode = unicodeEscape): string =>
    text.replace(/[^\p{L}\p{M}\p{N}\s(),.:;?/_'’…–—§€+-]|[-_./]{2,}|\/'|^['+-]|^[._/]/gu, (found) =>
        [...found].map(encode).join(""),
    );

function unicodeEscape(character: string): string {
    return `<U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`;
}
