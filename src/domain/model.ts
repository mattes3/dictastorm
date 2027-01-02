// The event storming Model (process level, with Components for design level) and the changes Claude proposes to it.
// Terms follow GLOSSARY.md.

import type { Result } from "ts-results-es";
import {
    type ActorOriginDescription,
    actorFieldProblems,
    type InvalidActorOrigin,
    type KnownElsewhere,
    type SuppliedElsewhere,
    setActorOrigin,
    settleActorOrigins,
    withActorOriginsMoved,
    withoutActorOriginsOf,
} from "./actors";
import {
    addRejection,
    addRule,
    addStep,
    changeRule,
    changeStep,
    type InvalidRule,
    moveStep,
    type PlaceDescription,
    type RuleDescription,
    removeRejection,
    removeRule,
    removeStep,
    samePlace,
    sentencesOf,
    withoutPlaces,
} from "./business-rules";
import {
    type AnyFieldDescription,
    addDddElement,
    aggregateDetails,
    changeDddElement,
    checkNewId,
    checkSameLayer,
    copyHeldFields,
    type DddDescription,
    type DddElement,
    type DddLayer,
    dddElements,
    dddElementsOf,
    dddFieldOwners,
    dddProblems,
    type FieldDetails,
    type FieldOwner,
    type FieldPart,
    type FieldPlace,
    fieldOwners,
    type InvalidDddElement,
    identifiableIn,
    identifiables,
    isDictated,
    isLinked,
    lookupFieldOwner,
    moveDddElement,
    neededFrom,
    removeDddElement,
    removeDddElementsOf,
    removeOperation,
    returnedFieldOwner,
    type StorageStyle,
    setKeepsData,
    setOnlyOne,
    setStorageStyle,
    shownFields,
    splitDescription,
    tidied,
    undecidedAgain,
    unstoredBy,
    withFieldDetails,
    withFieldsOf,
    withHeld,
    withoutAggregate,
    withoutHeld,
} from "./ddd";
import {
    type EventOriginDescription,
    eventOriginOf,
    type InvalidEventOrigin,
    setEventOrigin,
    settleEventOrigins,
} from "./event-origins";
import {
    type ImpliedField,
    type InvalidImpliedField,
    impliedFieldProblems,
    setImpliedField,
    withOwnIdsKept,
} from "./event-sourcing";
import {
    addField,
    allFields,
    changeField,
    type Field,
    type InvalidField,
    idThere,
    isFromOtherModel,
    removeField,
} from "./fields";
import type { Module } from "./modules";
import {
    addOperation,
    assignCommand,
    changeOperation,
    dictatedOperations,
    type InvalidOperation,
    type OperationDescription,
    tiesLost,
    withoutTiesOfMoved,
} from "./operations";
import {
    addRead,
    type Creation,
    createEachTimeNow,
    type FieldOrigin,
    fieldsWithoutOrigin,
    type InvalidOrigin,
    noLongerEnding,
    type OriginDescription,
    type ReadDescription,
    type ReturnedValue,
    removeRead,
    setCreation,
    setFieldOrigin,
    setReturns,
    settleOrigins,
    unstoredProblems,
    unstoredProblemsAtOriginal,
    withOtherAggregate,
    withOtherFields,
} from "./origins";
import { newlyPrivate, privateProblems } from "./private-events";
import {
    contextNumberOf,
    fieldsOfOriginal,
    idAtOriginal,
    idReferenceProblem,
    inSameContext,
    isOfOriginal,
    modelName,
    modelOf,
    modelsReferringTo,
    type NamedContext,
    type Original,
    originalOf,
    REFERRING_KINDS,
    type Reference,
    type RoomModel,
    seenFrom,
    withActorsElsewhere,
    withOriginalComponents,
} from "./references";
import type { WholeComponent } from "./whole-components";
import { capitalized, kindName, sameWord } from "./words";

export const ELEMENT_KINDS = [
    "domain_event",
    "command",
    "actor",
    "policy",
    "read_model",
    "system",
    "component",
    "hot_spot",
] as const;
export type ElementKind = (typeof ELEMENT_KINDS)[number];

export type Role = "trigger" | "outcome" | null;

export interface Element {
    id: string;
    kind: ElementKind;
    label: string;
    role: Role;
    /** Hot Spot only: the Element it is attached to; absent or null when free-floating. */
    attachedTo?: string | null;
    /** Command only: the one System or Component that handles it. */
    handledBy?: string | null;
    /** Domain Event only: the Command it results from. */
    resultsFrom?: string | null;
    /** Domain Event only: it never leaves the Component that produces it (ADR 0025). */
    private?: boolean;
    /** System only: marks the System under Design. */
    systemUnderDesign?: boolean;
    /** System only. Never stored: `resolveReferences` sets it, if the System is a Bounded Context of the Room. */
    boundedContext?: NamedContext;
    /** Component and Policy only: the number of the Module it belongs to, which may be gone by now (`withModulesOf`). */
    module?: number;
    /** Never stored: `resolveReferences` sets it, together with the Module of a Component's original. */
    moduleName?: string;
    /** Hot Spot only: the question asking what the System under Design is called. */
    asksSystemUnderDesignName?: boolean;
    /**
     * Actor: what the application knows about them (ADR 0028); left out while nobody has said it.
     * Command, Domain Event and Read Model: the data it carries (ADR 0013). Empty when a Modeler
     * said that it carries no data; left out while no fields are described.
     */
    fields?: Field[];
    /**
     * Command, Domain Event, Read Model and Component only: its original in another Model of the Room (ADR 0015).
     * Then the label is the name the original had when the reference was made, and there are no fields here.
     */
    reference?: Reference;
    /** Never stored: `resolveReferences` sets it, together with the original's name and fields. */
    original?: Original;
    /**
     * Never stored. Component: the other Models of its Bounded Context that have an original of the same name. Command:
     * those that have one of the same name for the same Component.
     */
    alsoDescribedIn?: { model: number; title: string | null }[];
    /** Actor only, never stored: what the Room's other Models say about an Actor of the same name (ADR 0028). */
    knownElsewhere?: KnownElsewhere[];
    /**
     * Actor only, never stored: the names of the fields that a dictated origin takes from Models that don't count now.
     * Another Model may say the same field.
     */
    formerlyKnownBy?: Pick<Field, "id" | "name">[];
    /** Command and Read Model only, never stored: what the Actors of the Room's other Models supply for it (ADR 0028). */
    suppliedElsewhere?: SuppliedElsewhere[];
    /** Component only, never stored: all of it, if other Models of its Bounded Context describe a part of it. */
    whole?: WholeComponent;
}

/**
 * A Link that is stored as such. The Links Command → System/Component and
 * System/Component → Domain Event are not stored here: they are recorded on the
 * Command (`handledBy`) and the Domain Event (`resultsFrom`), because the generator needs to know which Command a
 * Domain Event results from (SPEC §5.4, §7.3).
 */
export interface Link {
    from: string;
    to: string;
    /**
     * Read Model → Actor only, optional: the Command the Actor issues based on that
     * information. The generator draws an Actor once per Command they issue, and
     * this says which copy the Read Model feeds.
     */
    command?: string;
}

export interface Model {
    title: string | null;
    /** A Modeler typed the Title on the page, and no Statement has set it since (ADR 0036). */
    titleTyped?: true;
    elements: Element[];
    links: Link[];
    /** The dictation language of the last Statement that changed a field, for the counts on the stickies. */
    fieldsLanguage?: string;
    /** The dictation language of the last processed Statement, for the example sentences; missing before the first. */
    dictationLanguage?: string;
    /** What Modelers dictated on the DDD Layer (ADR 0012); left out while there is nothing. */
    ddd?: DddLayer;
}

export type Change =
    | {
          op: "add_element";
          id: string;
          kind: ElementKind;
          label: string;
          role?: Role;
          attachedTo?: string | null;
          systemUnderDesign?: boolean;
      }
    | { op: "rename_element"; id: string; label: string }
    | { op: "remove_element"; id: string }
    | { op: "add_link"; from: string; to: string; command?: string | null }
    | { op: "remove_link"; from: string; to: string; command?: string | null }
    | { op: "set_role"; id: string; role: Role }
    /** Whether the Domain Event never leaves the Component that produces it. */
    | { op: "set_private"; id: string; private: boolean }
    | { op: "set_title"; title: string | null }
    /** `module`: the number of a Module of this Model's Bounded Context, or 0 for none. */
    | { op: "set_module"; id: string; module: number }
    /**
     * `of`: an Element that carries data, an Actor, a DDD Element, a dictated operation, or a Component, for its aggregate.
     * `part` says which fields of it; without it, the inputs of an operation or a factory, and the data of all others.
     * The inputs of a Read Model are what it is found by, and the result of a Command is what it returns and nobody stores.
     */
    | ({ op: "add_field"; id: string; of: string; part?: FieldPart; parent?: string | null } & AnyFieldDescription)
    | ({ op: "change_field"; id: string } & AnyFieldDescription)
    | { op: "remove_field"; id: string }
    | { op: "copy_fields"; from: string; to: string }
    | { op: "set_carries_no_data"; id: string; carriesNoData: boolean }
    | { op: "set_reference"; id: string; model: number; original: string }
    | { op: "end_reference"; id: string }
    | ({ op: "add_ddd_element"; id: string; belongsTo: string } & DddDescription)
    | ({ op: "change_ddd_element"; id: string } & DddDescription)
    /** With the ID of a Component, it moves the details of its aggregate. */
    | { op: "move_ddd_element"; id: string; belongsTo: string }
    | { op: "remove_ddd_element"; id: string }
    | { op: "set_keeps_data"; id: string; keepsData: boolean }
    /** There is never more than one aggregate of this Component, or only one of this Read Model. */
    | { op: "set_only_one"; id: string; onlyOne: boolean }
    /** How the repository of the Component keeps its aggregate; null: nobody has said it. */
    | { op: "set_storage_style"; id: string; storageStyle: StorageStyle | null }
    /** What the operation of the Command does with its aggregate; null: what is computed from its fields. */
    | { op: "set_creation"; command: string; creation: Creation | null }
    /**
     * Where the operation of a Command takes a field of the aggregate or of its Domain Event from, or a Projection a
     * field of its Read Model.
     */
    | ({ op: "set_field_origin" } & OriginDescription)
    /** The operation of a Command or a Policy, or a Projection, uses a Read Model. */
    | ({ op: "add_read" } & ReadDescription)
    | ({ op: "remove_read" } & ReadDescription)
    /** Whether the Command returns this field of its aggregate, which its operation has just generated. */
    | ({ op: "set_returns"; returns: boolean } & ReturnedValue)
    /** Where a Domain Event comes from that no Command produces; null: nobody knows it any more. */
    | ({ op: "set_event_origin" } & EventOriginDescription)
    /** Where a field of a Command comes from when this Actor issues it; null: what is computed counts again. */
    | ({ op: "set_actor_origin" } & ActorOriginDescription)
    /** What a field of the aggregate becomes when the Domain Event is replayed; without a text, that is taken back. */
    | ({ op: "set_implied_field" } & ImpliedField)
    /** `of`: a service, an Entity, a Value Object, or a Component, for its aggregate or, for a finder, its repository. */
    | ({ op: "add_operation"; id: string; of: string; finder?: boolean } & OperationDescription)
    | ({ op: "change_operation"; id: string } & OperationDescription)
    | { op: "remove_operation"; id: string }
    /** Without a service, the computed Application Service has the Command again. */
    | { op: "assign_command"; command: string; service: string | null }
    | ({ op: "add_rule"; id: string } & PlaceDescription & RuleDescription)
    | ({ op: "change_rule"; id: string } & RuleDescription)
    | { op: "remove_rule"; id: string }
    /** `before`: the step of the same operation that it goes before; without one, it goes to the end. */
    | ({ op: "add_step"; id: string; text: string; before?: string | null } & PlaceDescription)
    | { op: "change_step"; id: string; text: string }
    | { op: "move_step"; id: string; before?: string | null }
    | { op: "remove_step"; id: string }
    | ({ op: "add_rejection"; name: string } & PlaceDescription)
    | ({ op: "remove_rejection"; name: string } & PlaceDescription);

/** What the summary of a Statement has to say beyond Claude's words, because only the backend knows it for sure. */
export type Note =
    /** A change to the name or the fields of an Element did nothing, because its original is in another Model. */
    | { kind: "changedAtOriginal"; element: string; model: string; component?: true }
    /**
     * What an Element lost here when it was given a reference: its own fields and Value Objects, Links to these
     * Elements, and the Business Rules, steps and Rejections dictated on it. A Component also lost everything else
     * that was dictated on its state: `inside` has the names of its DDD Elements and operations.
     */
    | {
          kind: "droppedForReference";
          element: string;
          model: string;
          fields: string[];
          links: string[];
          valueObjects?: string[];
          sentences?: string[];
          inside?: string[];
          settings?: StateSetting[];
          /** The name of the Module that the Component belonged to here. */
          module?: string;
      }
    /** A Component is no longer one of another Model, and has no state now. */
    | { kind: "endedWithoutState"; element: string; model: string }
    /** An Element, aggregate or Entity was removed that these IDs in this Model, or these other Models, refer to. */
    | { kind: "stillReferredTo"; element: string; fields?: FieldPlace[]; models: string[] }
    /** A Value Object or Entity was removed, so the fields that held it are undecided again. */
    | { kind: "undecidedAgain"; element: string; fields: FieldPlace[] }
    /** A Command or Domain Event moved away from these dictated Application Services and operations. */
    | { kind: "tiesLost"; element: string; to: string[] }
    /** An Element shows other fields since it was given a reference or lost it, and these fields came from there. */
    | { kind: "originLost"; fields: FieldPlace[] }
    /** The operation of the Command makes a new aggregate each time, and did not before. */
    | { kind: "createsEachTime"; command: string; aggregate: string }
    /** The Command left the Component whose aggregate it ended. */
    | { kind: "noLongerEnds"; command: string; aggregate: string }
    /** An Outcome was made private, so it lost that role. */
    | { kind: "noLongerOutcome"; element: string }
    /** A Domain Event was made private that these other Models refer to. */
    | { kind: "privateButReferredTo"; element: string; models: string[] }
    /** A Statement changed or removed a field of an Actor, but these other Models say it, so it still holds. */
    | { kind: "saidElsewhere"; actor: string; field: string; models: string[] };

/** What Modelers said about the state of a Component as a whole. */
export type StateSetting = "keepsNoData" | "onlyOne" | StorageStyle;

const FIELD_CHANGES: ReadonlyArray<Change["op"]> = [
    "add_field",
    "change_field",
    "remove_field",
    "copy_fields",
    "set_carries_no_data",
    "set_reference",
    "end_reference",
];

export class ValidationError extends Error {
    override name = "ValidationError";
}

export const SYSTEM_UNDER_DESIGN_LABEL = "System under Design";

const SYSTEM_UNDER_DESIGN_QUESTION: Record<string, string> = {
    en: "What is the System under Design called?",
    de: "Wie heißt das System under Design?",
};

/** Links stored in `Model.links`, as [from kind, to kind]. */
const PLAIN_LINKS: ReadonlyArray<readonly [ElementKind, ElementKind]> = [
    ["actor", "command"],
    ["domain_event", "policy"],
    ["policy", "command"],
    ["domain_event", "read_model"],
    ["read_model", "actor"],
];

/** The kinds that handle a Command and produce its Domain Events. */
export const HANDLER_KINDS: ReadonlyArray<ElementKind> = ["system", "component"];
export const isHandler = (kind: ElementKind) => HANDLER_KINDS.includes(kind);

/** The kinds that carry data, described by fields. */
const DATA_KINDS: ReadonlyArray<ElementKind> = ["command", "domain_event", "read_model"];
export const carriesData = (kind: ElementKind) => DATA_KINDS.includes(kind);

/** The kinds whose fields can be described. Those of an Actor say what the application knows about them. */
const FIELD_KINDS: ReadonlyArray<ElementKind> = [...DATA_KINDS, "actor"];
export const mayHaveFields = (kind: ElementKind) => FIELD_KINDS.includes(kind);

/** Whether the Model has a Component. Until then, it says nothing about how the application is built. */
export const isDesignLevel = (model: Model): boolean => model.elements.some((e) => e.kind === "component");

const ALLOWED_LINKS_TEXT =
    "Actor → Command, Command → System or Component, System or Component → Domain Event, Domain Event → Policy, " +
    "Policy → Command, Domain Event → Read Model, Read Model → Actor";

const ROLE_KINDS: Record<"trigger" | "outcome", ReadonlyArray<ElementKind>> = {
    trigger: ["domain_event", "actor", "command"],
    outcome: ["domain_event", "read_model", "command"],
};

/**
 * Whether two Links are the same Link: the same ends and the same Command named, or none. The
 * Model holds each Link once.
 */
export function sameLink(a: Link, b: Link): boolean {
    return a.from === b.from && a.to === b.to && (a.command ?? null) === (b.command ?? null);
}

export function emptyModel(): Model {
    return { title: null, elements: [], links: [] };
}

export interface ApplyOptions {
    /** Language of the dictation (e.g. "en", "de"), for texts the backend writes itself. */
    language?: string;
    /** The Model's number, and the Models of its Room as they are now: the only ones it can refer to. */
    room?: { number: number; models: RoomModel[] };
}

/** What applying a change list needs besides the Model, and what it finds out. */
interface Applying {
    /** This Model's number; null outside a Room, where nothing can be referred to. */
    number: number | null;
    /** The Room's other Models. */
    others: RoomModel[];
    /** All Models of the Room, this one as it was before the changes. */
    models: RoomModel[];
    notes: Note[];
    /** The changes that did nothing, because they belong to an original in another Model. */
    skipped: Set<Change>;
    /** The IDs of what would have been added to such an Element, by the Element it was for. */
    skippedIds: Map<string, Element>;
    /** The IDs of fields that would have been added to a group which another Model said about an Actor. */
    skippedAtActors: Set<string>;
    /** The IDs of the fields that a change described: what they refer to is checked after all changes. */
    described: Set<string>;
    /** What was dictated about where fields come from, and leads nowhere since a reference was given or ended. */
    lostOrigins: FieldOrigin[];
    /** The places and fields whose origin the Statement says. */
    saidOrigins: Pick<FieldOrigin, "of" | "on" | "field">[];
    /** The Elements that got a name, each with the last change that gave it: whether it is taken is checked after all changes. */
    named: Map<string, Change>;
}

/** A Title as kept: trimmed, and null if nothing is left. */
const keptTitle = (title: string | null): string | null => title?.trim() || null;

/**
 * The Model with the Title that a Modeler typed, marked as typed. An empty one takes the Title away, and with it the
 * mark. The Title it already has changes nothing, so it isn't marked either.
 */
export function typeTitle(model: Model, typed: string): Model {
    const title = keptTitle(typed);
    return title === model.title ? model : withTitle(model, { title, ...(title !== null && { titleTyped: true }) });
}

/** The Model's Title as the admin pages and the Model page show it, and as the Admin types it to erase the Model. */
export const shownTitle = (title: string | null): string => title ?? "Untitled";

/** The Model with this Title, typed or not. */
export function withTitle(model: Model, { title, titleTyped }: Pick<Model, "title" | "titleTyped">): Model {
    const { titleTyped: _, ...others } = model;
    return { ...others, title, ...(titleTyped && { titleTyped }) };
}

/** The Model with the Hot Spot of an Agent Question, exactly as the agent wrote it (ADR 0039). */
export const withHotSpot = (
    model: Model,
    { id, label, attachedTo }: { id: string; label: string; attachedTo: string | null },
): Model => ({
    ...model,
    elements: [...model.elements, { id, kind: "hot_spot", label, role: null, ...(attachedTo && { attachedTo }) }],
});

/** The Model without the Hot Spots with these IDs. The Model itself if it has none of them. */
export function withoutHotSpots(model: Model, ids: ReadonlySet<string>): Model {
    const elements = model.elements.filter((e) => e.kind !== "hot_spot" || !ids.has(e.id));
    return elements.length === model.elements.length ? model : { ...model, elements };
}

/**
 * The Model with these Hot Spots of another state of it, as far as it doesn't have them and has the Elements that they
 * are attached to.
 */
export function withHotSpotsKept(model: Model, hotSpots: readonly Element[]): Model {
    const has = (id: string) => model.elements.some((e) => e.id === id);
    const kept = hotSpots.filter((h) => !has(h.id) && (!h.attachedTo || has(h.attachedTo)));
    return kept.length === 0 ? model : { ...model, elements: [...model.elements, ...kept] };
}

/** `applyWithNotes` for a caller that needs only the new Model. */
export const applyChanges = (model: Model, changes: Change[], options: ApplyOptions = {}): Model =>
    applyWithNotes(model, changes, options).model;

/**
 * Applies a change list to a copy of the Model and returns the new Model, with what the summary has to add
 * and whether no change did anything because all of them belong to originals in other Models.
 * Throws a ValidationError, naming the failing change, if any change breaks the
 * domain rules (SPEC §4). The given Model is never modified.
 */
export function applyWithNotes(
    model: Model,
    changes: Change[],
    { language, room }: ApplyOptions = {},
): { model: Model; notes: Note[]; nothingDone: boolean } {
    const m = structuredClone(model);
    const applying: Applying = {
        number: room?.number ?? null,
        others: room?.models.filter((other) => other.number !== room.number) ?? [],
        models: room?.models ?? [],
        notes: [],
        skipped: new Set(),
        skippedIds: new Map(),
        skippedAtActors: new Set(),
        described: new Set(),
        lostOrigins: [],
        saidOrigins: [],
        named: new Map(),
    };
    const during = (change: Change, step: () => void) => {
        try {
            step();
        } catch (e) {
            if (e instanceof ValidationError) {
                throw new ValidationError(
                    `change ${changes.indexOf(change) + 1} (${JSON.stringify(change)}): ${e.message}`,
                );
            }
            throw e;
        }
    };
    for (const change of changes) during(change, () => applyChange(m, change, applying));
    // The last one first, so that the error names the change that took a name, and not the one that had it before.
    for (const [id, change] of [...applying.named].reverse()) {
        during(change, () => checkUniqueLabel(m, id, applying, room?.models ?? []));
    }
    checkRoles(m);
    checkReadModelCommands(m);
    ensureSystemUnderDesign(m, language ?? "en");
    if (language && changes.some((c) => FIELD_CHANGES.includes(c.op) && !applying.skipped.has(c))) {
        m.fieldsLanguage = language;
    }
    if (language) m.dictationLanguage = language;
    checkOutcomeCommands(m);
    checkOutcomeDomainEvents(m);
    const ties = withoutTiesOfMoved(model, m);
    const lostTies = tiesLost(m, ties);
    m.ddd = ties;
    const noLongerEnds = noLongerEnding(model, m, (command) =>
        changes.some((c) => c.op === "set_creation" && c.command === command),
    );
    for (const { command } of noLongerEnds) m.ddd = checked(setCreation(m, { command: command.id, creation: null }));
    const origins = settleOrigins(
        model,
        withComponents(m, applying),
        (e) => fieldsAnywhere(m, e, applying),
        (o) => applying.saidOrigins.some((said) => said.field === o.field && samePlace(said, o)),
    );
    m.ddd = origins.layer;
    const eventOrigins = settleEventOrigins(model, m);
    m.ddd = eventOrigins.layer;
    const actorOrigins = settleActorOrigins(model, withActorsElsewhere(m, applying.models, applying.number), (e) =>
        neededAnywhere(m, e, applying),
    );
    m.ddd = actorOrigins.layer;
    m.ddd = withOwnIdsKept(model, m);
    tidyDddLayer(m);
    checkDddLayer(m, [
        ...origins.problems,
        ...eventOrigins.problems,
        ...actorOrigins.problems,
        ...impliedFieldProblems(model, withComponents(m, applying)),
        ...settleIdReferences(model, m, applying),
        ...actorFieldProblems(m),
        ...newUnstoredProblems(model, m, applying),
    ]);
    checkPrivateDomainEvents(m);
    const withoutOrigin = fieldsWithoutOrigin(m, applying.lostOrigins);
    return {
        model: m,
        notes: [
            ...applying.notes,
            ...lostTies.map((note): Note => ({ kind: "tiesLost", ...note })),
            ...noLongerEnds.map(
                ({ command, component }): Note => ({
                    kind: "noLongerEnds",
                    command: command.label,
                    aggregate: component.label,
                }),
            ),
            ...(withoutOrigin.length > 0 ? [{ kind: "originLost" as const, fields: withoutOrigin }] : []),
            ...undecidedAgain(model, m).map((note): Note => ({ kind: "undecidedAgain", ...note })),
            ...stillReferredTo(model, m, room),
            ...privateButReferredTo(model, m, room),
            ...stillSaidElsewhere(model, withActorsElsewhere(m, applying.models, applying.number)),
            ...createEachTimeNow(withComponents(model, applying), withComponents(m, applying)).map(
                ({ command, component }): Note => ({
                    kind: "createsEachTime",
                    command: command.label,
                    aggregate: component.label,
                }),
            ),
        ],
        nothingDone: changes.length > 0 && changes.every((c) => applying.skipped.has(c)),
    };
}

/** The Model as `ddd.ts`, `origins.ts` and `event-sourcing.ts` need it: with the state of original Components. */
const withComponents = (m: Model, { number, models }: Applying): Model => withOriginalComponents(m, models, number);

/**
 * What this Statement makes wrong about the values that Commands return and nobody stores, also about those of Commands
 * that other Models have for a Component whose original is here. What another Model made wrong is no fault of this
 * Statement.
 */
function newUnstoredProblems(before: Model, m: Model, applying: Applying): string[] {
    const { number, others, models } = applying;
    const now = models.map((other) => (other.number === number ? { ...other, model: m } : other));
    const elsewhere = (room: RoomModel[]) =>
        others
            .filter((other) => !other.takenOff)
            .flatMap(({ number, model }) =>
                unstoredProblemsAtOriginal(withOriginalComponents(model, room, number), number),
            );
    const old = new Set([...unstoredProblems(withComponents(before, applying)), ...elsewhere(models)]);
    return [...unstoredProblems(withComponents(m, applying)), ...elsewhere(now)].filter((p) => !old.has(p));
}

/**
 * Settles what the described fields and new copies refer to, now that all changes are made: a Statement may add the
 * Entity after the field. An aggregate, which a change names by its Component, gets its own ID. Returns what is wrong.
 * A reference that is only repeated isn't refused because its aggregate or Entity was removed before.
 */
function settleIdReferences(before: Model, m: Model, { described, others, models, number }: Applying): string[] {
    const details = m.ddd?.fields;
    if (!details) return [];
    const problems: string[] = [];
    const names = new Map(fieldOwners(m).flatMap((o) => allFields(o.fields!).map((f) => [f.id, f.name])));
    const now = models.map((other) => (other.number === number ? { ...other, model: m } : other));
    const settled = details.map((stored) => {
        // An ID refers to the original of a Component, also if the Component got its reference only now.
        const d = stored.refersTo ? { ...stored, refersTo: idAtOriginal(stored.refersTo, number, now) } : stored;
        const old = before.ddd?.fields?.find((f) => f.field === d.field)?.refersTo;
        if (!d.refersTo || (old && !described.has(d.field))) return d;
        const { model, element } = d.refersTo;
        const target = identifiableIn(model === undefined ? m : modelOf(model, others), element);
        if (target) return { ...d, refersTo: { ...d.refersTo, element: target.id } };
        if (old && old.model === model && withoutAggregate(old.element) === withoutAggregate(element)) {
            return { ...d, refersTo: old };
        }
        const problem = described.has(d.field) && idReferenceProblem(names.get(d.field)!, d.refersTo, m, others);
        if (problem) problems.push(problem);
        return d;
    });
    m.ddd = { ...m.ddd, fields: settled };
    return problems;
}

/**
 * For each Element, aggregate and Entity that `after` no longer has: the IDs in `after` and the other Models of the
 * Room that refer to it, if any do.
 */
function stillReferredTo(before: Model, after: Model, room: ApplyOptions["room"]): Note[] {
    const ids = (after.ddd?.fields ?? []).filter((f) => f.refersTo && f.refersTo.model === undefined);
    const referringIds = (id: string): FieldPlace[] => {
        const those = new Set(ids.filter((f) => f.refersTo!.element === id).map((f) => f.field));
        return fieldOwners(after).flatMap(({ name: of, fields }) =>
            allFields(fields!).flatMap(({ id, name }) => (those.has(id) ? [{ name, of }] : [])),
        );
    };
    const referable = (m: Model) => [
        ...m.elements.map(({ id, kind, label: name }) => ({ id, kind, name })),
        ...identifiables(m),
    ];
    const kept = new Set(referable(after).map((e) => `${e.kind} ${e.id}`));
    return referable(before)
        .filter((e) => !kept.has(`${e.kind} ${e.id}`))
        .flatMap((e): Note[] => {
            const fields = referringIds(e.id);
            const referringTo = (element: string) =>
                room ? modelsReferringTo({ model: room.number, element }, room.models) : [];
            // Whoever refers to a Component shows the IDs of its aggregate too, and is named once.
            const component = withoutAggregate(e.id);
            const named = e.id !== component && !kept.has(`component ${component}`) ? referringTo(component) : [];
            const referring = referringTo(e.id).filter((n) => !named.includes(n));
            if (fields.length + referring.length === 0) return [];
            return [
                {
                    kind: "stillReferredTo",
                    element: e.name,
                    ...(fields.length > 0 && { fields }),
                    models: referring.map((n) => nameOf(n, room!.models)),
                },
            ];
        });
}

/** For each Domain Event that is private in `after` and was not before: the other Models that refer to it, if any do. */
const privateButReferredTo = (before: Model, after: Model, room: ApplyOptions["room"]): Note[] =>
    newlyPrivate(before, after).flatMap(({ id, label }): Note[] => {
        const referring = room ? modelsReferringTo({ model: room.number, element: id }, room.models) : [];
        if (referring.length === 0) return [];
        const models = referring.map((n) => nameOf(n, room!.models));
        return [{ kind: "privateButReferredTo", element: label, models }];
    });

type SaidElsewhere = Extract<Note, { kind: "saidElsewhere" }>;

/** For each field that this Model no longer says about an Actor, but other Models do: which ones. */
const stillSaidElsewhere = (before: Model, after: Model): Note[] =>
    before.elements
        .filter((e) => e.kind === "actor")
        .flatMap(({ id, fields = [] }) => {
            const actor = after.elements.find((e) => e.id === id);
            const isGone = (f: Field) => !actor?.fields?.some((now) => sameWord(now.name, f.name));
            return actor ? fields.filter(isGone).flatMap((f) => saidElsewhere(actor, f.name) ?? []) : [];
        });

/** That other Models say this field about the Actor; undefined if none does. */
function saidElsewhere({ label, knownElsewhere = [] }: Element, field: string): SaidElsewhere | undefined {
    const models = knownElsewhere.filter((m) => m.fields.some((f) => sameWord(f.name, field)));
    if (models.length === 0) return undefined;
    return { kind: "saidElsewhere", actor: label, field, models: models.map((m) => modelName(m.model, m.title)) };
}

/**
 * The outermost field of an Actor that the change is about, if another Model says it. Such a change does nothing here
 * (ADR 0028).
 */
function changedAtOtherActor(m: Model, change: Change, applying: Applying): SaidElsewhere | undefined {
    const id =
        change.op === "change_field" || change.op === "remove_field"
            ? change.id
            : change.op === "add_field"
              ? change.parent
              : undefined;
    if (!id || !isFromOtherModel(id)) return undefined;
    for (const actor of withActorsElsewhere(m, applying.models, applying.number).elements) {
        const fields = actor.knownElsewhere?.flatMap((known) => known.fields) ?? [];
        const field = fields.find((f) => allFields([f]).some((inside) => inside.id === id));
        if (field) return saidElsewhere(actor, field.name);
    }
    return undefined;
}

const nameOf = (number: number, models: RoomModel[]): string =>
    modelName(number, modelOf(number, models)?.title ?? null);

/** The IDs of what the change adds something to, or changes, if a Component could have it as a part of its state. */
function statePartsIn(change: Change): string[] {
    switch (change.op) {
        case "rename_element":
        case "set_only_one":
        case "set_keeps_data":
        case "set_storage_style":
        case "change_field":
        case "remove_field":
        case "change_ddd_element":
        case "remove_ddd_element":
        case "change_operation":
        case "remove_operation":
        case "change_rule":
        case "remove_rule":
        case "change_step":
        case "move_step":
        case "remove_step":
            return [change.id];
        case "move_ddd_element":
            return [change.id, change.belongsTo];
        case "add_ddd_element":
            return [change.belongsTo];
        case "add_field":
        case "add_operation":
        case "add_rule":
        case "add_step":
        case "add_rejection":
        case "remove_rejection":
            return [change.of];
        case "copy_fields":
            return [change.to];
        // Every other change is listed, so that nobody forgets a new one that belongs above.
        case "add_element":
        case "remove_element":
        case "add_link":
        case "remove_link":
        case "set_role":
        case "set_private":
        case "set_title":
        case "set_module":
        case "set_carries_no_data":
        case "set_reference":
        case "end_reference":
        case "set_creation":
        case "set_field_origin":
        case "add_read":
        case "remove_read":
        case "set_returns":
        case "set_event_origin":
        case "set_actor_origin":
        case "set_implied_field":
        case "assign_command":
            return [];
    }
}

/** Whether this Model itself has something with this ID, on any Layer. */
const isHere = (m: Model, id: string): boolean =>
    m.elements.some((e) => e.id === id) ||
    isDictated(m, id) ||
    fieldOwner(m, id) !== undefined ||
    [...(m.ddd?.rules ?? []), ...(m.ddd?.steps ?? [])].some((x) => x.id === id);

/** The Component whose state the change is about, if that is dictated at its original in another Model (ADR 0027). */
function stateChangedAtOriginal(m: Model, change: Change, { others, skippedIds }: Applying): Element | undefined {
    const components = m.elements.filter((e) => e.kind === "component" && e.reference);
    if (components.length === 0) return undefined;
    for (const id of statePartsIn(change)) {
        const found =
            components.find((c) => c.id === id) ??
            components.find((c) => c === skippedIds.get(id)) ??
            (isHere(m, id)
                ? undefined
                : components.find((c) => {
                      const original = originalOf(c.reference!, c.kind, others);
                      return original && isOfOriginal(id, original);
                  }));
        if (found) return found;
    }
    return undefined;
}

/**
 * The Element whose name or fields, or the Component whose state, the change is about, if they are those of an original
 * in another Model. Such a change does nothing here (ADR 0015).
 */
function changedAtOriginal(m: Model, change: Change, applying: Applying): Element | undefined {
    const { others, skippedIds } = applying;
    const component = stateChangedAtOriginal(m, change, applying);
    if (component) return component;
    const referring = (id: string) => m.elements.find((e) => e.id === id && e.reference);
    switch (change.op) {
        case "rename_element":
        case "set_carries_no_data":
        case "set_only_one":
            return referring(change.id);
        case "add_field":
            return referring(change.of);
        case "copy_fields":
            return referring(change.to);
        case "change_field":
        case "remove_field":
            if (fieldOwner(m, change.id)) return undefined;
            return (
                skippedIds.get(change.id) ??
                m.elements.find(
                    (e) => e.reference && allFields(originalFields(e, others) ?? []).some((f) => f.id === change.id),
                )
            );
        default:
            return undefined;
    }
}

/** The fields that the Element shows of its original in another Model. */
function originalFields(e: Element, others: RoomModel[]): Field[] | undefined {
    const original = e.reference && originalOf(e.reference, e.kind, others);
    return original ? fieldsOfOriginal(original) : undefined;
}

/** The fields that the Element shows, also those of an original in another Model. */
const fieldsAnywhere = (m: Model, e: Element, { others }: Applying): Field[] | undefined =>
    e.reference ? originalFields(e, others) : shownFields(m, e);

/** What an Actor has to give for the Command or Read Model (`neededFrom`), also if its original is in another Model. */
function neededAnywhere(m: Model, e: Element, applying: Applying): Field[] | undefined {
    if (e.kind !== "read_model") return fieldsAnywhere(m, e, applying);
    const original = e.reference && originalOf(e.reference, e.kind, applying.others);
    if (e.reference && !original) return undefined;
    return original ? neededFrom(original.model.model, original.element) : neededFrom(m, e);
}

/**
 * The fields that the Element shows of its original, as this Model can have them for its own. What a field holds
 * there isn't here, and an ID refers to the same thing as before.
 */
function fieldsForOwn(m: Model, e: Element, applying: Applying): Field[] | undefined {
    const { number, others } = applying;
    if (e.kind === "component") {
        const { fields } = aggregateDetails(withComponents(m, applying), e.id) ?? {};
        return fields && withoutHeld(fields);
    }
    const original = originalOf(e.reference!, e.kind, others);
    const fields = originalFields(e, others);
    return original && fields ? seenFrom(withoutHeld(fields), original.model.number, number) : undefined;
}

/** The name the Element shows: its original's, if it refers to one that is still there. */
const labelOf = (e: Element, others: RoomModel[]): string =>
    (e.reference && originalOf(e.reference, e.kind, others)?.element.label) || e.label;

function applyChange(m: Model, change: Change, applying: Applying): void {
    const { others, skippedAtActors } = applying;
    const said = changedAtOtherActor(m, change, applying);
    if (said || ("id" in change && skippedAtActors.has(change.id))) {
        applying.skipped.add(change);
        if (change.op === "add_field") skippedAtActors.add(change.id);
        if (
            said &&
            !applying.notes.some((n) => n.kind === said.kind && n.actor === said.actor && n.field === said.field)
        )
            applying.notes.push(said);
        return;
    }
    const elsewhere = changedAtOriginal(m, change, applying);
    if (elsewhere) {
        applying.skipped.add(change);
        if ("id" in change && change.op.startsWith("add_")) applying.skippedIds.set(change.id, elsewhere);
        const element = labelOf(elsewhere, others);
        if (!applying.notes.some((n) => n.kind === "changedAtOriginal" && n.element === element)) {
            const original = originalOf(elsewhere.reference!, elsewhere.kind, others);
            const model = nameOf(original?.model.number ?? elsewhere.reference!.model, others);
            applying.notes.push({
                kind: "changedAtOriginal",
                element,
                model,
                ...(elsewhere.kind === "component" && { component: true as const }),
            });
        }
        return;
    }
    switch (change.op) {
        case "add_element":
            applying.named.set(change.id, change);
            return addElement(m, change);
        case "rename_element": {
            const e = find(m, change.id);
            e.label = requireLabel(change.label);
            applying.named.set(e.id, change);
            return;
        }
        case "remove_element":
            return removeElement(m, change.id);
        case "add_link":
            return addLink(m, change.from, change.to, change.command ?? null);
        case "remove_link":
            return removeLink(m, change.from, change.to, change.command ?? null);
        case "set_role": {
            const e = find(m, change.id);
            checkRoleKind(e.kind, change.role);
            e.role = change.role;
            return;
        }
        case "set_private":
            return setPrivate(m, change, applying);
        case "set_module":
            return setModule(m, change, applying);
        case "set_title": {
            m.title = keptTitle(change.title);
            delete m.titleTyped;
            return;
        }
        case "add_field": {
            const owner = findFieldOwnerByItsId(m, change.of, change.part);
            if (typeof change.id !== "string" || change.id.trim() === "") {
                throw new ValidationError("a field needs an ID");
            }
            const taken = fieldOwner(m, change.id);
            if (taken) throw new ValidationError(`a field with ID "${change.id}" already exists, in "${taken.id}"`);
            checkParentHoldsNothing(m, owner, change.parent);
            const { description, ...details } = checked(splitDescription(change));
            setFields(m, owner, checked(addField(owner.fields ?? [], change.id, description, change.parent)));
            setDetails(m, change.id, details, applying);
            return;
        }
        case "change_field": {
            const { owner, fields } = findFieldOwner(m, change.id);
            const { description, ...details } = checked(splitDescription(change));
            const field = allFields(fields).find((f) => f.id === change.id)!;
            checked(checkSameLayer(m, owner, field, { type: description.type, holds: details.holds }));
            setFields(m, owner, checked(changeField(fields, change.id, description)));
            setDetails(m, change.id, details, applying);
            return;
        }
        case "remove_field": {
            const { owner, fields } = findFieldOwner(m, change.id);
            // Without its last field, nothing is described; "carries no data" is only ever dictated.
            setFields(m, owner, removeField(fields, change.id));
            return;
        }
        case "copy_fields": {
            const from = findFieldOwnerByItsId(m, change.from);
            const to = findFieldOwnerByItsId(m, change.to);
            const referring = m.elements.find((e) => e.id === from.id && e.reference);
            // What a field of another Model holds isn't here.
            const fields = referring ? (fieldsForOwn(m, referring, applying) ?? []) : withHeld(m, from.fields ?? []);
            if (fields.length === 0) throw new ValidationError(`"${from.id}" has no fields to copy`);
            copyInto(m, to, fields);
            return;
        }
        case "set_carries_no_data": {
            const called = dddFieldOwners(m, change.id).find((owner) => owner.part === "inputs");
            if (called) {
                if (change.carriesNoData) setFields(m, called, []);
                else if (called.fields?.length === 0) setFields(m, called, undefined);
                return;
            }
            const e = findDataElement(m, change.id);
            if (change.carriesNoData) e.fields = [];
            else if (e.fields?.length === 0) delete e.fields;
            tidyDddLayer(m);
            return;
        }
        case "add_ddd_element":
            m.ddd = checked(addDddElement(m, change));
            return;
        case "change_ddd_element":
            m.ddd = checked(changeDddElement(m, change));
            return;
        case "move_ddd_element":
            m.ddd = checked(moveDddElement(m, change));
            return;
        case "remove_ddd_element":
            m.ddd = checked(removeDddElement(m, change.id));
            tidyDddLayer(m);
            return;
        case "set_keeps_data":
            m.ddd = checked(setKeepsData(m, change.id, change.keepsData));
            return;
        case "set_only_one":
            m.ddd = checked(setOnlyOne(m, change.id, change.onlyOne));
            tidyDddLayer(m);
            return;
        case "set_storage_style":
            m.ddd = checked(setStorageStyle(m, change.id, change.storageStyle));
            tidyDddLayer(m);
            return;
        case "set_creation":
            m.ddd = checked(setCreation(m, change));
            return;
        case "set_field_origin":
            m.ddd = checked(setFieldOrigin(withComponents(m, applying), change, (e) => fieldsAnywhere(m, e, applying)));
            // The new one is the last.
            if (change.from) applying.saidOrigins.push(...(m.ddd.origins ?? []).slice(-1));
            return;
        case "add_read":
            m.ddd = checked(addRead(m, change));
            return;
        case "remove_read":
            m.ddd = checked(removeRead(m, change));
            return;
        case "set_returns":
            m.ddd = checked(setReturns(withComponents(m, applying), change));
            return;
        case "set_event_origin":
            m.ddd = checked(setEventOrigin(m, change));
            return;
        case "set_actor_origin":
            m.ddd = checked(setActorOrigin(m, change, (e) => neededAnywhere(m, e, applying)));
            return;
        case "set_implied_field":
            m.ddd = checked(setImpliedField(withComponents(m, applying), change));
            tidyDddLayer(m);
            return;
        case "add_operation":
            checked(checkNewId(m, change.id));
            m.ddd = checked(addOperation(m, change));
            return;
        case "change_operation":
            m.ddd = checked(changeOperation(m, change));
            return;
        case "remove_operation":
            m.ddd = checked(removeOperation(m, change.id));
            tidyDddLayer(m);
            return;
        case "assign_command":
            m.ddd = checked(assignCommand(m, change));
            return;
        case "add_rule":
            m.ddd = checked(addRule(m, change));
            return;
        case "change_rule":
            m.ddd = checked(changeRule(m, change));
            return;
        case "remove_rule":
            m.ddd = checked(removeRule(m, change.id));
            return;
        case "add_step":
            m.ddd = checked(addStep(m, change));
            return;
        case "change_step":
            m.ddd = checked(changeStep(m, change));
            return;
        case "move_step":
            m.ddd = checked(moveStep(m, change));
            return;
        case "remove_step":
            m.ddd = checked(removeStep(m, change.id));
            return;
        case "add_rejection":
            m.ddd = checked(addRejection(m, change));
            return;
        case "remove_rejection":
            m.ddd = checked(removeRejection(m, change));
            return;
        case "set_reference":
            applying.named.set(change.id, change);
            return setReference(m, change, applying);
        case "end_reference":
            applying.named.set(change.id, change);
            return endReference(m, change.id, applying);
        default:
            throw new ValidationError(`unknown operation ${JSON.stringify((change as { op: unknown }).op)}`);
    }
}

/** Says on the DDD Layer what a described field holds or refers to. A reference to this Model names no Model. */
function setDetails(
    m: Model,
    field: string,
    { holds, refersTo }: Omit<FieldDetails, "field">,
    { number, described }: Applying,
): void {
    described.add(field);
    const reference = refersTo?.model === number ? refersTo && { element: refersTo.element } : refersTo;
    m.ddd = withFieldDetails(m, { field, holds, refersTo: reference });
}

/** Adds copies of these fields after those of `to`, under IDs that are free in the Model. Returns the ID of each copy. */
function copyInto(m: Model, to: FieldOwner, from: Field[]): ReadonlyMap<string, string> {
    const copies = new Map<string, string>();
    const taken = new Set(fieldOwners(m).flatMap((owner) => allFields(owner.fields ?? []).map((f) => f.id)));
    const { fields, details } = copyHeldFields(from, to.fields ?? [], (id) => {
        const copy = firstFree(`${to.id}.${idThere(id)}`, (free) => taken.has(free));
        taken.add(copy);
        // What two fields hold is copied twice, and either copy will do.
        if (!copies.has(id)) copies.set(id, copy);
        return copy;
    });
    setFields(m, to, fields);
    for (const copied of details) m.ddd = withFieldDetails(m, copied);
    return copies;
}

/** Gives something these fields; undefined when none are described any more. */
function setFields(m: Model, owner: FieldOwner, fields: Field[] | undefined): void {
    if (owner.is === "operation" && owner.part === "result" && fields && fields.length > 1) {
        throw new ValidationError(
            `the operation "${owner.id}" returns at most one result and already has one; change that field, or put ` +
                "several values into a group or a Value Object",
        );
    }
    if (owner.is === "element") {
        const e = find(m, owner.id);
        if (fields) e.fields = fields;
        else delete e.fields;
    } else {
        m.ddd = withFieldsOf(m, owner, fields);
    }
    tidyDddLayer(m);
}

/** Takes away what the DDD Layer says about something that is gone, so that a new field never inherits it. */
function tidyDddLayer(m: Model): void {
    const ddd = tidied(m);
    if (ddd) m.ddd = ddd;
    else delete m.ddd;
}

function checkDddLayer(m: Model, others: string[]): void {
    // Every problem at once, so that one retry can fix them all.
    const problems = [...dddProblems(m), ...others];
    if (problems.length > 0) throw new ValidationError(problems.join("\n"));
}

/** A field that holds an Entity or a Value Object has no fields of its own to add to. */
function checkParentHoldsNothing(m: Model, owner: FieldOwner, parent: string | null | undefined): void {
    const field = withHeldInside(m, owner).find((f) => f.id === parent);
    if (!field?.held) return;
    throw new ValidationError(
        `the field "${field.name}" holds "${field.held.name}" (ID "${field.held.id}"); add the field to that one instead`,
    );
}
const withHeldInside = (m: Model, owner: FieldOwner) => allFields(withHeld(m, owner.fields ?? []));

/** What a Component loses besides its fields and Business Rules when its original describes its state from now on. */
function stateBesidesFields(m: Model, component: string): { inside: string[]; settings: StateSetting[] } {
    const parts = dddElementsOf(m, component);
    const owners = [component, ...parts.map((d) => d.id)];
    const { keepsNoData, onlyOne, storageStyle } = aggregateDetails(m, component) ?? {};
    return {
        inside: [...parts, ...dictatedOperations(m).filter((o) => owners.includes(o.of))].map((x) => x.name),
        settings: [
            ...(keepsNoData ? ["keepsNoData" as const] : []),
            ...(onlyOne ? ["onlyOne" as const] : []),
            ...(storageStyle ? [storageStyle] : []),
        ],
    };
}

/** The sentences dictated on the state of a Component: its Invariants, and what is dictated on what is inside it. */
function sentencesInState(m: Model, component: string): string[] {
    const owners = [component, ...dddElementsOf(m, component).map((d) => d.id)];
    const operations = dictatedOperations(m).filter((o) => owners.includes(o.of));
    return [...owners, ...operations.map((o) => o.id)].flatMap((of) => sentencesOf(m, of));
}

/** Gives, for the ID of a field in `before`, the ID of the first one in `there` with the same name. */
const withSameName =
    (before: Field[], there: Field[]) =>
    (id: string): string | undefined => {
        const name = before.find((f) => f.id === id)?.name;
        return name === undefined ? undefined : there.find((f) => sameWord(f.name, name))?.id;
    };

/** The fields at any depth, but an outermost one first, as when an origin names a field. */
const outermostFirst = (fields: Field[]): Field[] => [...fields, ...allFields(fields)];

/**
 * The Component keeps its Commands, and only its state is that of the original from now on. What is dictated at them about
 * its fields, and what an ID refers to, follows by name. Returns the sentences that are lost.
 */
function giveStateOfOriginal(
    m: Model,
    e: Element,
    before: { fields: Field[]; entities: DddElement[] },
    applying: Applying,
) {
    const { aggregate } = withComponents(m, applying).elements.find((x) => x.id === e.id)!.original!;
    const there = aggregate?.fields ?? [];
    const sameField = withSameName(allFields(before.fields), outermostFirst(there));
    const { layer, lost, lostSentences } = withOtherAggregate(m, e.id, before.fields, sameField);
    applying.lostOrigins.push(...lost);
    const sameEntity = (id: string) => {
        const name = before.entities.find((d) => d.id === id)?.name;
        return name === undefined ? undefined : aggregate?.entities.find((d) => sameWord(d.name, name))?.id;
    };
    m.ddd = {
        ...layer,
        fields: layer.fields?.map((f) => {
            const element = f.refersTo && f.refersTo.model === undefined && sameEntity(f.refersTo.element);
            return element ? { ...f, refersTo: { model: e.reference!.model, element } } : f;
        }),
    };
    return lostSentences;
}

/**
 * Makes the Element refer to its original in another Model of the Room. The reference is kept to the original
 * itself, also if the Element named there only refers to it. From then on the original describes the fields and how
 * the Element is produced or handled, so both go away here. A Component keeps its Commands and loses only its state.
 */
function setReference(m: Model, c: Extract<Change, { op: "set_reference" }>, applying: Applying): void {
    const { number, others, models, notes, lostOrigins } = applying;
    const e = find(m, c.id);
    const insteadAsk = "leave the reference out and add a Hot Spot that asks";
    if (!REFERRING_KINDS.includes(e.kind)) {
        const allowed = REFERRING_KINDS.map(kindName).join(", ");
        throw new ValidationError(`a ${kindName(e.kind)} cannot refer to another Model; allowed: ${allowed}`);
    }
    if (c.model === number) {
        throw new ValidationError(
            `Model ${c.model} is this Model; only an Element of another Model can be referred to`,
        );
    }
    const target = others.find((other) => other.number === c.model);
    if (!target) throw new ValidationError(`there is no other Model ${c.model} in this Room; ${insteadAsk}`);
    const named = target.model.elements.find((x) => x.id === c.original);
    if (named?.kind !== e.kind) {
        throw new ValidationError(
            `there is no ${kindName(e.kind)} with ID "${c.original}" in Model ${c.model}; ${insteadAsk}`,
        );
    }
    const original = originalOf({ model: c.model, element: c.original }, e.kind, others);
    if (!original) {
        throw new ValidationError(
            `"${c.original}" in Model ${c.model} has no original that this Model can refer to; ${insteadAsk}`,
        );
    }
    if (original.element.private) {
        throw new ValidationError(
            `the Domain Event "${original.element.id}" in Model ${original.model.number} is private, so no other Model can ` +
                `refer to it; add no Domain Event "${e.label}" here, and a Hot Spot that asks whether it should stay private`,
        );
    }
    if (e.kind === "component" && !inSameContext(number, original.model.number, models)) {
        throw new ValidationError(
            `the Component "${original.element.id}" is in the Bounded Context "${original.model.boundedContext.name}", and this ` +
                "Model is in another one: a Component can only be referred to within its Bounded Context. Leave the " +
                "reference out and say so in the summary",
        );
    }
    const reference = { model: original.model.number, element: original.element.id };
    const same = m.elements.find(
        (x) => x.id !== e.id && x.reference?.model === reference.model && x.reference.element === reference.element,
    );
    if (same) throw new ValidationError(`"${same.id}" already refers to that original; reuse that Element`);

    if (e.kind === "component") return setReferenceOfComponent(m, e, reference, original, applying);

    const shownBefore = allFields((e.reference ? originalFields(e, others) : shownFields(m, e)) ?? []);
    const neededBefore = neededAnywhere(m, e, applying) ?? [];
    const fields = [e.fields, lookupFieldOwner(m, e.id).fields, unstoredBy(m, e.id)]
        .flatMap((its) => its ?? [])
        .map((f) => f.name);
    const links = dropLinksToHandlerOrProducer(m, e);
    const valueObjects = dddElements(m).flatMap((d) => (d.belongsTo === e.id ? [d.name] : []));
    const implied = (m.ddd?.impliedFields ?? []).filter((i) => i.domainEvent === e.id).map((i) => i.text);
    const sentences = [...sentencesOf(m, e.id), ...[eventOriginOf(m, e.id)?.when ?? []].flat(), ...implied];
    delete e.fields;
    const there = shownFields(original.model.model, original.element) ?? [];
    const sameField = withSameName(shownBefore, outermostFirst(there));
    const followed = withOtherFields({ ...m, ddd: removeDddElementsOf(m, e.id) }, e.id, sameField);
    const neededThere = neededFrom(original.model.model, original.element) ?? [];
    m.ddd = withActorOriginsMoved(followed.layer, e.id, neededBefore, neededThere);
    lostOrigins.push(...followed.lost);
    tidyDddLayer(m);
    e.reference = reference;
    e.label = original.element.label;
    if ([fields, links, valueObjects, sentences].some((lost) => lost.length > 0)) {
        const model = modelName(reference.model, original.model.model.title);
        notes.push({
            kind: "droppedForReference",
            element: e.label,
            model,
            fields,
            links,
            ...(valueObjects.length > 0 && { valueObjects }),
            ...(sentences.length > 0 && { sentences }),
        });
    }
}

/** The part of `setReference` that differs for a Component, once the reference is known to be allowed. */
function setReferenceOfComponent(
    m: Model,
    e: Element,
    reference: Reference,
    original: { model: RoomModel; element: Element },
    applying: Applying,
): void {
    const owned = aggregateDetails(m, e.id)?.fields;
    const shown = withComponents(m, applying);
    const fields = shownFields(shown, { fields: aggregateDetails(shown, e.id)?.fields }) ?? [];
    const entities = dddElementsOf(m, e.id).filter((d) => d.kind === "entity");
    const { inside, settings } = stateBesidesFields(m, e.id);
    const sentences = sentencesInState(m, e.id);
    const module = modulesOf(applying).find((x) => x.number === e.module)?.name;
    delete e.module;
    m.ddd = removeDddElementsOf(m, e.id);
    e.reference = reference;
    e.label = original.element.label;
    sentences.push(...giveStateOfOriginal(m, e, { fields, entities }, applying));
    tidyDddLayer(m);
    const lost = (owned ?? []).map((f) => f.name);
    if (!module && [lost, inside, settings, sentences].every((list) => list.length === 0)) return;
    applying.notes.push({
        kind: "droppedForReference",
        element: e.label,
        model: modelName(reference.model, original.model.model.title),
        fields: lost,
        links: [],
        ...(sentences.length > 0 && { sentences }),
        ...(inside.length > 0 && { inside }),
        ...(settings.length > 0 && { settings }),
        ...(module && { module }),
    });
}

/** The Bounded Context that the Model belongs to; undefined outside a Room. */
const ownContext = ({ number, models }: Applying) => models.find((other) => other.number === number)?.boundedContext;
const modulesOf = (applying: Applying): Module[] => ownContext(applying)?.modules ?? [];

/** Puts a Component or a Policy into a Module of the Model's Bounded Context, or takes it out of its Module. */
function setModule(m: Model, c: Extract<Change, { op: "set_module" }>, applying: Applying): void {
    const e = find(m, c.id);
    const leaveOut = "leave this change out";
    if (e.kind !== "component" && e.kind !== "policy") {
        throw new ValidationError(
            `only a Component or a Policy can belong to a Module, and "${e.id}" is a ${kindName(e.kind)}; ${leaveOut} ` +
                "and say so in the summary",
        );
    }
    if (e.reference) {
        throw new ValidationError(
            `"${e.id}" has its original in Model ${e.reference.model}, and only there it is dictated to which Module it ` +
                `belongs, if any; ${leaveOut} and say so in the summary`,
        );
    }
    if (c.module === 0) {
        delete e.module;
        return;
    }
    if (!modulesOf(applying).some((x) => x.number === c.module)) {
        const context = ownContext(applying);
        throw new ValidationError(
            `there is no Module ${c.module} in the Bounded Context${context ? ` "${context.name}"` : ""} of this Model; ` +
                `${leaveOut} and add a Hot Spot that says to add the Module on the Bounded Contexts page`,
        );
    }
    e.module = c.module;
}

/** Marks a Domain Event as private or takes that back. Whether it can be private is checked after all changes. */
function setPrivate(m: Model, c: Extract<Change, { op: "set_private" }>, { notes }: Applying): void {
    const e = find(m, c.id);
    if (e.kind !== "domain_event") {
        throw new ValidationError(`only a Domain Event can be private, and "${e.id}" is a ${kindName(e.kind)}`);
    }
    if (!c.private) {
        delete e.private;
        return;
    }
    e.private = true;
    if (e.role !== "outcome") return;
    e.role = null;
    notes.push({ kind: "noLongerOutcome", element: e.label });
}

function checkPrivateDomainEvents(m: Model): void {
    const problems = privateProblems(m);
    if (problems.length > 0) throw new ValidationError(problems.join("\n"));
}

/** Takes away the Links that say how the Element is produced or handled, and gives the names at their other ends. */
function dropLinksToHandlerOrProducer(m: Model, e: Element): string[] {
    const labels = (wanted: (x: Element) => boolean) => m.elements.filter(wanted).map((x) => x.label);
    switch (e.kind) {
        case "command": {
            const dropped = labels((x) => x.id === e.handledBy || x.resultsFrom === e.id);
            e.handledBy = null;
            // What handled the Command produced these.
            for (const x of m.elements) if (x.resultsFrom === e.id) x.resultsFrom = null;
            return dropped;
        }
        case "domain_event": {
            const command = m.elements.find((x) => x.id === e.resultsFrom);
            e.resultsFrom = null;
            return labels((x) => !!command && x.id === command.handledBy);
        }
        case "read_model": {
            const from = new Set(m.links.filter((l) => l.to === e.id).map((l) => l.from));
            m.links = m.links.filter((l) => l.to !== e.id);
            return labels((x) => from.has(x.id));
        }
        default:
            return [];
    }
}

/** Makes the Element independent of its original: it keeps the name and gets copies of the fields. */
function endReference(m: Model, id: string, applying: Applying): void {
    const e = find(m, id);
    if (!e.reference) throw new ValidationError(`"${id}" refers to no other Model`);
    const { others } = applying;
    const label = labelOf(e, others);
    if (e.kind === "component") return endReferenceOfComponent(m, e, label, applying);
    const fields = fieldsForOwn(m, e, applying);
    const neededBefore = neededAnywhere(m, e, applying) ?? [];
    delete e.reference;
    e.label = label;
    const copies = fields && copyInto(m, { id, name: label, is: "element", part: "fields" }, fields);
    const copyOf = (field: string) => copies?.get(field);
    const followed = withOtherFields(m, id, copyOf);
    m.ddd = withActorOriginsMoved(followed.layer, id, neededBefore, neededAnywhere(m, e, applying) ?? []);
    tidyDddLayer(m);
    applying.lostOrigins.push(...followed.lost);
}

/** The Component keeps its name and its Commands here, but its state stays at the original. */
function endReferenceOfComponent(m: Model, e: Element, label: string, applying: Applying): void {
    const { others } = applying;
    const fields = aggregateDetails(withComponents(m, applying), e.id)?.fields ?? [];
    const model = originalOf(e.reference!, e.kind, others)?.model.number ?? e.reference!.model;
    const { layer, lost } = withOtherAggregate(m, e.id, fields, () => undefined);
    m.ddd = layer;
    delete e.reference;
    e.label = label;
    tidyDddLayer(m);
    applying.lostOrigins.push(...lost);
    applying.notes.push({ kind: "endedWithoutState", element: label, model: nameOf(model, others) });
}

/** Refuses a Link that says how an Element is produced or handled which has its original in another Model. */
function checkOriginalIsHere(e: Element, how: "handled" | "produced"): void {
    if (!e.reference) return;
    throw new ValidationError(
        `"${e.id}" has its original in Model ${e.reference.model}, and only there it is modeled how it is ${how}; ` +
            "leave this Link out",
    );
}

function addElement(m: Model, c: Extract<Change, { op: "add_element" }>): void {
    if (typeof c.id !== "string" || c.id.trim() === "") throw new ValidationError("an Element needs an ID");
    if (m.elements.some((e) => e.id === c.id) || isDictated(m, c.id))
        throw new ValidationError(`an Element with ID "${c.id}" already exists`);
    if (!ELEMENT_KINDS.includes(c.kind)) {
        throw new ValidationError(`unknown Element kind "${c.kind}"; allowed: ${ELEMENT_KINDS.join(", ")}`);
    }
    const role = c.role ?? null;
    checkRoleKind(c.kind, role);
    const element: Element = { id: c.id, kind: c.kind, label: requireLabel(c.label), role };

    if (c.attachedTo != null) {
        if (c.kind !== "hot_spot") throw new ValidationError("only a Hot Spot can be attached to an Element");
        const target = find(m, c.attachedTo);
        if (target.kind === "hot_spot") throw new ValidationError("a Hot Spot cannot be attached to another Hot Spot");
        element.attachedTo = c.attachedTo;
    }
    if (c.systemUnderDesign) {
        if (c.kind !== "system") throw new ValidationError("only a System can be the System under Design");
        const existing = m.elements.find((e) => e.systemUnderDesign);
        if (existing) {
            throw new ValidationError(
                `there already is a System under Design ("${existing.id}"); rename it instead of adding another`,
            );
        }
        element.systemUnderDesign = true;
    }
    m.elements.push(element);
}

function removeElement(m: Model, id: string): void {
    find(m, id);
    const removed = new Set([id]);
    for (const e of m.elements) if (e.kind === "hot_spot" && e.attachedTo === id) removed.add(e.id);
    m.elements = m.elements.filter((e) => !removed.has(e.id));
    m.ddd = withoutPlaces(removeDddElementsOf(m, id), ({ on }) => on === id);
    tidyDddLayer(m);
    m.links = m.links.filter(
        (l) => !removed.has(l.from) && !removed.has(l.to) && !(l.command && removed.has(l.command)),
    );
    for (const e of m.elements) {
        if (e.handledBy === id) e.handledBy = null;
        if (e.resultsFrom === id) e.resultsFrom = null;
    }
}

function addLink(m: Model, fromId: string, toId: string, commandId: string | null): void {
    const from = find(m, fromId);
    const to = find(m, toId);

    if (from.kind === "command" && isHandler(to.kind)) {
        checkOriginalIsHere(from, "handled");
        if (from.handledBy && from.handledBy !== to.id) {
            throw new ValidationError(
                `Command "${from.id}" already goes to "${from.handledBy}"; every Command goes to exactly one System or Component, ` +
                    "so remove that Link first",
            );
        }
        from.handledBy = to.id;
        return;
    }

    if (isHandler(from.kind) && to.kind === "domain_event") {
        checkOriginalIsHere(to, "produced");
        const handler = kindName(from.kind);
        if (!commandId) {
            throw new ValidationError(
                `a Link ${handler} → Domain Event must name the Command (field \`command\`) that the ${handler} handled`,
            );
        }
        const command = find(m, commandId);
        if (command.kind !== "command") throw new ValidationError(`"${commandId}" is not a Command`);
        checkOriginalIsHere(command, "handled");
        if (command.handledBy && command.handledBy !== from.id) {
            throw new ValidationError(`Command "${commandId}" goes to "${command.handledBy}", not to "${from.id}"`);
        }
        if (to.resultsFrom && to.resultsFrom !== command.id) {
            throw new ValidationError(
                `Domain Event "${to.id}" already results from Command "${to.resultsFrom}"; remove that Link first`,
            );
        }
        command.handledBy = from.id;
        to.resultsFrom = command.id;
        return;
    }

    if (!PLAIN_LINKS.some(([f, t]) => f === from.kind && t === to.kind)) {
        throw new ValidationError(
            `a Link ${kindName(from.kind)} → ${kindName(to.kind)} is not allowed; allowed Links: ${ALLOWED_LINKS_TEXT}. ` +
                "Hot Spots are attached, not linked",
        );
    }
    if (from.kind === "domain_event" && to.kind === "read_model") checkOriginalIsHere(to, "produced");
    if (commandId) {
        if (from.kind !== "read_model" || to.kind !== "actor") {
            throw new ValidationError(
                "only Links System/Component → Domain Event and Read Model → Actor name a Command; use command null for this one",
            );
        }
        if (find(m, commandId).kind !== "command") throw new ValidationError(`"${commandId}" is not a Command`);
    }
    const link: Link = commandId ? { from: fromId, to: toId, command: commandId } : { from: fromId, to: toId };
    if (from.kind === "read_model" && to.kind === "actor") {
        if (commandId) {
            // Now it is known which decision the information is for.
            m.links = m.links.filter((l) => !(l.from === fromId && l.to === toId && !l.command));
        } else {
            const named = m.links.filter((l) => l.from === fromId && l.to === toId && l.command).map((l) => l.command);
            if (named.length > 0) {
                throw new ValidationError(
                    `Read Model "${fromId}" already informs Actor "${toId}" about Command(s) ${named.map((c) => `"${c}"`).join(", ")}; ` +
                        "add a Link naming the Command instead of one naming none",
                );
            }
        }
    }
    if (m.links.some((l) => sameLink(l, link))) {
        const forCommand = commandId ? ` for Command "${commandId}"` : "";
        throw new ValidationError(`the Link "${fromId}" → "${toId}"${forCommand} already exists`);
    }
    m.links.push(link);
}

function removeLink(m: Model, fromId: string, toId: string, commandId: string | null): void {
    const from = find(m, fromId);
    const to = find(m, toId);

    if (from.kind === "command" && isHandler(to.kind)) {
        if (from.handledBy !== to.id) throw new ValidationError(`Command "${fromId}" does not go to "${toId}"`);
        from.handledBy = null;
        return;
    }
    if (isHandler(from.kind) && to.kind === "domain_event") {
        const command = to.resultsFrom ? m.elements.find((e) => e.id === to.resultsFrom) : undefined;
        if (!command || command.handledBy !== from.id) {
            throw new ValidationError(`Domain Event "${toId}" does not result from a Command handled by "${fromId}"`);
        }
        to.resultsFrom = null;
        return;
    }
    const before = m.links.length;
    m.links = m.links.filter(
        (l) => !(l.from === fromId && l.to === toId && (commandId === null || l.command === commandId)),
    );
    if (m.links.length === before) throw new ValidationError(`there is no Link "${fromId}" → "${toId}"`);
    // A Policy that no longer reacts to a Domain Event has no operation for it, and a Read Model no Projection.
    if ((to.kind === "policy" || to.kind === "read_model") && m.ddd) {
        m.ddd = withoutPlaces(m.ddd, ({ of, on }) => of === toId && on === fromId);
        tidyDddLayer(m);
    }
    // What was said about an Actor who no longer issues the Command, or sees the Read Model, doesn't count any more.
    if (from.kind === "read_model" && to.kind === "actor" && !isLinked(m, fromId, toId)) {
        m.ddd = withoutActorOriginsOf(m.ddd ?? {}, toId, fromId);
        tidyDddLayer(m);
    }
    if (from.kind === "actor" && to.kind === "command") {
        m.links = m.links.filter((l) => !(l.to === fromId && l.command === toId));
        m.ddd = withoutActorOriginsOf(m.ddd ?? {}, fromId, toId);
        tidyDddLayer(m);
    }
}

function checkRoleKind(kind: ElementKind, role: Role): void {
    if (role === null) return;
    if (role !== "trigger" && role !== "outcome") throw new ValidationError(`unknown role "${role}"`);
    if (!ROLE_KINDS[role].includes(kind)) {
        const allowed = ROLE_KINDS[role].map(kindName).join(", ");
        throw new ValidationError(`a ${kindName(kind)} cannot be a ${capitalized(role)}; allowed: ${allowed}`);
    }
}

/** A Trigger Actor and the Command they issue form a Trigger together (SPEC §4.5). */
function checkRoles(m: Model): void {
    const byId = new Map(m.elements.map((e) => [e.id, e]));
    for (const e of m.elements) {
        if (e.role !== "trigger") continue;
        if (e.kind === "command") {
            const hasActor = m.links.some(
                (l) => l.to === e.id && byId.get(l.from)?.kind === "actor" && byId.get(l.from)?.role === "trigger",
            );
            if (!hasActor) {
                throw new ValidationError(
                    `Trigger Command "${e.id}" needs a linked Actor who issues it, also marked as Trigger`,
                );
            }
        }
        if (e.kind === "actor") {
            const hasCommand = m.links.some(
                (l) => l.from === e.id && byId.get(l.to)?.kind === "command" && byId.get(l.to)?.role === "trigger",
            );
            if (!hasCommand) {
                throw new ValidationError(
                    `Trigger Actor "${e.id}" needs a linked Command they issue, also marked as Trigger`,
                );
            }
        }
    }
}

/**
 * An Outcome Command leaves the process: it goes to a System other than the System
 * under Design, and nothing comes back from it (no Domain Event results from it). One whose
 * original is in another Model leaves it too.
 */
function checkOutcomeCommands(m: Model): void {
    // Report every broken Outcome Command at once, so one retry can fix them all.
    const problems: string[] = [];
    for (const e of m.elements) {
        if (e.kind !== "command" || e.role !== "outcome") continue;
        const handler = m.elements.find((s) => s.id === e.handledBy);
        if (handler?.kind === "component") {
            problems.push(
                `Outcome Command "${e.id}" goes to Component "${handler.id}", which is part of the System under Design, so it ` +
                    "does not leave the process; only a Command sent to another System can be an Outcome. Set its role to null",
            );
        }
        if (handler?.systemUnderDesign) {
            problems.push(
                `Outcome Command "${e.id}" goes to the System under Design "${handler.id}", so it does not leave the process; ` +
                    "only a Command sent to another System can be an Outcome. Set its role to null, or send it to another System",
            );
        }
        const back = m.elements.find((x) => x.kind === "domain_event" && x.resultsFrom === e.id);
        if (back) {
            problems.push(
                `Outcome Command "${e.id}" does not leave the process: Domain Event "${back.id}" comes back from it. ` +
                    "Set the Command's role to null; if the process ends with that Domain Event, mark the Domain Event as Outcome instead",
            );
        }
    }
    if (problems.length > 0) throw new ValidationError(problems.join("\n"));
}

/**
 * A Domain Event that leads only to Outcome Read Models ends the process, so it is an
 * Outcome too: the Read Models are the Outcome for the user, the Domain Event is the
 * Outcome for other Systems. A private one never leaves its Component, so it is no Outcome.
 */
function checkOutcomeDomainEvents(m: Model): void {
    const byId = new Map(m.elements.map((e) => [e.id, e]));
    const problems: string[] = [];
    for (const e of m.elements) {
        if (e.kind !== "domain_event" || e.role === "outcome" || e.private) continue;
        const next = m.links.filter((l) => l.from === e.id).map((l) => byId.get(l.to));
        if (next.length === 0 || !next.every((x) => x?.kind === "read_model" && x.role === "outcome")) continue;
        problems.push(
            `Domain Event "${e.id}" ends the process: it leads only to Outcome Read Model(s) ` +
                `${next.map((x) => `"${x!.id}"`).join(", ")}. Mark it as Outcome too (set_role "${e.id}" outcome): ` +
                "the Read Model is the Outcome for the user, the Domain Event the Outcome for other Systems",
        );
    }
    if (problems.length > 0) throw new ValidationError(problems.join("\n"));
}

/** A Read Model → Actor Link may only name a Command that Actor issues. */
function checkReadModelCommands(m: Model): void {
    for (const l of m.links) {
        if (!l.command) continue;
        if (!m.links.some((x) => x.from === l.to && x.to === l.command)) {
            throw new ValidationError(
                `Read Model → Actor Link "${l.from}" → "${l.to}" names Command "${l.command}", ` +
                    `but Actor "${l.to}" does not issue it; add the Link "${l.to}" → "${l.command}" or use another Command`,
            );
        }
    }
}

/**
 * Every Command goes to exactly one System or Component; a Command without one goes to the
 * System under Design, which is created as a placeholder when first needed. A Command whose original is
 * in another Model is handled there.
 * While it carries the placeholder label, a Hot Spot attached to it asks what it
 * is called; once it has a real name, that Hot Spot goes away.
 */
function ensureSystemUnderDesign(m: Model, language: string): void {
    const orphans = m.elements.filter((e) => e.kind === "command" && !e.handledBy && !e.reference);
    let sud = m.elements.find((e) => e.systemUnderDesign);
    if (orphans.length > 0 && !sud) {
        sud = {
            id: freeId(m, "system-under-design"),
            kind: "system",
            label: SYSTEM_UNDER_DESIGN_LABEL,
            role: null,
            systemUnderDesign: true,
        };
        m.elements.push(sud);
    }
    for (const c of orphans) c.handledBy = sud!.id;
    if (!sud) return;

    const isPlaceholder = sud.label === SYSTEM_UNDER_DESIGN_LABEL;
    if (!isPlaceholder) {
        m.elements = m.elements.filter((e) => !e.asksSystemUnderDesignName);
    } else if (!m.elements.some((e) => e.asksSystemUnderDesignName)) {
        m.elements.push({
            id: freeId(m, "system-under-design-name"),
            kind: "hot_spot",
            label: SYSTEM_UNDER_DESIGN_QUESTION[language] ?? SYSTEM_UNDER_DESIGN_QUESTION.en!,
            role: null,
            attachedTo: sud.id,
            asksSystemUnderDesignName: true,
        });
    }
}

function freeId(m: Model, base: string): string {
    return firstFree(base, (id) => m.elements.some((e) => e.id === id) || isDictated(m, id));
}

/** The ID `base`, or if it is taken, the first one free of `base-2`, `base-3` and so on. */
export function firstFree(base: string, isTaken: (id: string) => boolean): string {
    let id = base;
    for (let n = 2; isTaken(id); n++) id = `${base}-${n}`;
    return id;
}

/**
 * Every thing appears once in the Model: no two Elements of a kind share a label (Hot Spots excepted). An Element
 * with an original in another Model counts with the name it shows. The Bounded Context counts as part of the name,
 * because each word has one meaning only within it (ADR 0027).
 */
function checkUniqueLabel(m: Model, id: string, { number, others }: Applying, models: RoomModel[]): void {
    const named = m.elements.find((e) => e.id === id);
    if (!named || named.kind === "hot_spot") return;
    /** The number of the Bounded Context that the Element is from, also if its original is gone from there. */
    const contextItIsFrom = ({ reference, kind }: Element) => {
        const from = reference && (originalOf(reference, kind, others)?.model.number ?? reference.model);
        return contextNumberOf(from, models) ?? contextNumberOf(number, models);
    };
    const same = m.elements.find(
        (e) =>
            e.kind === named.kind &&
            e.id !== id &&
            sameWord(labelOf(e, others), labelOf(named, others)) &&
            contextItIsFrom(e) === contextItIsFrom(named),
    );
    if (same) {
        throw new ValidationError(
            `there already is a ${kindName(same.kind)} "${labelOf(same, others)}" (ID "${same.id}"); reuse that Element instead of adding another. ` +
                (same.kind === "actor" ? "The diagram draws an Actor once per Command they issue by itself." : ""),
        );
    }
}

function find(m: Model, id: string): Element {
    const e = m.elements.find((x) => x.id === id);
    if (!e) {
        throw new ValidationError(
            isDictated(m, id)
                ? `"${id}" is on the DDD Layer, not an Element of the Event Storming Layer; use the changes for DDD Elements and operations`
                : `there is no Element with ID "${id}"`,
        );
    }
    return e;
}

/** The Element with this ID, if it is of a kind that carries data. */
function findDataElement(m: Model, id: string): Element {
    const e = find(m, id);
    if (e.kind === "actor") {
        throw new ValidationError(
            "an Actor without fields is normal, so nobody has to say that there are none; leave set_carries_no_data " +
                "out, and take away fields with remove_field",
        );
    }
    if (!carriesData(e.kind)) {
        const allowed = DATA_KINDS.map(kindName).join(", ");
        const instead = e.kind === "component" ? "; for a Component, use set_keeps_data" : "";
        throw new ValidationError(`a ${kindName(e.kind)} cannot have fields; allowed: ${allowed}${instead}`);
    }
    return e;
}

/**
 * What has fields and this ID: an Element that carries data, an Actor, a DDD Element, a dictated operation, or the aggregate of
 * a Component. `part` says which fields of it are meant; the inputs of a Read Model are those of its lookup, and the
 * result of a Command is what it returns and nobody stores.
 */
function findFieldOwnerByItsId(m: Model, id: string, part?: FieldPart): FieldOwner {
    const kind = m.elements.find((e) => e.id === id)?.kind;
    const owners = isDictated(m, id)
        ? dddFieldOwners(m, id)
        : [
              eventStormingFieldOwner(m, id),
              ...(kind === "read_model" ? [lookupFieldOwner(m, id)] : []),
              ...(kind === "command" ? [returnedFieldOwner(m, id)] : []),
          ];
    const owner = part ? owners.find((o) => o.part === part) : owners[0];
    if (owner) return owner;
    const allowed = owners.map((o) => `"${o.part}"`).join(" or ");
    throw new ValidationError(
        allowed
            ? `"${id}" has no part "${part}"; use ${allowed}`
            : `the service "${id}" has no fields itself; add them to one of its operations`,
    );
}

function eventStormingFieldOwner(m: Model, id: string): FieldOwner {
    const e = find(m, id);
    const owner = { id, name: e.label, part: "fields" as const };
    if (e.kind === "component") return { ...owner, fields: aggregateDetails(m, id)?.fields, is: "aggregate" };
    if (mayHaveFields(e.kind)) return { ...owner, fields: e.fields, is: "element" };
    const allowed = FIELD_KINDS.map(kindName).join(", ");
    throw new ValidationError(
        `a ${kindName(e.kind)} cannot have fields; allowed: ${allowed}, Component (for its aggregate), Entity, Value ` +
            "Object, dictated operation, factory",
    );
}

/** What has the field with this ID, at any depth. */
const fieldOwner = (m: Model, fieldId: string): FieldOwner | undefined =>
    fieldOwners(m).find((owner) => allFields(owner.fields ?? []).some((f) => f.id === fieldId));

/** What has the field with this ID, and all its fields. */
function findFieldOwner(m: Model, fieldId: string): { owner: FieldOwner; fields: Field[] } {
    const owner = fieldOwner(m, fieldId);
    if (!owner?.fields) throw new ValidationError(`there is no field with ID "${fieldId}"`);
    return { owner, fields: owner.fields };
}

/** The value, or a ValidationError with the reason why the change is refused. */
function checked<T>(
    result: Result<
        T,
        | InvalidField
        | InvalidDddElement
        | InvalidOperation
        | InvalidRule
        | InvalidOrigin
        | InvalidEventOrigin
        | InvalidActorOrigin
        | InvalidImpliedField
    >,
): T {
    if (result.isErr()) throw new ValidationError(result.error.reason);
    return result.value;
}

function requireLabel(label: string): string {
    const trimmed = typeof label === "string" ? label.trim() : "";
    if (!trimmed) throw new ValidationError("an Element needs a non-empty label");
    return trimmed;
}
