// The Blueprint (ADR 0017): a Model as one JSON file from which a coding agent builds an
// application. It is a format of its own, described by `schemas/blueprint/1.json`. A property added
// here is added and explained there too. Every list follows the order of the Model's Elements, so the
// same Model gives a byte-identical file.

import type { Field, FieldType } from "./fields";
import { fileSlug } from "./file-name";
import { type GapReason, gapsOf } from "./gaps";
import type { Element, ElementKind, Model, Role } from "./model";

/** Rises only when existing readers would break; an addition keeps it (ADR 0017). */
const SCHEMA_VERSION = 1;

/** Always the address at dictastorm.de, whichever server made the Blueprint. */
const SCHEMA_ADDRESS = `https://dictastorm.de/app/schemas/blueprint/${SCHEMA_VERSION}.json`;

/** For a coding agent that can't open the schema's address. */
const ABOUT = [
    "This Blueprint describes one application. 'eventStorming' says what happens in it: who issues which Command, what handles it, and which Domain Events result.",
    "Each fact stands in one place. Other places refer to it by ID.",
    "A Link is written at both ends, for example 'issuedBy' and 'issues'. Both always say the same.",
    "Marks say what is unknown. 'gap': the structure is undecided. Ask, don't invent. A call that reaches a gap fails with an error.",
    "A Hot Spot is an open question of the people who made the Model. Ask, don't invent. An empty list means 'deliberately nothing'.",
    "'fields' is the data that a Command, Domain Event or Read Model carries. A field is required unless it says 'optional', and holds several values if it says 'list'. A field with 'fields' of its own is a group.",
    "'role' says where the process starts ('trigger') and where it ends ('outcome').",
    "The System with 'systemUnderDesign' is the application to build, and the Components are its parts. Every other System is outside it.",
].join("\n");

export interface Mark {
    mark: "gap";
    reason: GapReason;
}

interface Named {
    id: string;
    name: string;
    /** Left out for an Element that is neither a Trigger nor an Outcome. */
    role?: NonNullable<Role>;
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
    commands: (Named & { issuedBy: string[]; handledBy: string; fields?: BlueprintField[]; marks?: Mark[] })[];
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

export interface Blueprint {
    $schema: string;
    schemaVersion: number;
    about: string;
    models: { id: string; title: string | null; eventStorming: EventStormingSection }[];
}

/** The Blueprint of the Model with this number in its Room. */
export function blueprintOf(number: number, model: Model): Blueprint {
    const id = `m${number}`;
    return {
        $schema: SCHEMA_ADDRESS,
        schemaVersion: SCHEMA_VERSION,
        about: ABOUT,
        models: [{ id, title: model.title, eventStorming: eventStorming(id, model) }],
    };
}

/** The Blueprint as its file holds it. */
export const blueprintText = (blueprint: Blueprint): string => `${JSON.stringify(blueprint, null, 2)}\n`;

/** The file name of the Blueprint of a Model with this Title. */
export const blueprintFileName = (title: string | null): string => `${fileSlug(title)}.blueprint.json`;

function eventStorming(modelId: string, model: Model): EventStormingSection {
    const { elements, links } = model;
    const gaps = gapsOf(model);

    /** An Element's ID in the Blueprint: Element IDs are unique only within one Model. */
    const idOf = (id: string) => `${modelId}/${id}`;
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
            // applyChanges sends every Command to one System or Component.
            handledBy: idOf(e.handledBy!),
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
