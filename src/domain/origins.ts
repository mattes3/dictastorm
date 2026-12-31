// What the operation of a Command creates, and where the data of its aggregate and its Domain Events comes from
// (#70). Both are computed from the fields, which are matched by name and type. Modelers dictate only the
// exceptions: "the first pizza creates the Shopping Cart", "Place Order takes the lines from the Shopping Cart".
// The fields of a Read Model and what its Projections read work the same way; `read-models.ts` computes those.
// `applyChanges` in `model.ts` calls this module and stays the only way in.
//
// A wrong origin is worse than none. So where the names and types don't decide it, the origin is unknown,
// and `gaps.ts` makes that a Gap.

import { Err, Ok, type Result } from "ts-results-es";
import { eventsAt, type Place, type PlaceDescription, placeIn, samePlace } from "./business-rules";
import {
    aggregateDetails,
    aggregateIdentity,
    componentShowing,
    type DddLayer,
    entitiesOf,
    entityHeld,
    type FieldOwner,
    type FieldPlace,
    fieldOwners,
    type Identity,
    isLinked,
    neededFrom,
    shownFields,
    shownLookup,
    unstoredBy,
    withHeld,
} from "./ddd";
import { allFields, type Field, isFromOtherModel, lacksFields } from "./fields";
import type { Element, Model } from "./model";
import { isWithheld } from "./references";
import { kindName, sameWord } from "./words";

/** What an operation does with the aggregate it works on: make a new one, change one that is there, find or make it, or end it. */
export const CREATIONS = ["creates", "changes", "creates_if_missing", "ends"] as const;
export type Creation = (typeof CREATIONS)[number];

/** What Modelers said about the operation of a Command, in place of what is computed. */
export interface DictatedCreation {
    command: string;
    creation: Creation;
}

/** Where Modelers said that the operation of a Command or of a Policy, or a Projection, takes a field from. */
export interface FieldOrigin extends Place {
    /**
     * The ID of an outermost field: of the aggregate, of a Domain Event that results from the Command, for a
     * Projection, of its Read Model, or, for a Policy, of a Command that it issues.
     */
    field: string;
    /**
     * The ID of a Read Model, of the Command, or of its Component, for the aggregate. For a Projection, that of its
     * Domain Event or of a Read Model, which may be its own; for a Policy, that of its Domain Event, of a Read Model, or
     * its own.
     */
    from: string;
    /**
     * The ID of the field there. Left out for the source as a whole; the aggregate, the Policy, or the Projection's own
     * Read Model, then works the value out.
     */
    fromField?: string;
}

/** A Read Model that Modelers said an operation or a Projection uses, whatever for. */
export interface DictatedRead extends Place {
    readModel: string;
}

/** A field of the aggregate that a Command returns, because its operation has just worked it out (ADR 0023). */
export interface ReturnedValue {
    command: string;
    /** The ID of an outermost field of the aggregate of its Component. */
    field: string;
}

/** The values that a Command returns although nobody stores them. They are no fields of the aggregate (ADR 0029). */
export interface UnstoredValues {
    command: string;
    /** Never empty. */
    fields: Field[];
}

/** What the `DddLayer` stores of them: at most one creation per Command, and one origin per place and field. */
export interface OriginLists {
    creations?: DictatedCreation[];
    origins?: FieldOrigin[];
    reads?: DictatedRead[];
    returns?: ReturnedValue[];
    /** At most one entry per Command. */
    returnsUnstored?: UnstoredValues[];
}

export type InvalidOrigin = { kind: "invalidOrigin"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidOrigin" as const, reason });

// ---------- Reading ----------

/** A dictated origin, with what its IDs stand for. */
export interface KnownOrigin {
    field: Field;
    /** The Domain Event that has the field; left out for the aggregate. */
    event?: Element;
    /** The Command that has the field, if a Policy issues it. */
    command?: Element;
    /** The Read Model, the Command, the Domain Event, the Policy itself, or the Component, for its aggregate. */
    from: Element;
    /** Left out for the source as a whole. */
    fromField?: Field;
}

/** An input of the computed operation of an aggregate. */
export interface Input {
    /** The field that has the data in the operation. */
    field: Field;
    /** The Command or the Read Model it comes from. Left out while its origin is unknown. */
    from?: Element;
    /** The field there, if its name is another one. */
    fromField?: Field;
}

/** What is known about the operation of a Command that a Component handles. */
export interface Origins {
    /** Left out while the fields of the Command aren't described, and if the Component keeps no data. */
    creation?: Creation;
    /** The ID of the aggregate, if the operation may make a new one that the caller doesn't know yet. */
    result?: Field;
    /** What Modelers said that it returns besides: fields of the aggregate, in its order, as the aggregate has them. */
    alsoReturns: Field[];
    /** What it returns besides and nobody stores, with what these fields hold. It always counts as just generated. */
    returnsUnstored: Field[];
    /** The Read Models it uses, in the order of the Model. */
    reads: Element[];
    dictated: KnownOrigin[];
    /** What the computed operation of the aggregate is called with; left out while the Command's fields aren't described. */
    inputs?: Input[];
    /** The fields that come from nowhere, of the aggregate it creates and of what it returns. */
    unknown: Field[];
    /** The fields of its Domain Events that come from nowhere. */
    unknownInEvents: { event: Element; field: Field }[];
}

/** The names of what the operation returns: the ID of a new aggregate, and then the fields of the aggregate. */
export const returnedNames = ({ result, alsoReturns }: Origins): string[] =>
    [...(result ? [result] : []), ...alsoReturns].map((f) => f.name);

/** The creation that Modelers dictated for the Command. */
export const dictatedCreation = (model: Model, command: string): Creation | undefined =>
    model.ddd?.creations?.find((c) => c.command === command)?.creation;

/** Everything about the operation of the Command, which a Component of the Model handles; undefined for any other. */
export function originsOf(model: Model, command: Element): Origins | undefined {
    const component = model.elements.find((e) => e.id === command.handledBy);
    if (command.kind !== "command" || component?.kind !== "component") return undefined;

    const { fields, keepsNoData, onlyOne } = aggregateDetails(model, component.id) ?? {};
    const own = aggregateIdentity(component);
    const aggregate = shownFields(model, { fields }) ?? [];
    const carried = shownFields(model, command);
    const events = model.elements
        .filter((e) => e.kind === "domain_event" && e.resultsFrom === command.id)
        .map((event) => ({ event, fields: shownFields(model, event) ?? [] }));
    const isOwnId = (f: Field) => !keepsNoData && isIdOf(f, own);
    const ownIds = idsIn(carried ?? [], isOwnId);
    /** It works on several aggregates of this kind, so "the aggregate" is no answer to where something comes from. */
    const isOneOfSeveral = ownIds.length > 1 || ownIds.some(({ many }) => many);
    const creation = keepsNoData ? undefined : (dictatedCreation(model, command.id) ?? computedCreation());

    const dictated: KnownOrigin[] = [
        ...aggregate.flatMap((field) => dictatedOrigin(model, { of: command.id }, field) ?? []),
        ...events.flatMap(({ event, fields: its }) =>
            its.flatMap((field) => {
                const origin = dictatedOrigin(model, { of: command.id }, field);
                return origin ? [{ ...origin, event }] : [];
            }),
        ),
    ];
    const isDictated = (f: Field) => dictated.some((o) => o.field.id === f.id);
    const reads = readsAt(model, { of: command.id }, dictated);

    // While nobody has described the Command's fields, that is the Gap, and nothing can be compared with them.
    // The same goes for an aggregate that this Model can't see, because its original is gone or elsewhere.
    const isOpen = (f: Field) =>
        carried !== undefined && !isWithheld(component.original) && !isUndescribed(f) && !isDictated(f);
    const isNew = creation === "creates" || creation === "creates_if_missing";
    const alsoReturns = (fields ?? []).filter((f) =>
        model.ddd?.returns?.some((r) => isSameReturn(r, { command: command.id, field: f.id })),
    );
    const isNeeded = (f: Field) => (isNew && !f.optional) || alsoReturns.some(({ id }) => id === f.id);
    const unknown = aggregate.filter(
        (f) => isOpen(f) && isNeeded(f) && !isOwnId(f) && !isCarried(model, f, carried ?? []),
    );
    const unknownInEvents = events.flatMap(({ event, fields: its }) =>
        its.filter((f) => isOpen(f) && !isKnownInEvent(f)).map((field) => ({ event, field })),
    );
    const result = resultingId();
    return {
        ...(creation && { creation }),
        ...(result && { result }),
        alsoReturns,
        returnsUnstored: withHeld(model, unstoredBy(model, command.id) ?? []),
        reads,
        dictated,
        ...(carried && { inputs: inputs(carried) }),
        unknown,
        unknownInEvents,
    };

    function computedCreation(): Creation | undefined {
        if (!carried || isWithheld(component!.original)) return undefined;
        if (onlyOne) return "creates_if_missing";
        if (ownIds.length === 0) return "creates";
        // Without an ID that may be missing, it makes a new one.
        return ownIds.every(({ optional }) => optional) ? "creates_if_missing" : "changes";
    }

    function resultingId(): Field | undefined {
        if (!isNew || onlyOne) return undefined;
        const isGiven = ownIds.some(({ optional }) => !optional);
        if (creation === "creates_if_missing" && (isGiven || !carried)) return undefined;
        const described = aggregate.find((f) => isOwnId(f) && !f.list);
        const { name, id } = described ?? { name: "ID", id: `${command.id}/result` };
        return { id, name, type: "id", identifies: described?.identifies ?? own.name };
    }

    function isKnownInEvent(f: Field): boolean {
        if (matching(f, carried ?? [])) return true;
        if (keepsNoData || isOneOfSeveral) return false;
        if (isOwnId(f)) return !f.list;
        return !!matching(f, aggregate) || isIdOfEntityInside(f);
    }

    /**
     * The ID of an Entity inside the aggregate, when no input has one: the application made it, or the aggregate chose
     * the Entity. Either way the aggregate knows it.
     */
    function isIdOfEntityInside(f: Field): boolean {
        if (f.list) return false;
        const entity = entitiesOf(model, component!).find((e) => isIdOf(f, e));
        return !!entity && idsIn(carried ?? [], (x) => isIdOf(x, entity)).length === 0;
    }

    function inputs(carried: Field[]): Input[] {
        const read = dictated
            .filter((o) => o.from.kind === "read_model")
            .map(({ field, from, fromField, event }): Input & { event?: Element } => ({
                field,
                from,
                ...(fromField && !sameWord(fromField.name, field.name) && { fromField }),
                ...(event && { event }),
            }));
        const ofAggregate = [
            ...read.filter((i) => !i.event),
            ...unknown.map((field): Input & { event?: Element } => ({ field })),
        ];
        const position = (i: Input) => aggregate.indexOf(i.field);
        const all = [
            ...ofAggregate.sort((a, b) => position(a) - position(b)),
            // The aggregate and its Domain Event often take the same thing from the same place.
            ...read.filter(
                (i) =>
                    i.event &&
                    !ofAggregate.some(
                        (o) =>
                            o.from?.id === i.from?.id &&
                            sameWord(o.field.name, i.field.name) &&
                            o.fromField?.id === i.fromField?.id,
                    ),
            ),
        ].map(({ event: _, ...input }): Input => input);
        const isReadInstead = (f: Field) =>
            ofAggregate.some((i) => i.from && !i.event && sameWord(i.field.name, f.name)) &&
            !dictated.some((o) => o.fromField?.id === f.id);
        return [
            ...all,
            ...carried
                .filter((f) => !isOnlyForFinding(f) && !isReadInstead(f))
                .map((field): Input => ({ field, from: command })),
        ];
    }

    /** The Application Service uses it to find the aggregate or a Read Model, and the aggregate needs no such thing. */
    function isOnlyForFinding(f: Field): boolean {
        if (f.list || dictated.some((o) => o.fromField?.id === f.id)) return false;
        if (isOwnId(f)) return ownIds.length === 1;
        const isForRead = reads.some((r) => {
            const lookup = shownLookup(model, r);
            if (lookup) return !!lookup.inputs?.some((input) => isSameId(input, f) || !!matching(input, [f]));
            // Nobody has said yet how it is found. The ID of the aggregate it is about is likely.
            const shownBy = componentShowing(model, r);
            return shownBy && isIdOf(f, aggregateIdentity(shownBy));
        });
        return isForRead && ![aggregate, ...events.map((e) => e.fields)].some((its) => matching(f, its));
    }
}

/** The Commands that the Policy issues. */
export const issuedBy = (model: Model, policy: Element): Element[] =>
    model.elements.filter((e) => e.kind === "command" && isLinked(model, policy.id, e.id));

/** The origin of the field that is dictated for this place, unless its source is gone. */
export function dictatedOrigin(model: Model, place: Place, field: Field): Omit<KnownOrigin, "event"> | undefined {
    const origin = model.ddd?.origins?.find((o) => samePlace(o, place) && o.field === field.id);
    const from = origin && model.elements.find((e) => e.id === origin.from);
    if (!from || isWithheld(from.original)) return undefined;
    if (origin.fromField === undefined) return { field, from };
    const fields =
        from.kind === "component"
            ? shownFields(model, { fields: aggregateDetails(model, from.id)?.fields })
            : shownFields(model, from);
    const fromField = allFields(fields ?? []).find((f) => f.id === origin.fromField);
    return fromField && { field, from, fromField };
}

/**
 * The Read Models that the operation or Projection at this place uses: those Modelers named, and those that these
 * origins of its fields lead to.
 */
export function readsAt(model: Model, place: Place, origins: Pick<KnownOrigin, "from">[] = []): Element[] {
    const dictated = (model.ddd?.reads ?? []).filter((r) => samePlace(r, place)).map((r) => r.readModel);
    const isRead = (id: string) => id !== place.of && (dictated.includes(id) || origins.some((o) => o.from.id === id));
    return model.elements.filter((e) => e.kind === "read_model" && !e.original?.removed && isRead(e.id));
}

/** Those of the Read Models that no origin names, so that whoever shows both says each only once. */
export const otherReads = (reads: Element[], origins: Pick<KnownOrigin, "from">[]): Element[] =>
    reads.filter((r) => !origins.some((o) => o.from.id === r.id));

/** "takes lines from Shopping Cart", or "works out total" for what its own aggregate, Policy or Read Model gives as a whole. */
export function originInWords({ field, from, fromField }: KnownOrigin, projected?: Element): string {
    const isItself = from.kind === "component" || from.kind === "policy" || from.id === projected?.id;
    if (isItself && !fromField) return `works out ${field.name}`;
    const there = fromField && !sameWord(fromField.name, field.name) ? `${fromField.name} of ` : "";
    return `takes ${field.name} from ${there}${from.label}`;
}

/** Whether these fields have the field, or everything that is required inside it, for a new Entity also without its ID. */
export function isCarried(model: Model, field: Field, carried: Field[]): boolean {
    if (matching(field, carried)) return true;
    const required = (field.fields ?? []).filter((f) => !f.optional);
    const entity = entityHeld(model, field);
    const isNewId = (f: Field) => !!entity && isIdOf(f, entity);
    return required.length > 0 && required.every((f) => isNewId(f) || isCarried(model, f, carried));
}

/** The field among these that has the same name and type. */
export const matching = (field: Field, among: Field[]): Field | undefined =>
    among.find((f) => sameWord(f.name, field.name) && isOfSameType(field, f));

/** Whether `source` can give what `target` needs. What is still undecided about one of them is a Gap of its own. */
function isOfSameType(target: Field, source: Field): boolean {
    if (!!target.list !== !!source.list) return false;
    if (hasNoType(target) || hasNoType(source)) return true;
    if (hasInside(target) || hasInside(source)) {
        if (!hasInside(target) || !hasInside(source)) return false;
        if (lacksFields(target) || lacksFields(source)) return true;
        return target.fields!.every((f) => f.optional || matching(f, source.fields!));
    }
    if (target.type !== source.type) return false;
    if (target.type === "choice") {
        return source.allowedValues!.every((v) => target.allowedValues!.some((own) => sameWord(own, v)));
    }
    return target.type !== "id" || isSameReferent(target, source);
}

export const hasNoType = (f: Field) => f.type === null && !f.held;
export const hasInside = (f: Field) => !!f.held || f.type === "group";
/** What the field is, is itself still a Gap. */
export const isUndescribed = (f: Field) => hasNoType(f) || lacksFields(f);

const isSameReferent = (a: Field, b: Field): boolean =>
    a.refersTo && b.refersTo
        ? a.refersTo.element === b.refersTo.element && a.refersTo.model === b.refersTo.model
        : sameWord(a.identifies ?? "", b.identifies ?? "");

const isSameId = (a: Field, b: Field): boolean => a.type === "id" && b.type === "id" && isSameReferent(a, b);

/** Whether the field is the ID of this aggregate or Entity: by its reference, or else by name. */
export const isIdOf = (f: Field, { id, name, model }: Identity): boolean =>
    f.type === "id" &&
    (f.refersTo ? f.refersTo.model === model && f.refersTo.element === id : sameWord(f.identifies ?? "", name));

/**
 * The IDs of the outermost fields of the Command by which it names the aggregate that it works on, or of the inputs by
 * which a Read Model is found that shows this aggregate.
 */
export function idsOfItsAggregate(model: Model, e: Element): string[] {
    if (e.original) return e.original.ownIds ?? [];
    const component = e.kind === "read_model" ? showing(model, e) : workedOn(model, e);
    if (!component) return [];
    const own = aggregateIdentity(component);
    return (neededFrom(model, e) ?? []).filter((f) => isIdOf(f, own)).map((f) => f.id);
}

/** The Component whose aggregate the Command works on. None if it makes a new one, because then nobody has that ID yet but whoever gives it. */
function workedOn(model: Model, command: Element): Element | undefined {
    const { creation } = originsOf(model, command) ?? {};
    return creation && creation !== "creates" ? model.elements.find((e) => e.id === command.handledBy) : undefined;
}

/** The Component whose aggregate the Read Model shows: the one it belongs to, if that keeps data. */
function showing(model: Model, readModel: Element): Element | undefined {
    const component = componentShowing(model, readModel);
    return component && !aggregateDetails(model, component.id)?.keepsNoData ? component : undefined;
}

/** Whether both are the ID of one thing of the same sort, whatever they are called, e.g. of a Customer. */
export function refersToSame(a: Field, b: Field): boolean {
    if (a.type !== "id" || b.type !== "id" || a.list || b.list) return false;
    if (isSameReferent(a, b)) return true;
    // Only one of them may refer to the aggregate itself, and the other one says it in words.
    const isNamed = (x: Field, y: Field) =>
        !y.refersTo && !!x.refersTo?.target && sameWord(x.refersTo.target.name, y.identifies ?? "");
    return isNamed(a, b) || isNamed(b, a);
}

/** The IDs of one sort, at any depth, each with whether there may be several or none of it. */
const idsIn = (
    fields: Field[],
    isIt: (f: Field) => boolean,
    many = false,
    optional = false,
): { many: boolean; optional: boolean }[] =>
    fields.flatMap((f) => {
        const here = { many: many || !!f.list, optional: optional || !!f.optional };
        return [...(isIt(f) ? [here] : []), ...idsIn(f.fields ?? [], isIt, here.many, here.optional)];
    });

/** The Commands whose operation makes a new aggregate each time now, and did not before. */
export const createEachTimeNow = (before: Model, after: Model): { command: Element; component: Element }[] =>
    after.elements.flatMap((command) => {
        if (!createsEachTime(after, command)) return [];
        const old = before.elements.find((e) => e.id === command.id);
        if (old && old.handledBy === command.handledBy && createsEachTime(before, old)) return [];
        return [{ command, component: after.elements.find((e) => e.id === command.handledBy)! }];
    });

const createsEachTime = (model: Model, command: Element): boolean =>
    originsOf(model, command)?.creation === "creates" && !aggregateDetails(model, command.handledBy!)?.onlyOne;

// ---------- Changing ----------

/** Says what the operation of the Command does with its aggregate; with null, that is computed again. */
export function setCreation(
    model: Model,
    { command, creation }: { command: string; creation: Creation | null },
): Result<DddLayer, InvalidOrigin> {
    if (creation !== null && !CREATIONS.includes(creation)) {
        return invalid(`unknown creation "${creation}"; allowed: ${CREATIONS.join(", ")}`);
    }
    if (model.elements.find((e) => e.id === command)?.kind !== "command") {
        return invalid(
            `only the operation of a Command creates, changes or ends an aggregate, and "${command}" is no Command`,
        );
    }
    const others = (model.ddd?.creations ?? []).filter((c) => c.command !== command);
    return Ok({ ...model.ddd, creations: creation ? [...others, { command, creation }] : others });
}

/**
 * The Commands that ended the aggregate of a Component and are no longer handled by it, unless the Statement itself
 * said what they do (`isSaid`). They must not end another aggregate without anyone having said so (ADR 0024), so this
 * counts as soon as they leave, also if they go to another Component only in a later Statement.
 */
export const noLongerEnding = (
    before: Model,
    after: Model,
    isSaid: (command: string) => boolean,
): { command: Element; component: Element }[] =>
    after.elements.flatMap((command) => {
        if (dictatedCreation(after, command.id) !== "ends" || isSaid(command.id)) return [];
        const old = before.elements.find((e) => e.id === command.id)?.handledBy;
        const component = before.elements.find((e) => e.id === old);
        return component?.kind === "component" && command.handledBy !== old ? [{ command, component }] : [];
    });

/** Says that the Command returns this field of its aggregate, or no longer. `settleOrigins` checks it after all changes. */
export function setReturns(
    model: Model,
    { command, field, returns }: ReturnedValue & { returns: boolean },
): Result<DddLayer, InvalidOrigin> {
    const value = { command, field };
    const before = model.ddd?.returns ?? [];
    const others = before.filter((r) => !isSameReturn(r, value));
    if (allFields(unstoredBy(model, command) ?? []).some((f) => f.id === field)) {
        return invalid(
            `"${field}" is a value that "${command}" returns and nobody stores, so set_returns isn't for it: leave it ` +
                "out, or, if the Command no longer returns the value, use remove_field",
        );
    }
    if (!returns) {
        if (others.length < before.length) return Ok({ ...model.ddd, returns: others });
        return invalid(`the Command "${command}" doesn't return "${field}", so leave set_returns out`);
    }
    // Checked at once, because the layer drops what names something that isn't there, without a word.
    if (model.elements.find((e) => e.id === command)?.kind !== "command") return invalid(`"${command}" is no Command`);
    if (!fieldOwners(model).some((o) => allFields(o.fields!).some((f) => f.id === field))) {
        return invalid(`there is no field with ID "${field}"; add it to the Aggregate before set_returns`);
    }
    return Ok({ ...model.ddd, returns: [...others, value] });
}

const isSameReturn = (a: ReturnedValue, b: ReturnedValue) => a.command === b.command && a.field === b.field;

/** An origin as a change describes it. `fromField` may be the ID or the name of the field there. */
export interface OriginDescription extends PlaceDescription {
    field: string;
    /** null: it is unknown again. */
    from: string | null;
    fromField?: string | null;
}

/** The outermost field with this ID or, of an original, this name in a Command that the Policy issues. */
function fieldInCommands(
    model: Model,
    policy: Element,
    field: string,
    fieldsOf: (e: Element) => Field[] | undefined,
): Field | undefined {
    const commands = issuedBy(model, policy).map((e) => ({ e, fields: fieldsOf(e) ?? [] }));
    return (
        commands.flatMap(({ fields }) => fields).find((f) => f.id === field) ??
        commands.flatMap(({ e, fields }) => (e.reference ? fields : [])).find((f) => sameWord(f.name, field))
    );
}

/** Says where a field comes from. Whether it can come from there is settled after all changes, by `settleOrigins`. */
export function setFieldOrigin(
    model: Model,
    { from, fromField, ...described }: OriginDescription,
    fieldsOf: (e: Element) => Field[] | undefined,
): Result<DddLayer, InvalidOrigin> {
    const place = placeIn(described);
    const policy = model.elements.find((e) => e.id === place.of && e.kind === "policy");
    // The field may be that of an original in another Model, which has no ID here, so Claude names it.
    const field = (policy && fieldInCommands(model, policy, described.field, fieldsOf)?.id) ?? described.field;
    if (!policy && !fieldOwners(model).some((o) => allFields(o.fields!).some((f) => f.id === field))) {
        return invalid(`there is no field with ID "${field}"`);
    }
    const others = (model.ddd?.origins ?? []).filter((o) => !samePlace(o, place) || o.field !== field);
    return Ok({
        ...model.ddd,
        origins: from ? [...others, { ...place, field, from, ...(fromField && { fromField }) }] : others,
    });
}

/** A Read Model that something uses, as a change describes it. */
export type ReadDescription = PlaceDescription & { readModel: string };

/** Says that an operation or a Projection uses a Read Model. `settleOrigins` checks it after all changes. */
export function addRead(model: Model, { readModel, ...described }: ReadDescription): Result<DddLayer, InvalidOrigin> {
    const read = { ...placeIn(described), readModel };
    const others = (model.ddd?.reads ?? []).filter((r) => !isSameRead(r, read));
    return Ok({ ...model.ddd, reads: [...others, read] });
}

export function removeRead(
    model: Model,
    { readModel, ...described }: ReadDescription,
): Result<DddLayer, InvalidOrigin> {
    const read = { ...placeIn(described), readModel };
    const reads = model.ddd?.reads ?? [];
    if (reads.some((r) => isSameRead(r, read))) {
        return Ok({ ...model.ddd, reads: reads.filter((r) => !isSameRead(r, read)) });
    }
    return invalid(
        `nobody said with add_read that "${read.of}" reads "${readModel}"; if a field comes from there, take that ` +
            'back with set_field_origin and from ""',
    );
}

const isSameRead = (a: DictatedRead, b: DictatedRead) => samePlace(a, b) && a.readModel === b.readModel;

/**
 * The Model's layer in which every origin that leads to a field of this Element leads to `there(id)` instead, because the
 * Element shows other fields from now on; and the origins that are lost, because it gives none. The same for the fields
 * of a Command whose origin is dictated at a Policy that issues it.
 */
export function withOtherFields(
    model: Model,
    element: string,
    there: (fromField: string) => string | undefined,
): { layer: DddLayer; lost: FieldOrigin[] } {
    const lost: FieldOrigin[] = [];
    const layer = model.ddd ?? {};
    const issuers = model.elements.filter(
        (e) => e.kind === "policy" && issuedBy(model, e).some((c) => c.id === element),
    );
    const origins = layer.origins?.flatMap((o): FieldOrigin[] => {
        if (issuers.some((p) => p.id === o.of)) return [{ ...o, field: there(o.field) ?? o.field }];
        if (o.from !== element || o.fromField === undefined) return [o];
        const fromField = there(o.fromField);
        if (fromField !== undefined) return [{ ...o, fromField }];
        lost.push(o);
        return [];
    });
    return { layer: { ...layer, ...(origins && { origins }) }, lost };
}

/**
 * The Model's layer after the aggregate of the Component became another one, because the Component was given a reference
 * or lost it. What is dictated at its Commands and Domain Events about a field names the field that `there(id)` gives
 * instead. What it gives none for goes: the origins and the sentences of the implied fields are returned.
 */
export function withOtherAggregate(
    model: Model,
    component: string,
    fields: Field[],
    there: (field: string) => string | undefined,
): { layer: DddLayer; lost: FieldOrigin[]; lostSentences: string[] } {
    const { layer, lost } = withOtherFields(model, component, there);
    const own = new Set(allFields(fields).map((f) => f.id));
    const handles = (command: string | null | undefined) =>
        model.elements.some((e) => e.id === command && e.handledBy === component);
    const produces = (event: string) => handles(model.elements.find((e) => e.id === event)?.resultsFrom);
    const lostSentences: string[] = [];
    const follow = <T extends { field: string }>(
        list: T[] | undefined,
        isIts: (x: T) => boolean,
        lose: (x: T) => void,
    ) =>
        list?.flatMap((x): T[] => {
            if (!isIts(x) || !own.has(x.field)) return [x];
            const field = there(x.field);
            if (field !== undefined) return [{ ...x, field }];
            lose(x);
            return [];
        });
    const lists = {
        origins: follow(
            layer.origins,
            (o) => handles(o.of),
            () => {},
        ),
        returns: follow(
            layer.returns,
            (r) => handles(r.command),
            () => {},
        ),
        impliedFields: follow(
            layer.impliedFields,
            (i) => produces(i.domainEvent),
            (i) => lostSentences.push(i.text),
        ),
    };
    return { layer: { ...layer, ...lists }, lost, lostSentences };
}

/** Of these lost origins, the fields that are still there and whose origin nobody has said anew. */
export const fieldsWithoutOrigin = (model: Model, lost: FieldOrigin[]): FieldPlace[] =>
    lost.flatMap((o) => {
        if (model.ddd?.origins?.some((other) => samePlace(other, o) && other.field === o.field)) return [];
        const owner = fieldOwners(model).find(({ fields }) => fields!.some((f) => f.id === o.field));
        return owner ? [{ name: owner.fields!.find((f) => f.id === o.field)!.name, of: owner.name }] : [];
    });

/**
 * The layer after a Statement, and what is wrong with what the Statement itself said: `isSaid` tells for which origins it
 * did. What was dictated before goes without a word when its place, its field or its source is gone: the Gap is back
 * then. Only a Returned Value whose field now comes from elsewhere is refused, although it was dictated before, because
 * no Gap would say that the answer lost it. `fieldsOf` gives the fields that an Element shows, also those of an original in another Model.
 */
export function settleOrigins(
    before: Model,
    model: Model,
    fieldsOf: (e: Element) => Field[] | undefined,
    isSaid: (o: FieldOrigin) => boolean,
): { layer: DddLayer; problems: string[] } {
    const problems: string[] = [];
    const creations = model.ddd?.creations?.filter((c) => {
        const problem = creationProblem(model, c);
        const isOld = dictatedCreation(before, c.command) === c.creation;
        if (problem && !isOld) problems.push(problem);
        // While its Component keeps no data, or none handles it yet, it only waits.
        return !problem || (isOld && handlerOf(model, c.command) !== undefined);
    });
    const origins = model.ddd?.origins?.flatMap((o): FieldOrigin[] => {
        // One that only follows its source to another place is old too.
        const isOld =
            !isSaid(o) ||
            !!before.ddd?.origins?.some(
                (b) => samePlace(b, o) && b.field === o.field && b.from === o.from && b.fromField === o.fromField,
            );
        const settled = settledOrigin(model, o, fieldsOf, isOld);
        if (settled.isOk()) return [settled.value];
        if (!isOld) problems.push(settled.error.reason);
        return [];
    });
    const reads = model.ddd?.reads?.filter((r) => {
        const problem = readProblem(model, r);
        if (problem && !before.ddd?.reads?.some((b) => isSameRead(b, r))) problems.push(problem);
        return !problem;
    });
    const layer = { ...model.ddd, creations, origins, reads };
    const returns = layer.returns?.filter((r) => {
        const found = resolvedReturn({ ...model, ddd: layer }, r);
        if (found.isOk()) {
            const problem = returnProblem({ ...model, ddd: layer }, found.value);
            // Also when it was said before: otherwise the answer would lose the value without a word.
            if (problem) problems.push(problem);
            return !problem;
        }
        const isOld = before.ddd?.returns?.some((b) => isSameReturn(b, r));
        if (!isOld) problems.push(found.error.reason);
        return !!isOld && isAtOriginal(r.field, handlerOf(model, r.command));
    });
    const returnsUnstored = layer.returnsUnstored?.filter(({ command, fields }) => {
        const handler = handlerOf(model, command);
        if (handler?.kind === "component") return true;
        const old = unstoredBy(before, command) ?? [];
        const isOld = fields.every((f) => old.some((b) => b.id === f.id));
        if (!isOld) {
            problems.push(
                `"${command}" is no Command that a Component of this Model handles, so it returns nothing here; leave the ` +
                    'field with part "result" out and say so in the summary',
            );
        }
        // Until a Component handles the Command again, it only waits.
        return isOld && handler !== undefined;
    });
    return { layer: { ...layer, returns, returnsUnstored }, problems };
}

/**
 * What is wrong with the values that Commands return and nobody stores: they have a name that says something else already,
 * or are the ID of the aggregate. The fields are compared whatever their types are.
 */
export const unstoredProblems = (model: Model): string[] =>
    (model.ddd?.returnsUnstored ?? []).flatMap(({ command: id, fields }) => {
        const command = model.elements.find((e) => e.id === id);
        const component = model.elements.find((e) => e.id === command?.handledBy);
        if (!command || component?.kind !== "component") return [];
        const { fields: stored = [], keepsNoData } = aggregateDetails(model, component.id) ?? {};
        const own = aggregateIdentity(component);
        const ask =
            "Leave what was said first as it is, and add a Hot Spot attached to the Command that asks which is right. ";
        return withHeld(model, fields).flatMap((value): string[] => {
            const why = `the Command "${id}" can't return "${value.name}" (ID "${value.id}") without storing it`;
            const isSame = (f: Field) => sameWord(f.name, value.name);
            const inAggregate = stored.find(isSame);
            if (inAggregate && component.reference) {
                return [
                    `${why}, because the Aggregate of "${component.id}" has the field "${inAggregate.name}", which can be ` +
                        `taken away only in Model ${component.reference.model}. ${ask}If the Statement says that the ` +
                        "value is no longer stored, say in the summary that this has to be dictated there first",
                ];
            }
            if (inAggregate) {
                return [
                    `${why}, because the Aggregate of "${component.id}" has the field "${inAggregate.name}" (ID ` +
                        `"${inAggregate.id}"). ${ask}Only if the Statement itself says that the value is not stored, take ` +
                        "that field away with remove_field; if it says that the value is stored, take this one away with " +
                        "remove_field and use set_returns",
                ];
            }
            const inCommand = shownFields(model, command)?.find(isSame);
            if (inCommand) {
                return [
                    `${why}, because the Command carries the field "${inCommand.name}" (ID "${inCommand.id}"), so it was ` +
                        `there already. ${ask}Only if the Statement itself says which one is right, take the other one ` +
                        "away with remove_field",
                ];
            }
            if (keepsNoData || value.list || !isIdOf(value, own)) return [];
            return [
                `${why}, because it is the ID of the aggregate: a new one is returned by itself, and any other one is ` +
                    "known. Leave it out",
            ];
        });
    });

/** Whether it is a field of an original in another Model, where an Undo may bring it back. */
const isAtOriginal = (field: string, handler: Element | undefined): boolean =>
    !!handler?.reference && isFromOtherModel(field);

/** What a returned field stands for, or why there is no such thing. */
function resolvedReturn(
    model: Model,
    { command: id, field: fieldId }: ReturnedValue,
): Result<{ command: Element; component: Element; field: Field }, InvalidOrigin> {
    const command = model.elements.find((e) => e.id === id);
    const component = model.elements.find((e) => e.id === command?.handledBy);
    if (command?.kind !== "command" || component?.kind !== "component") {
        return invalid(
            `"${id}" is no Command that a Component of this Model handles, so it returns nothing here; leave ` +
                "set_returns out and say so in the summary",
        );
    }
    const fields = shownFields(model, { fields: aggregateDetails(model, component.id)?.fields });
    const field = fields?.find((f) => f.id === fieldId);
    if (field) return Ok({ command, component, field });
    return invalid(
        `the Command "${id}" can't return "${fieldId}", which is no outermost field of the Aggregate of "${component.id}". ` +
            "It returns only what its own Aggregate has just worked out. If the Aggregate should keep the value, add the " +
            "field to it first; what was there already is shown by a Read Model",
    );
}

/**
 * The same clash seen from the Model of the original: the aggregate has a field with the name of a value that a Command of
 * the other Model `number` returns. Only the field can be changed here.
 */
export const unstoredProblemsAtOriginal = (model: Model, number: number): string[] =>
    (model.ddd?.returnsUnstored ?? []).flatMap(({ command: id, fields }) => {
        const command = model.elements.find((e) => e.id === id);
        const component = model.elements.find((e) => e.id === command?.handledBy);
        if (!command || !component?.original) return [];
        const { element } = component.original;
        const { fields: stored = [] } = aggregateDetails(model, component.id) ?? {};
        return fields
            .filter((value) => stored.some((f) => sameWord(f.name, value.name)))
            .map(
                ({ name }) =>
                    `the Aggregate of "${element}" can't have the field "${name}", because the Command "${command.label}" in ` +
                    `Model ${number} returns a value of that name without storing it, and that can be changed only there. ` +
                    `Leave the field out, and add a Hot Spot attached to "${element}" that asks which is right`,
            );
    });

/** Why the Command can't return the field: it returns only what its operation has just generated (ADR 0023). */
function returnProblem(
    model: Model,
    { command, component, field }: { command: Element; component: Element; field: Field },
): string | undefined {
    const why = `the Command "${command.id}" can't return "${field.name}"`;
    const instead = `Leave set_returns out, or, if it was said before, take it back with set_returns and returns: false`;
    if (!field.list && isIdOf(field, aggregateIdentity(component))) {
        return `${why}, the ID of the aggregate: a new one is returned by itself, and any other one is known. ${instead}`;
    }
    if (holdsEntity(model, field)) {
        return `${why}, which holds an Entity, and an Entity never leaves its Component. ${instead}`;
    }
    const origin = dictatedOrigin(model, { of: command.id }, field);
    const source = origin?.from ?? (isCarried(model, field, shownFields(model, command) ?? []) ? command : undefined);
    if (!source || source.id === component.id) return undefined;
    const from = source.id === command.id ? "the Command" : `the ${kindName(source.kind)} "${source.label}"`;
    return (
        `${why}, which comes from ${from}, so it was there already. A Command returns only what its operation has just ` +
        `generated; an Actor sees everything else in a Read Model. ${instead}. Only if the Statement says that the ` +
        `Aggregate generates the value, say so with set_field_origin and from "${component.id}"`
    );
}

const holdsEntity = (model: Model, field: Field): boolean =>
    allFields([field]).some((f) => entityHeld(model, f) !== undefined);

/** The Component that handles the Command, or the System under Design in its place. */
function handlerOf(model: Model, id: string): Element | undefined {
    const command = model.elements.find((e) => e.id === id && e.kind === "command");
    const handler = model.elements.find((e) => e.id === command?.handledBy);
    return handler?.kind === "component" || handler?.systemUnderDesign ? handler : undefined;
}

function creationProblem(model: Model, { command, creation }: DictatedCreation): string | undefined {
    const handler = handlerOf(model, command);
    const does = creation === "ends" ? "ends" : "creates";
    if (!handler) {
        return (
            `the Command "${command}" ${does} no aggregate here, because no Component of this Model handles it; leave ` +
            "set_creation out and say so in the summary"
        );
    }
    if (!aggregateDetails(model, handler.id)?.keepsNoData) return undefined;
    return (
        `the Command "${command}" ${does} no aggregate, because the Component "${handler.id}" keeps no data; leave ` +
        "set_creation out and add a Hot Spot that asks which is right"
    );
}

/** What is wrong with a Read Model that something is said to use. */
function readProblem(model: Model, { of, on, readModel }: DictatedRead): string | undefined {
    const why = `"${of}" can't read "${readModel}"`;
    if (model.elements.find((e) => e.id === readModel)?.kind !== "read_model") {
        return `${why}, which is no Read Model of this Model. Leave add_read out and add a Hot Spot that asks which one shows the data`;
    }
    if (of === readModel) return `${why}: a Projection always has the fields of its own Read Model; leave add_read out`;
    const place = model.elements.find((e) => e.id === of);
    if (place?.kind === "policy" || place?.kind === "read_model") {
        if (on !== undefined && eventsAt(model, of).includes(on)) return undefined;
        return `${why} on "${on ?? ""}": put the ID of a Domain Event that is linked to "${of}" into "on"`;
    }
    if (on === undefined && handlerOf(model, of)) return undefined;
    return (
        `${why}: only the operation of a Command that a Component of this Model handles, of a Policy, or a Projection ` +
        'reads a Read Model. For a dictated operation, name the Command that uses it, and leave "on" empty'
    );
}

/** The origin with the ID of the field it names, or why there can't be such an origin. */
function settledOrigin(
    model: Model,
    origin: FieldOrigin,
    fieldsOf: (e: Element) => Field[] | undefined,
    isOld: boolean,
): Result<FieldOrigin, InvalidOrigin> {
    const { of: command, on, field, from, fromField } = origin;
    const place = model.elements.find((e) => e.id === command);
    if (place?.kind === "read_model") return settledInProjection(model, place, origin, fieldsOf, isOld);
    if (place?.kind === "policy") return settledInPolicy(model, place, origin, fieldsOf, isOld);
    const handler = on === undefined && handlerOf(model, command);
    if (!handler) {
        return invalid(
            `"${command}" is no Command that a Component of this Model handles, no Policy and no Read Model, so it has no ` +
                'origins here; "on" is only for a Policy or a Read Model',
        );
    }
    const owner = fieldOwners(model).find((o) => allFields(o.fields!).some((f) => f.id === field));
    const target = owner?.fields?.find((f) => f.id === field);
    if (!owner && isOld && isAtOriginal(field, handler)) return Ok(origin);
    if (owner?.is === "returned") {
        return invalid(
            `the value "${field}" that is not stored needs no origin: it always counts as just generated. Leave set_field_origin ` +
                "out",
        );
    }
    if (!owner || !isTarget(model, owner, command, handler)) {
        return invalid(
            `the field "${field}" can't have an origin for "${command}": only a field of the Aggregate of its Component, ` +
                "or of a Domain Event that results from it, has one",
        );
    }
    if (!target) {
        return invalid(`the field "${field}" is inside another field; give the origin of the outermost one instead`);
    }
    const source = model.elements.find((e) => e.id === from);
    const isAggregate = source?.kind === "component" && source.id === handler.id;
    if (!source || !(isAggregate || source.id === command || source.kind === "read_model")) {
        return invalid(
            `"${target.name}" can't come from "${from}": only from the Command "${command}" itself, from the Aggregate of its ` +
                "own Component, or from a Read Model. What another Component knows comes from a Read Model. If there " +
                "is none, leave set_field_origin out and add a Hot Spot that asks",
        );
    }
    const whole = { of: command, field, from };
    // Its fields are those of another Model, where an Undo may bring one back.
    if (isOld && source.reference) return Ok({ ...whole, ...(fromField && { fromField }) });
    // A field of the aggregate that comes from the aggregate is one that it works out itself.
    if (isAggregate && owner.is === "aggregate") return Ok(whole);
    const there = (isAggregate ? aggregateDetails(model, handler.id)?.fields : fieldsOf(source)) ?? [];
    return withFieldThere(whole, target, source, there, fromField);
}

/** The same for a field of a Read Model, which the Projection of one Domain Event fills. */
function settledInProjection(
    model: Model,
    readModel: Element,
    { of, on, field, from, fromField }: FieldOrigin,
    fieldsOf: (e: Element) => Field[] | undefined,
    isOld: boolean,
): Result<FieldOrigin, InvalidOrigin> {
    if (on === undefined || !eventsAt(model, of).includes(on)) {
        return invalid(
            `the Read Model "${of}" has one Projection for each Domain Event that updates it, and "${on ?? ""}" is none ` +
                'of them; put the ID of one into "on", or link the Domain Event to the Read Model',
        );
    }
    const target = readModel.fields?.find((f) => f.id === field);
    if (!target) {
        return invalid(
            `"${field}" is no outermost field of the Read Model "${of}"; for a field in a group, give the outermost group`,
        );
    }
    const source = model.elements.find((e) => e.id === from);
    if (!source || (source.id !== on && source.kind !== "read_model")) {
        return invalid(
            `"${target.name}" can't come from "${from}": only from the Domain Event "${on}", from another Read Model, or ` +
                `from "${of}" itself, whose Projection then works it out. If the rule needs anything else, it needs a ` +
                "memory: leave set_field_origin out and add a Hot Spot that proposes a Component",
        );
    }
    const whole = { of, on, field, from };
    if (isOld && source.reference) return Ok({ ...whole, ...(fromField && { fromField }) });
    if (source.id === of) return Ok(whole);
    return withFieldThere(whole, target, source, fieldsOf(source) ?? [], fromField);
}

/** The same for a field of a Command that a Policy issues when this Domain Event happens. */
function settledInPolicy(
    model: Model,
    policy: Element,
    { of, on, field, from, fromField }: FieldOrigin,
    fieldsOf: (e: Element) => Field[] | undefined,
    isOld: boolean,
): Result<FieldOrigin, InvalidOrigin> {
    if (on === undefined || !eventsAt(model, of).includes(on)) {
        return invalid(
            `the Policy "${of}" has one operation for each Domain Event that triggers it, and "${on ?? ""}" is none of ` +
                'them; put the ID of one into "on"',
        );
    }
    const whole = { of, on, field, from };
    const target = fieldInCommands(model, policy, field, fieldsOf);
    // The fields of an original are those of another Model, where an Undo may bring one back.
    const isElsewhere = isOld && issuedBy(model, policy).some((c) => c.reference);
    if (!target && !isElsewhere) {
        return invalid(
            `"${field}" is no outermost field of a Command that the Policy "${of}" issues; for a field in a group, give the ` +
                "outermost group",
        );
    }
    const source = model.elements.find((e) => e.id === from);
    if (!source || (source.id !== on && source.id !== of && source.kind !== "read_model")) {
        return invalid(
            `"${target?.name ?? field}" can't come from "${from}": only from the Domain Event "${on}", from a Read Model, or ` +
                `from "${of}" itself, which then works it out. If there is none, leave set_field_origin out and add a Hot ` +
                "Spot that asks",
        );
    }
    if (!target || (isOld && source.reference)) return Ok({ ...whole, ...(fromField && { fromField }) });
    if (source.id === of) return Ok(whole);
    return withFieldThere(whole, target, source, fieldsOf(source) ?? [], fromField);
}

/** The origin with the ID of the field at the source: the one it names, or else one of the same name, if there is any. */
function withFieldThere(
    whole: FieldOrigin,
    target: Field,
    source: Element,
    there: Field[],
    fromField: string | undefined,
): Result<FieldOrigin, InvalidOrigin> {
    const every = allFields(there);
    if (!fromField) {
        const same = there.find((f) => sameWord(f.name, target.name));
        return Ok(same ? { ...whole, fromField: same.id } : whole);
    }
    const found = every.find((f) => f.id === fromField) ?? every.find((f) => sameWord(f.name, fromField));
    if (found) return Ok({ ...whole, fromField: found.id });
    return invalid(
        `"${source.label}" has no field "${fromField}" for "${target.name}" to come from; it has ` +
            `${there.map((f) => `"${f.name}"`).join(", ") || "none"}. If the Statement doesn't say which field it is, use fromField ""`,
    );
}

/** Whether the operation of the Command fills the fields of this owner. */
const isTarget = (model: Model, { is, id }: FieldOwner, command: string, handler: Element): boolean =>
    is === "aggregate"
        ? id === handler.id
        : is === "element" &&
          model.elements.some((e) => e.id === id && e.kind === "domain_event" && e.resultsFrom === command);
