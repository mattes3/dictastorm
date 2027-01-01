// The Platform Layer: how calls enter and leave the Components and Policies of one application (ADR 0016). `crossingsOf` lists the
// places where something enters or leaves a Component or a Policy, the same for every archetype. An archetype is a table that says
// which Platform Element each crossing becomes (#65), so a new one only adds a table. Everything is computed, and it
// appears only in the Blueprint.
//
// Nothing is computed for what is undecided or whose original was removed or is private: that is a Gap, and it
// stands at the Element.

import { actorsAt, type SuppliedField, spelledOut, suppliedBy, suppliedInExport } from "./actors";
import { applicationOf, type ChosenModels, idIn, type Referrer, referrer } from "./chosen-models";
import { componentShowing, isLinked } from "./ddd";
import { eventOriginOf } from "./event-origins";
import { type Mark, reasonsInSupply } from "./gaps";
import { insidesOf } from "./insides";
import type { Element, ElementKind } from "./model";
import { projectionsOf } from "./read-models";
import { isWithheld, modelName, type RoomModel, resolveReferences } from "./references";

/**
 * A place where something enters or leaves a Component or a Policy. Apart from `crossing` and `topic`, the properties are written into
 * the Blueprint as they are. `calls` is a list everywhere, so that a reader needn't know how many there can be. All IDs are those of the Blueprint. An Element that refers to an original in the export
 * has the ID of the original.
 */
export type Crossing =
    /** Once for each Actor. Actors with the same name in several Models are one. */
    | ({
          crossing: "Actor issues Command";
          actor: string;
          parses: string;
          calls: string[];
          answersWith: string[];
      } & Supplied)
    /** Policies in Models outside the export issue it. */
    | { crossing: "outside Model issues Command"; comesFrom: Referrer[]; parses: string; calls: string[] }
    | ({ crossing: "Actor sees Read Model"; actor: string; shows: string } & Supplied)
    | { crossing: "Domain Event triggers Policy"; domainEvent: string; calls: string[] }
    /** One for each Projection, wherever it runs. */
    | { crossing: "Domain Event updates Read Model"; runs: string }
    /** The Read Model doesn't belong to the Component that produces the Domain Event, or nobody knows yet which one that is. So its Projection takes the Domain Event from the event bus (ADR 0022). */
    | {
          crossing: "Domain Event updates Read Model outside its Component";
          domainEvent: string;
          calls: [];
          runs: [string];
      }
    /** Only a Domain Event that something outside its Component needs. */
    | { crossing: "Component publishes Domain Event"; domainEvent: string }
    | ({
          crossing: "Domain Event comes from outside";
          domainEvent: string;
          /** The System that produces it, if there is one in the Model. */
          sentBy?: string;
      } & Reactions)
    | ({ crossing: "point in time is reached"; domainEvent: string } & Reactions)
    /** `goesTo`: the Models outside that refer to it; left out for one that is only an Outcome. */
    | { crossing: "Domain Event goes outside"; domainEvent: string; goesTo?: Referrer[]; topic: string }
    | ({ crossing: "Policy sends Command outside"; operations: string[]; topic: string } & (
          | { system: string }
          | Referrer
      ))
    | { crossing: "aggregate is stored"; implements: string; topic: string };

/** What a Domain Event starts that comes from outside or is a point in time. */
interface Reactions {
    /** The operations of the Policies it triggers. */
    calls: string[];
    /** The Projections it runs; left out while there are none. */
    runs?: string[];
}

type SuppliedOrigins = NonNullable<Supplied["origins"]>;

/** Which fields the person who uses an adapter doesn't enter. */
interface Supplied {
    /**
     * The fields that come from a field of the Actor. Those with a mark don't: nobody knows it yet, or two Models
     * contradict each other, or the Actor leaves out what the Command requires. Left out while there are none.
     */
    origins?: (NamedField & { from?: string; fromField?: string; marks?: Mark[] })[];
    /** The names of the outermost fields that this Actor doesn't give at all; left out while there are none. */
    leavesOut?: string[];
    /** The same for fields inside others. */
    leavesOutInside?: NamedField[];
}

/** A field by its name, with the names of the fields it is in, from the outermost one on; left out for an outermost field. */
interface NamedField {
    field: string;
    inside?: string[];
}
const namedField = ({ field, inside }: SuppliedField): NamedField => ({
    field: field.name,
    ...(inside && { inside: inside.map((f) => f.name) }),
});

/** The sorts of application, in the order in which the Blueprint and the Blueprint dialog have them. */
export const ARCHETYPES = ["web application", "CLI"] as const;

export type Archetype = (typeof ARCHETYPES)[number];

/** The kinds of errors. The keys are written into the Blueprint. */
type Errors = Record<"invalid data" | "not found" | "rejection" | "technical error", string>;

/** What a crossing becomes. `topic`: what the mapping rules have to say about it on this archetype. */
interface Becomes {
    kind: string;
    as?: string;
    topic?: string;
    /** The program waits for what the Domain Event starts, because nothing runs after it. */
    finishedBeforeProgramEnds?: true;
}

/** What the archetype says about the one event bus. */
interface BusDetails {
    inTheSameProcess?: true;
}

interface Table {
    elements: Record<Crossing["crossing"], Becomes>;
    eventBus: BusDetails;
    errors: Errors;
}

/** One table per archetype. */
const TABLES: Record<Archetype, Table> = {
    "web application": {
        elements: {
            "Actor issues Command": { kind: "HTTP adapter" },
            "outside Model issues Command": { kind: "HTTP adapter" },
            "Actor sees Read Model": { kind: "HTTP answer" },
            "Domain Event triggers Policy": { kind: "event subscription adapter" },
            "Domain Event updates Read Model": { kind: "Projection" },
            "Domain Event updates Read Model outside its Component": { kind: "event subscription adapter" },
            "Component publishes Domain Event": { kind: "event bus" },
            "Domain Event comes from outside": { kind: "Inbound Event Adapter", as: "HTTP endpoint" },
            "point in time is reached": { kind: "Scheduler", topic: "scheduling" },
            "Domain Event goes outside": { kind: "Outbound Event Adapter" },
            "Policy sends Command outside": { kind: "Gateway" },
            "aggregate is stored": { kind: "repository adapter" },
        },
        eventBus: {},
        errors: {
            "invalid data": "400",
            "not found": "404",
            rejection: "409 with its name",
            "technical error": "500 without details",
        },
    },
    // Only answers to an Actor go to stdout, never a Domain Event.
    CLI: {
        elements: {
            "Actor issues Command": { kind: "stdin adapter" },
            "outside Model issues Command": { kind: "stdin adapter" },
            "Actor sees Read Model": { kind: "stdout" },
            "Domain Event triggers Policy": { kind: "event subscription adapter", finishedBeforeProgramEnds: true },
            "Domain Event updates Read Model": { kind: "Projection" },
            "Domain Event updates Read Model outside its Component": {
                kind: "event subscription adapter",
                finishedBeforeProgramEnds: true,
            },
            "Component publishes Domain Event": { kind: "event bus" },
            "Domain Event comes from outside": { kind: "Inbound Event Adapter", as: "a call that reads stdin" },
            // Something outside the program starts it, e.g. cron, so there is no scheduling to choose.
            "point in time is reached": { kind: "call of its own" },
            "Domain Event goes outside": { kind: "Outbound Event Adapter" },
            "Policy sends Command outside": { kind: "Gateway" },
            "aggregate is stored": { kind: "repository adapter" },
        },
        eventBus: { inTheSameProcess: true },
        errors: {
            "invalid data": "stderr, exit code 2",
            "not found": "stderr, exit code 1",
            rejection: "stderr, exit code 1, with its name",
            "technical error": "stderr, exit code 3",
        },
    },
};

/** The technology is open on purpose. It is no Gap, so it never stops a strict Blueprint. */
interface MappingRuleNeeded {
    mark: "mapping rule needed";
    topic: string;
}

type Written<C> = C extends Crossing ? Omit<C, "crossing" | "topic"> : never;

/** A Platform Element that receives or sends something, or stores aggregates. */
export type Adapter = Omit<Becomes, "topic"> & Written<Crossing> & { marks?: MappingRuleNeeded[] };

/** The Platform Layer of one archetype, as the Blueprint holds it. */
export interface Platform {
    archetype: Archetype;
    adapters: Adapter[];
    /** The Domain Events that Components publish, because something outside their Component needs them. */
    eventBus: { publishes: string[] } & BusDetails;
    /** The IDs of all Projections that run; the DDD Layer describes them. */
    projections: string[];
    errors: Errors;
}

/** The IDs of the Domain Events that Components publish. */
export const publishedIn = (crossings: Crossing[]): string[] =>
    crossings.flatMap((c) => (c.crossing === "Component publishes Domain Event" ? [c.domainEvent] : []));

export function platformOf(crossings: Crossing[], archetype: Archetype): Platform {
    const { elements, eventBus, errors } = TABLES[archetype];
    return {
        archetype,
        adapters: crossings.flatMap((c) => {
            // These two aren't adapters: they have lists of their own.
            if (c.crossing === "Component publishes Domain Event" || c.crossing === "Domain Event updates Read Model") {
                return [];
            }
            const { topic: ofArchetype, ...element } = elements[c.crossing];
            const { crossing: _, topic = ofArchetype, ...written } = { topic: undefined, ...c };
            return [
                {
                    ...element,
                    ...written,
                    ...(topic && { marks: [{ mark: "mapping rule needed" as const, topic }] }),
                },
            ];
        }),
        eventBus: {
            publishes: publishedIn(crossings),
            ...eventBus,
        },
        projections: crossings.flatMap((c) => (c.crossing === "Domain Event updates Read Model" ? [c.runs] : [])),
        errors,
    };
}

/** An Element in one of the chosen Models. */
interface Place {
    in: RoomModel;
    element: Element;
}

/** An Element described in the export, or in a Model outside it, with every place in the chosen Models that shows it. */
interface Shown extends Place {
    id: string;
    /** The Model outside the export that has the original. */
    outside?: { number: number; title: string | null };
    places: Place[];
}

/**
 * Where a Domain Event comes from. Left out while that is undecided. `component` is the ID of the Component that
 * produces it; left out while nobody has said yet which one it is.
 */
type Source = { from: "inside"; component?: string } | { from: "outside"; sentBy?: string } | { from: "point in time" };

/**
 * Every crossing of the application that the chosen Models form, sorted by the sort of crossing, then in the order of
 * the Models and their Elements. There are none while no Model has a Component, because then the application isn't design-level.
 */
export function crossingsOf(models: ChosenModels): Crossing[] {
    const { chosen, outside } = models;
    const { has, hasContext, designLevel, referrersOf } = applicationOf(models);
    if (!designLevel) return [];

    const idOf = ({ in: { number }, element }: Place) => idIn(number)(element.id);
    const allOf = (kind: ElementKind): Place[] =>
        chosen.flatMap((m) => m.model.elements.filter((e) => e.kind === kind).map((element) => ({ in: m, element })));

    /**
     * Each Element of a kind once, however many chosen Models show it. One whose original was removed or is private is
     * left out.
     */
    const shown = (kind: ElementKind): Shown[] => {
        const byOriginal = new Map<string, Shown>();
        for (const place of allOf(kind)) {
            const { original } = place.element;
            if (isWithheld(original)) continue;
            const key = original ? idIn(original.model)(original.element) : idOf(place);
            const known = byOriginal.get(key);
            if (known) {
                known.places.push(place);
                continue;
            }
            const described = original && has(original.model) ? originalIn(chosen, original) : place;
            byOriginal.set(key, {
                ...described,
                id: idOf(described),
                ...(original && !has(original.model) && { outside: { number: original.model, title: original.title } }),
                places: [place],
            });
        }
        const order = allOf(kind).map(idOf);
        return [...byOriginal.values()].toSorted((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    };
    const commands = shown("command");
    const domainEvents = shown("domain_event");
    const readModels = shown("read_model");

    /** The ID of a Component: that of its original, because the Models that refer to it describe the same one. */
    const componentId = ({ in: m, element }: Place): string => {
        const { original } = element;
        return original && !isWithheld(original) ? idIn(original.model)(original.element) : idOf({ in: m, element });
    };

    /** What is linked to the Element in any Model that shows it. */
    const linkedFrom = ({ places }: Shown, kind: ElementKind) => places.flatMap((p) => linked(p, kind, "from"));
    const linkedTo = ({ places }: Shown, kind: ElementKind) => places.flatMap((p) => linked(p, kind, "to"));

    /** The Component or System that handles the Command. A System may be another Bounded Context of the export. */
    const handlerOf = ({ in: m, element }: Place): Element | undefined =>
        m.model.elements.find((e) => e.id === element.handledBy);
    const isHandledHere = (c: Shown) => !c.outside && handlerOf(c)?.kind === "component";

    const sourceOf = (event: Shown): Source | undefined => {
        if (event.outside) return { from: "outside" };
        const { in: m, element } = event;
        const command = m.model.elements.find((e) => e.id === element.resultsFrom);
        if (command) {
            const handler = handlerOf({ in: m, element: command });
            if (!handler) return undefined;
            if (handler.kind === "component")
                return { from: "inside", component: componentId({ in: m, element: handler }) };
            // One of our Components will produce it, but nobody has said yet which one.
            if (handler.systemUnderDesign || hasContext(handler.boundedContext)) return { from: "inside" };
            return { from: "outside", sentBy: idOf({ in: m, element: handler }) };
        }
        const said = eventOriginOf(m.model, element.id);
        return said && { from: said.origin === "outside" ? "outside" : "point in time" };
    };

    const insides = chosen.map((m) => ({ number: m.number, insides: insidesOf(m.model, designLevel) }));
    /** The operation of the Component or Policy `of` for this Command or Domain Event. */
    const operationOf = ({ in: { number }, element: input }: Place, of: Element): string => {
        const its = insides.find((m) => m.number === number)!.insides.find((i) => i.from.id === of.id)!;
        const operations = its.application.services.flatMap((s) => s.operations);
        return idIn(number)(operations.find((o) => o.input.id === input.id)!.id);
    };

    /** The Policies' operations that the Domain Event calls. */
    const callsOf = (event: Shown) =>
        event.places.flatMap((p) => linked(p, "policy", "to").map(({ element }) => operationOf(p, element)));
    /** The ID of the Component that the Read Model belongs to. */
    const ownerOf = ({ in: m, element }: Place): string | undefined => {
        const component = componentShowing(m.model, element);
        return component && componentId({ in: m, element: component });
    };
    const projections = allOf("read_model").flatMap((place) =>
        projectionsOf(place.in.model, place.element).map(({ id, event }) => ({
            id: idIn(place.in.number)(id),
            event: idOf({ in: place.in, element: event }),
            owner: ownerOf(place),
        })),
    );
    const projectionsOn = (event: Shown) => {
        const places = event.places.map(idOf);
        return projections.filter((p) => places.includes(p.event));
    };

    /**
     * The Read Models that are built from a Domain Event of this Command and lead to this Actor. Those of other
     * Components may not be up to date yet when the answer is given (ADR 0022).
     */
    const answersFor = (command: Shown, actor: Element) => {
        const results = domainEvents.filter(
            (e) => !e.outside && e.in.number === command.in.number && e.element.resultsFrom === command.element.id,
        );
        const built = results.flatMap((e) => linkedTo(e, "read_model").map(idOf));
        return readModels
            .filter(
                (r) =>
                    built.includes(r.id) &&
                    ownerOf(r) === componentId({ in: command.in, element: handlerOf(command)! }),
            )
            .filter((r) => linkedTo(r, "actor").some((a) => isSame(a.element, actor)))
            .map((r) => r.id);
    };

    // What is outside refers to our Commands from there, so its references are resolved here.
    const outsideResolved = outside.map((m) => ({
        ...m,
        model: resolveReferences(m.model, [...chosen, ...outside], m.number),
    }));
    /** The Models outside with a Policy that issues this Command. */
    const issuersOutside = ({ in: { number }, element: { id } }: Shown) =>
        outsideResolved
            .filter((m) =>
                m.model.elements.some(
                    ({ kind, original, ...e }) =>
                        kind === "command" &&
                        original?.model === number &&
                        original.element === id &&
                        linked({ in: m, element: { kind, ...e } }, "policy", "from").length > 0,
                ),
            )
            .map(referrer);

    /** What the Actor supplies when they issue the Command or see the Read Model, taken together from every chosen Model where they do. */
    const suppliedIn = (of: Shown, actor: Element): Supplied => {
        const fields = suppliedInExport(
            of.places.flatMap((place) =>
                actorsAt(place.in.model, place.element)
                    .filter((a) => isSame(a, actor))
                    .map((a) => ({
                        actor: idOf({ in: place.in, element: a }),
                        fields: suppliedBy(place.in.model, a, place.element),
                    })),
            ),
        );
        const origins = fields.flatMap((supplied): SuppliedOrigins => {
            const marks = reasonsInSupply(supplied).map((reason) => ({ mark: "gap" as const, reason }));
            if (marks.length > 0) return [{ ...namedField(supplied), marks }];
            if (supplied.origin !== "from_actor") return [];
            return spelledOut(supplied, fields).map((f) => ({
                ...namedField(f),
                from: supplied.actor,
                ...(f.fromField && { fromField: f.fromField.name }),
            }));
        });
        const leftOut = fields
            .filter((f) => f.origin === "left_out")
            .flatMap((f) => spelledOut(f, fields))
            .map(namedField);
        const leavesOut = leftOut.flatMap(({ field, inside }) => (inside ? [] : [field]));
        const leavesOutInside = leftOut.filter(({ inside }) => inside);
        return {
            ...(origins.length > 0 && { origins }),
            ...(leavesOut.length > 0 && { leavesOut }),
            ...(leavesOutInside.length > 0 && { leavesOutInside }),
        };
    };

    const events = domainEvents.flatMap((event) => {
        const source = sourceOf(event);
        if (!source) return [];
        const goesTo = event.outside ? [] : referrersOf(event.in.number, event.element);
        const isOutcome = event.places.some((p) => p.element.role === "outcome");
        const updates = projectionsOn(event);
        return [
            {
                id: event.id,
                source,
                calls: callsOf(event),
                runs: updates.map((p) => p.id),
                /**
                 * Those of `runs` that don't run in the transaction of the operation that produces it. A private Domain
                 * Event has none, also while nobody has said which Component produces it.
                 */
                runsOutside:
                    source.from === "inside" && !event.element.private
                        ? updates.filter((p) => !source.component || p.owner !== source.component).map((p) => p.id)
                        : [],
                goesTo,
                // What another System produced is outside already, unless another Model expects it from this one.
                goesOutside: goesTo.length > 0 || (isOutcome && source.from !== "outside"),
            },
        ];
    });
    const reactions = ({ calls, runs }: (typeof events)[number]): Reactions => ({
        calls,
        ...(runs.length > 0 && { runs }),
    });

    return [
        ...commands.filter(isHandledHere).flatMap((c) =>
            distinct(linkedFrom(c, "actor")).map(
                (actor): Crossing => ({
                    crossing: "Actor issues Command",
                    actor: idOf(actor),
                    parses: c.id,
                    calls: [operationOf(c, handlerOf(c)!)],
                    answersWith: answersFor(c, actor.element),
                    ...suppliedIn(c, actor.element),
                }),
            ),
        ),
        ...commands.filter(isHandledHere).flatMap((c): Crossing[] => {
            const comesFrom = issuersOutside(c);
            if (comesFrom.length === 0) return [];
            const calls = [operationOf(c, handlerOf(c)!)];
            return [{ crossing: "outside Model issues Command", comesFrom, parses: c.id, calls }];
        }),
        ...readModels
            .filter((r) => !r.outside)
            .flatMap((r) =>
                distinct(linkedTo(r, "actor")).map(
                    (actor): Crossing => ({
                        crossing: "Actor sees Read Model",
                        actor: idOf(actor),
                        shows: r.id,
                        ...suppliedIn(r, actor.element),
                    }),
                ),
            ),
        ...events
            .filter((e) => e.source.from === "inside")
            .flatMap(({ id, calls }) =>
                calls.map(
                    (operation): Crossing => ({
                        crossing: "Domain Event triggers Policy",
                        domainEvent: id,
                        calls: [operation],
                    }),
                ),
            ),
        ...projections
            .filter((p) => events.some((e) => e.runs.includes(p.id)))
            .map((p): Crossing => ({ crossing: "Domain Event updates Read Model", runs: p.id })),
        ...events.flatMap(({ id, runsOutside }) =>
            runsOutside.map(
                (projection): Crossing => ({
                    crossing: "Domain Event updates Read Model outside its Component",
                    domainEvent: id,
                    calls: [],
                    runs: [projection],
                }),
            ),
        ),
        ...events
            .filter(({ source }) => source.from === "inside" && source.component)
            .filter((e) => e.calls.length > 0 || e.runsOutside.length > 0 || e.goesOutside)
            .map((e): Crossing => ({ crossing: "Component publishes Domain Event", domainEvent: e.id })),
        ...events.flatMap((e): Crossing[] => {
            const isUsed = e.calls.length > 0 || e.runs.length > 0 || e.goesOutside;
            if (!isUsed || e.source.from === "inside") return [];
            if (e.source.from === "point in time") {
                return [{ crossing: "point in time is reached", domainEvent: e.id, ...reactions(e) }];
            }
            const { sentBy } = e.source;
            return [
                {
                    crossing: "Domain Event comes from outside",
                    domainEvent: e.id,
                    ...(sentBy && { sentBy }),
                    ...reactions(e),
                },
            ];
        }),
        ...events
            .filter((e) => e.goesOutside)
            .map(
                ({ id, goesTo }): Crossing => ({
                    crossing: "Domain Event goes outside",
                    domainEvent: id,
                    ...(goesTo.length > 0 && { goesTo }),
                    topic: "messaging",
                }),
            ),
        ...gatewaysOf(
            commands.filter((c) => linkedFrom(c, "policy").length > 0),
            (c) => {
                const system = handlerOf(c);
                // A Bounded Context in the export is a part of the application.
                return system?.kind === "system" && !system.systemUnderDesign && !hasContext(system.boundedContext)
                    ? { id: idOf({ in: c.in, element: system }), name: system.label }
                    : undefined;
            },
        ),
        ...insides.flatMap(({ number, insides }) =>
            insides.flatMap(({ from: { original }, domain: { repository } }): Crossing[] =>
                // An original in this export has the repository.
                repository && !(original && has(original.model))
                    ? [
                          {
                              crossing: "aggregate is stored",
                              implements: idIn(number)(repository.id),
                              topic: "database",
                          },
                      ]
                    : [],
            ),
        ),
    ];
}

/** One Gateway per System, and one per Model outside the export, for these Commands. Our Components are called directly. */
function gatewaysOf(
    commands: Shown[],
    systemOf: (command: Shown) => { id: string; name: string } | undefined,
): Crossing[] {
    const gateways = new Map<string, Extract<Crossing, { crossing: "Policy sends Command outside" }>>();
    for (const command of commands) {
        const { outside } = command;
        const system = outside ? undefined : systemOf(command);
        if (!outside && !system) continue;
        const key = outside ? `model ${outside.number}` : `system ${system!.name.toLowerCase()}`;
        const known = gateways.get(key);
        if (known) {
            known.operations.push(command.id);
            continue;
        }
        const topic = outside ? modelName(outside.number, outside.title) : system!.name;
        gateways.set(key, {
            crossing: "Policy sends Command outside",
            ...(outside ? { model: topic, outsideThisExport: true as const } : { system: system!.id }),
            operations: [command.id],
            topic,
        });
    }
    return [...gateways.values()];
}

/** The place of an original that a chosen Model has. */
function originalIn(chosen: RoomModel[], { model, element }: { model: number; element: string }): Place {
    const its = chosen.find((m) => m.number === model)!;
    return { in: its, element: its.model.elements.find((e) => e.id === element)! };
}

/** The Elements of a kind that a Link leads to from the place, or from which one leads to it, in the order of the Model. */
function linked({ in: m, element }: Place, kind: ElementKind, direction: "from" | "to"): Place[] {
    return m.model.elements
        .filter((e) => e.kind === kind)
        .filter((e) => (direction === "to" ? isLinked(m.model, element.id, e.id) : isLinked(m.model, e.id, element.id)))
        .map((found) => ({ in: m, element: found }));
}

/** No reference leads from one Actor or System to another, so in one application the same name means the same one. */
const isSame = (a: Element, b: Element) => a.label.toLowerCase() === b.label.toLowerCase();

const distinct = (places: Place[]): Place[] =>
    places.filter((p, i) => places.findIndex((other) => isSame(other.element, p.element)) === i);
