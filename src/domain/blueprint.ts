// The Blueprint (ADR 0017): a Model as one JSON file from which a coding agent builds an
// application. It is a format of its own, described by `schemas/blueprint/1.json`. A property added
// here is added and explained there too. Every list follows the order of the Model's Elements, so the
// same Model gives a byte-identical file.

import type { Field, FieldType } from "./fields";
import { fileSlug } from "./file-name";
import { type GapReason, gapsInFields, gapsOf } from "./gaps";
import type { Element, ElementKind, Model, Role } from "./model";
import { type AggregateOperation, type Module, modulesOf, type ServiceOperation } from "./modules";

/** Rises only when existing readers would break; an addition keeps it (ADR 0017). */
const SCHEMA_VERSION = 1;

/** Always the address at dictastorm.de, whichever server made the Blueprint. */
const SCHEMA_ADDRESS = `https://dictastorm.de/app/schemas/blueprint/${SCHEMA_VERSION}.json`;

/** For a coding agent that can't open the schema's address. */
const ABOUT = [
    "This Blueprint describes one application. 'eventStorming' says what happens in it: who issues which Command, what handles it, and which Domain Events result. 'ddd' says which modules and objects do it.",
    "Each fact stands in one place. Other places refer to it by ID. 'from' names what something was computed from.",
    "A Link is written at both ends, for example 'issuedBy' and 'issues'. Both always say the same.",
    "Marks say what is unknown. 'gap': the structure is undecided. Ask, don't invent. A call that reaches a gap fails with an error. 'steps not described': the structure is there, the logic isn't. Write the signature and a marked placeholder.",
    "A Hot Spot is an open question of the people who made the Model. Ask, don't invent. An empty list means 'deliberately nothing'.",
    "'fields' is the data that a Command, Domain Event or Read Model carries. A field is required unless it says 'optional', and holds several values if it says 'list'. A field with 'fields' of its own is a group.",
    "'refersTo' names the original of an Element: the same Element in another Model of these people. Its name and fields here are those of the original. How it is produced or handled is described there only.",
    "'role' says where the process starts ('trigger') and where it ends ('outcome').",
    "The System with 'systemUnderDesign' is the application to build, and the Components are its parts. Every other System is outside it.",
    "An operation of an Application Service finds the aggregates and calls their operations. Then, in one transaction, it adds the changed aggregates to the repository. After the transaction it publishes the Domain Events that the aggregates handed to it. For a Policy, it issues the Commands instead.",
    "Adding to a repository replaces an aggregate with the same ID. Removing one that is gone is no error.",
    "An aggregate never gets a Command, only its fields. Which data an aggregate holds isn't in the Blueprint yet. Ask, don't invent.",
].join("\n");

export type Mark = { mark: "gap"; reason: GapReason } | { mark: "steps not described" };

interface Named {
    id: string;
    name: string;
    /** Left out for an Element that is neither a Trigger nor an Outcome. */
    role?: NonNullable<Role>;
    /** The ID of the original in another Model, for an Element that refers to one. */
    refersTo?: string;
}

export interface BlueprintField {
    name: string;
    /** Left out for a group, and, with a mark, while it is undecided. */
    type?: string;
    /** The allowed values of a choice. */
    values?: string[];
    identifies?: string;
    list?: true;
    optional?: true;
    /** The fields inside a group; left out, with a mark, while nobody has described them. */
    fields?: BlueprintField[];
    marks?: Mark[];
}

/** The field types as the Blueprint names them. A group has none: it has fields instead. */
const TYPE_NAMES: Record<Exclude<FieldType, "group">, string> = {
    text: "text",
    whole_number: "whole number",
    decimal_number: "decimal number",
    yes_no: "yes/no",
    date: "date",
    time_of_day: "time of day",
    date_and_time: "date and time",
    amount_of_money: "amount of money",
    choice: "choice",
    id: "ID",
};

interface Handler extends Named {
    handles: string[];
    produces: string[];
}

export interface EventStormingSection {
    actors: (Named & { issues: string[]; sees: string[] })[];
    commands: (Named & { issuedBy: string[]; handledBy?: string; fields?: BlueprintField[]; marks?: Mark[] })[];
    domainEvents: (Named & {
        resultsFrom?: string;
        updates: string[];
        triggers: string[];
        fields?: BlueprintField[];
        marks?: Mark[];
    })[];
    policies: (Named & { triggeredBy: string[]; issues: string[] })[];
    readModels: (Named & {
        builtFrom: string[];
        seenBy: { actor: string; toIssue?: string }[];
        fields?: BlueprintField[];
        marks?: Mark[];
    })[];
    components: Handler[];
    systems: (Handler & { systemUnderDesign?: true })[];
    hotSpots: { id: string; text: string; attachedTo?: string }[];
}

/** What every computed thing has: `from` is the ID of the Element it was computed from. */
interface Computed {
    id: string;
    from: string;
    name: string;
}

interface BlueprintModule extends Computed {
    application: {
        applicationServices: (Computed & {
            operations: (Computed & {
                input: string;
                calls?: string[];
                publishes?: string[];
                issues?: string[];
                marks?: Mark[];
            })[];
        })[];
        readModels: { from: string }[];
    };
    domain: {
        aggregate?: Computed & {
            operations: (Computed & {
                /** Left out while the Command has the Gap "no fields described". */
                inputs?: { field: string; from: string }[];
                handsOver: string[];
                marks?: Mark[];
            })[];
        };
        repository?: Computed & { operations: readonly string[] };
    };
}

export interface DddSection {
    modules: BlueprintModule[];
}

export interface Blueprint {
    $schema: string;
    schemaVersion: number;
    about: string;
    models: { id: string; title: string | null; eventStorming: EventStormingSection; ddd: DddSection }[];
}

/** The Blueprint of the Model with this number in its Room. */
export function blueprintOf(number: number, model: Model): Blueprint {
    const id = `m${number}`;
    return {
        $schema: SCHEMA_ADDRESS,
        schemaVersion: SCHEMA_VERSION,
        about: ABOUT,
        models: [{ id, title: model.title, eventStorming: eventStorming(id, model), ddd: ddd(id, model) }],
    };
}

/** The Blueprint as its file holds it. */
export const blueprintText = (blueprint: Blueprint): string => `${JSON.stringify(blueprint, null, 2)}\n`;

/** The file name of the Blueprint of a Model with this Title. */
export const blueprintFileName = (title: string | null): string => `${fileSlug(title)}.blueprint.json`;

/** An ID in the Blueprint: IDs are unique only within one Model. */
const idIn = (modelId: string) => (id: string) => `${modelId}/${id}`;

function eventStorming(modelId: string, model: Model): EventStormingSection {
    const { elements, links } = model;
    // The original's own Gaps are marked too, because its Model isn't in the Blueprint.
    const originals = elements.filter((e) => e.original && !e.original.removed);
    const gaps = [...gapsOf(model), ...originals.flatMap(gapsInFields)];

    const idOf = idIn(modelId);
    const ofKind = (kind: ElementKind) => elements.filter((e) => e.kind === kind);
    const idsOf = (wanted: (e: Element) => boolean) => elements.filter(wanted).map((e) => idOf(e.id));
    const isLinked = (from: string, to: string) => links.some((l) => l.from === from && l.to === to);

    /** The Elements of a kind that a Link leads to from `e`, or from which one leads to `e`. */
    const to = (e: Element, kind: ElementKind) => idsOf((x) => x.kind === kind && isLinked(e.id, x.id));
    const from = (e: Element, ...kinds: ElementKind[]) => idsOf((x) => kinds.includes(x.kind) && isLinked(x.id, e.id));

    const named = (e: Element): Named => ({
        id: idOf(e.id),
        name: e.label,
        ...(e.role && { role: e.role }),
        ...(e.original && { refersTo: idIn(`m${e.original.model}`)(e.original.element) }),
    });

    const handled = (handler: Element) => {
        const commands = new Set(ofKind("command").flatMap((c) => (c.handledBy === handler.id ? [c.id] : [])));
        return {
            handles: idsOf((e) => commands.has(e.id)),
            produces: idsOf((e) => e.kind === "domain_event" && !!e.resultsFrom && commands.has(e.resultsFrom)),
        };
    };

    /** The marks of an Element, or of one of its fields. */
    const marks = (e: Element, field?: Field): { marks?: Mark[] } => {
        const found = gaps
            .filter((g) => g.element === e.id && g.field === field?.id)
            .map(({ reason }): Mark => ({ mark: "gap", reason }));
        return found.length > 0 ? { marks: found } : {};
    };

    /** The data an Element carries: an empty list for none, and no list while nobody has described it. */
    const fields = (e: Element): { fields?: BlueprintField[] } =>
        e.fields ? { fields: e.fields.map(fieldIn(e)) } : {};

    /** A field of the Element, with the fields inside it if it is a group. */
    const fieldIn =
        (e: Element) =>
        (f: Field): BlueprintField => ({
            name: f.name,
            ...(f.type && f.type !== "group" && { type: TYPE_NAMES[f.type] }),
            ...(f.allowedValues && { values: f.allowedValues }),
            ...(f.identifies && { identifies: f.identifies }),
            ...(f.list && { list: true as const }),
            ...(f.optional && { optional: true as const }),
            ...(f.fields && { fields: f.fields.map(fieldIn(e)) }),
            ...marks(e, f),
        });

    /** The Actors who see the Read Model, once for each Command they issue based on it. */
    const seenBy = (readModel: Element) =>
        ofKind("actor").flatMap((actor) => {
            const seen = links.filter((l) => l.from === readModel.id && l.to === actor.id);
            const toIssue = elements.filter((e) => seen.some((l) => l.command === e.id));
            return [
                ...(seen.some((l) => !l.command) ? [{ actor: idOf(actor.id) }] : []),
                ...toIssue.map((command) => ({ actor: idOf(actor.id), toIssue: idOf(command.id) })),
            ];
        });

    return {
        actors: ofKind("actor").map((e) => ({
            ...named(e),
            issues: to(e, "command"),
            sees: from(e, "read_model"),
        })),
        commands: ofKind("command").map((e) => ({
            ...named(e),
            issuedBy: from(e, "actor", "policy"),
            // applyChanges sends every Command to one System or Component, unless its original is in another Model.
            ...(e.handledBy && { handledBy: idOf(e.handledBy) }),
            ...fields(e),
            ...marks(e),
        })),
        domainEvents: ofKind("domain_event").map((e) => ({
            ...named(e),
            ...(e.resultsFrom && { resultsFrom: idOf(e.resultsFrom) }),
            updates: to(e, "read_model"),
            triggers: to(e, "policy"),
            ...fields(e),
            ...marks(e),
        })),
        policies: ofKind("policy").map((e) => ({
            ...named(e),
            triggeredBy: from(e, "domain_event"),
            issues: to(e, "command"),
        })),
        readModels: ofKind("read_model").map((e) => ({
            ...named(e),
            builtFrom: from(e, "domain_event"),
            seenBy: seenBy(e),
            ...fields(e),
            ...marks(e),
        })),
        components: ofKind("component").map((e) => ({ ...named(e), ...handled(e) })),
        systems: ofKind("system").map((e) => ({
            ...named(e),
            ...(e.systemUnderDesign && { systemUnderDesign: true as const }),
            ...handled(e),
        })),
        hotSpots: ofKind("hot_spot").map((e) => ({
            id: idOf(e.id),
            text: e.label,
            ...(e.attachedTo && { attachedTo: idOf(e.attachedTo) }),
        })),
    };
}

function ddd(modelId: string, model: Model): DddSection {
    const idOf = idIn(modelId);
    const idsOf = (elements: Element[]) => elements.map((e) => idOf(e.id));

    const computed = (c: { id: string; from: Element; name: string }): Computed => ({
        id: idOf(c.id),
        from: idOf(c.from.id),
        name: c.name,
    });
    /** On every operation, because no steps can be dictated yet. */
    const stepsNotDescribed: { marks: Mark[] } = { marks: [{ mark: "steps not described" }] };

    const serviceOperation = (o: ServiceOperation) => ({
        ...computed(o),
        input: idOf(o.input.id),
        ...(o.calls && { calls: o.calls.map(idOf) }),
        ...(o.publishes && { publishes: idsOf(o.publishes) }),
        ...(o.issues && { issues: idsOf(o.issues) }),
        ...stepsNotDescribed,
    });
    const aggregateOperation = (o: AggregateOperation) => ({
        ...computed(o),
        ...(o.inputs && { inputs: o.inputs.map(({ field, from }) => ({ field: field.name, from: idOf(from.id) })) }),
        handsOver: idsOf(o.handsOver),
        ...stepsNotDescribed,
    });
    const domain = ({ aggregate, repository }: Module["domain"]) => ({
        ...(aggregate && {
            aggregate: { ...computed(aggregate), operations: aggregate.operations.map(aggregateOperation) },
        }),
        ...(repository && { repository: { ...computed(repository), operations: repository.operations } }),
    });

    return {
        modules: modulesOf(model).map((m) => ({
            ...computed(m),
            application: {
                applicationServices: m.application.services.map((service) => ({
                    ...computed(service),
                    operations: service.operations.map(serviceOperation),
                })),
                readModels: idsOf(m.application.readModels).map((from) => ({ from })),
            },
            domain: domain(m.domain),
        })),
    };
}
