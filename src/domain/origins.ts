// What the operation of a Command creates, and where the data of its aggregate and its Domain Events comes from
// (#70). Both are computed from the fields, which are matched by name and type. Modelers dictate only the
// exceptions: "the first pizza creates the Shopping Cart", "Place Order takes the lines from the Shopping Cart".
// `applyChanges` in `model.ts` calls this module and stays the only way in.
//
// A wrong origin is worse than none. So where the names and types don't decide it, the origin is unknown,
// and `gaps.ts` makes that a Gap.

import { Err, Ok, type Result } from "ts-results-es";
import {
    aggregateDetails,
    aggregateId,
    componentShowing,
    type DddLayer,
    dddElements,
    dddElementsOf,
    type FieldOwner,
    fieldOwners,
    shownFields,
} from "./ddd";
import { allFields, type Field, lacksFields } from "./fields";
import type { Element, Model } from "./model";

/** What an operation does with the aggregate it works on: make a new one, find one by its ID, or find or make it. */
export const CREATIONS = ["creates", "changes", "creates_if_missing"] as const;
export type Creation = (typeof CREATIONS)[number];

/** What Modelers said about the operation of a Command, in place of what is computed. */
export interface DictatedCreation {
    command: string;
    creation: Creation;
}

/** Where Modelers said that the operation of a Command takes a field from. */
export interface FieldOrigin {
    command: string;
    /** The ID of an outermost field of the aggregate, or of a Domain Event that results from the Command. */
    field: string;
    /** The ID of a Read Model, of the Command, or of its Component, for the aggregate. */
    from: string;
    /** The ID of the field there. Left out for the source as a whole; for the aggregate, it works the value out. */
    fromField?: string;
}

/** What the `DddLayer` stores of them: at most one creation per Command, and one origin per Command and field. */
export interface OriginLists {
    creations?: DictatedCreation[];
    origins?: FieldOrigin[];
}

export type InvalidOrigin = { kind: "invalidOrigin"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidOrigin" as const, reason });

// ---------- Reading ----------

/** A dictated origin, with what its IDs stand for. */
export interface KnownOrigin {
    field: Field;
    /** The Domain Event that has the field; left out for the aggregate. */
    event?: Element;
    /** The Read Model, the Command, or the Component, for its aggregate. */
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
    /** The Read Models it takes data from, in the order of the Model. */
    reads: Element[];
    dictated: KnownOrigin[];
    /** What the computed operation of the aggregate is called with; left out while the Command's fields aren't described. */
    inputs?: Input[];
    /** The fields of the aggregate it creates that come from nowhere. */
    unknown: Field[];
    /** The fields of its Domain Events that come from nowhere. */
    unknownInEvents: { event: Element; field: Field }[];
}

/** The creation that Modelers dictated for the Command. */
export const dictatedCreation = (model: Model, command: string): Creation | undefined =>
    model.ddd?.creations?.find((c) => c.command === command)?.creation;

/** Everything about the operation of the Command, which a Component of the Model handles; undefined for any other. */
export function originsOf(model: Model, command: Element): Origins | undefined {
    const component = model.elements.find((e) => e.id === command.handledBy);
    if (command.kind !== "command" || component?.kind !== "component") return undefined;

    const { fields, keepsNoData, onlyOne } = aggregateDetails(model, component.id) ?? {};
    const own = { id: aggregateId(component.id), name: component.label };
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
        ...aggregate.flatMap((field) => dictatedOrigin(model, command, component, field) ?? []),
        ...events.flatMap(({ event, fields: its }) =>
            its.flatMap((field) => {
                const origin = dictatedOrigin(model, command, component, field);
                return origin ? [{ ...origin, event }] : [];
            }),
        ),
    ];
    const isDictated = (f: Field) => dictated.some((o) => o.field.id === f.id);
    const reads = model.elements.filter((e) => e.kind === "read_model" && dictated.some((o) => o.from.id === e.id));

    // While nobody has described the Command's fields, that is the Gap, and nothing can be compared with them.
    const isOpen = (f: Field) => carried !== undefined && !isUndescribed(f) && !isDictated(f);
    const unknown =
        creation === "creates" || creation === "creates_if_missing"
            ? aggregate.filter((f) => isOpen(f) && !f.optional && !isOwnId(f) && !isCarried(model, f, carried ?? []))
            : [];
    const unknownInEvents = events.flatMap(({ event, fields: its }) =>
        its.filter((f) => isOpen(f) && !isKnownInEvent(f)).map((field) => ({ event, field })),
    );
    const result = resultingId();
    return {
        ...(creation && { creation }),
        ...(result && { result }),
        reads,
        dictated,
        ...(carried && { inputs: inputs(carried) }),
        unknown,
        unknownInEvents,
    };

    function computedCreation(): Creation | undefined {
        if (!carried) return undefined;
        if (onlyOne) return "creates_if_missing";
        if (ownIds.length === 0) return "creates";
        // Without an ID that may be missing, it makes a new one.
        return ownIds.every(({ optional }) => optional) ? "creates_if_missing" : "changes";
    }

    function resultingId(): Field | undefined {
        if (!creation || creation === "changes" || onlyOne) return undefined;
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
        const entity = dddElementsOf(model, component!.id).find((d) => d.kind === "entity" && isIdOf(f, d));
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
        if (f.type !== "id" || f.list || dictated.some((o) => o.fromField?.id === f.id)) return false;
        if (isOwnId(f)) return ownIds.length === 1;
        const isForRead = reads.some((r) => {
            const shownBy = componentShowing(model, r);
            return shownBy && isIdOf(f, { id: aggregateId(shownBy.id), name: shownBy.label });
        });
        return isForRead && ![aggregate, ...events.map((e) => e.fields)].some((its) => matching(f, its));
    }
}

/** The dictated origin of the field, unless its source is gone. */
function dictatedOrigin(
    model: Model,
    command: Element,
    component: Element,
    field: Field,
): Omit<KnownOrigin, "event"> | undefined {
    const origin = model.ddd?.origins?.find((o) => o.command === command.id && o.field === field.id);
    const from = origin && model.elements.find((e) => e.id === origin.from);
    if (!from || from.original?.removed) return undefined;
    if (origin.fromField === undefined) return { field, from };
    const fields =
        from.id === component.id
            ? shownFields(model, { fields: aggregateDetails(model, component.id)?.fields })
            : shownFields(model, from);
    const fromField = allFields(fields ?? []).find((f) => f.id === origin.fromField);
    return fromField && { field, from, fromField };
}

/** Whether the Command carries the field, or everything that is required inside it, for a new Entity also without its ID. */
function isCarried(model: Model, field: Field, carried: Field[]): boolean {
    if (matching(field, carried)) return true;
    const required = (field.fields ?? []).filter((f) => !f.optional);
    const entity = dddElements(model).find((d) => d.id === field.held?.id && d.kind === "entity");
    const isNewId = (f: Field) => !!entity && isIdOf(f, entity);
    return required.length > 0 && required.every((f) => isNewId(f) || isCarried(model, f, carried));
}

/** The field among these that has the same name and type. */
const matching = (field: Field, among: Field[]): Field | undefined =>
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

const hasNoType = (f: Field) => f.type === null && !f.held;
const hasInside = (f: Field) => !!f.held || f.type === "group";
/** What the field is, is itself still a Gap. */
const isUndescribed = (f: Field) => hasNoType(f) || lacksFields(f);

const isSameReferent = (a: Field, b: Field): boolean =>
    a.refersTo && b.refersTo
        ? a.refersTo.element === b.refersTo.element && a.refersTo.model === b.refersTo.model
        : sameWord(a.identifies ?? "", b.identifies ?? "");

/** Whether the field is the ID of this aggregate or Entity of the same Model: by its reference, or else by name. */
const isIdOf = (f: Field, { id, name }: { id: string; name: string }): boolean =>
    f.type === "id" &&
    (f.refersTo ? f.refersTo.model === undefined && f.refersTo.element === id : sameWord(f.identifies ?? "", name));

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

const sameWord = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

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

/** Says what the operation of the Command creates; with null, that is computed again. */
export function setCreation(
    model: Model,
    { command, creation }: { command: string; creation: Creation | null },
): Result<DddLayer, InvalidOrigin> {
    if (creation !== null && !CREATIONS.includes(creation)) {
        return invalid(`unknown creation "${creation}"; allowed: ${CREATIONS.join(", ")}`);
    }
    if (model.elements.find((e) => e.id === command)?.kind !== "command") {
        return invalid(`only the operation of a Command creates an aggregate, and "${command}" is no Command`);
    }
    const others = (model.ddd?.creations ?? []).filter((c) => c.command !== command);
    return Ok({ ...model.ddd, creations: creation ? [...others, { command, creation }] : others });
}

/** An origin as a change describes it. `fromField` may be the ID or the name of the field there. */
export interface OriginDescription {
    command: string;
    field: string;
    /** null: it is unknown again. */
    from: string | null;
    fromField?: string | null;
}

/** Says where a field comes from. Whether it can come from there is settled after all changes, by `settleOrigins`. */
export function setFieldOrigin(
    model: Model,
    { command, field, from, fromField }: OriginDescription,
): Result<DddLayer, InvalidOrigin> {
    if (!fieldOwners(model).some((o) => allFields(o.fields!).some((f) => f.id === field))) {
        return invalid(`there is no field with ID "${field}"`);
    }
    const others = (model.ddd?.origins ?? []).filter((o) => o.command !== command || o.field !== field);
    return Ok({
        ...model.ddd,
        origins: from ? [...others, { command, field, from, ...(fromField && { fromField }) }] : others,
    });
}

/**
 * The layer after a Statement, and what is wrong with what the Statement itself said. What was dictated before goes
 * without a word when its Command, its field or its source is gone: the Gap is back then. `fieldsOf` gives the fields
 * that an Element shows, also those of an original in another Model.
 */
export function settleOrigins(
    before: Model,
    model: Model,
    fieldsOf: (e: Element) => Field[] | undefined,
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
        const isOld = !!before.ddd?.origins?.some(
            (b) => b.command === o.command && b.field === o.field && b.from === o.from && b.fromField === o.fromField,
        );
        const settled = settledOrigin(model, o, fieldsOf, isOld);
        if (settled.isOk()) return [settled.value];
        if (!isOld) problems.push(settled.error.reason);
        return [];
    });
    return { layer: { ...model.ddd, creations, origins }, problems };
}

/** The Component that handles the Command, or the System under Design in its place. */
function handlerOf(model: Model, id: string): Element | undefined {
    const command = model.elements.find((e) => e.id === id && e.kind === "command");
    const handler = model.elements.find((e) => e.id === command?.handledBy);
    return handler?.kind === "component" || handler?.systemUnderDesign ? handler : undefined;
}

function creationProblem(model: Model, { command }: DictatedCreation): string | undefined {
    const handler = handlerOf(model, command);
    if (!handler) {
        return (
            `the Command "${command}" creates no aggregate here, because no Component of this Model handles it; leave ` +
            "set_creation out and say so in the summary"
        );
    }
    if (!aggregateDetails(model, handler.id)?.keepsNoData) return undefined;
    return (
        `the Command "${command}" creates no aggregate, because the Component "${handler.id}" keeps no data; leave ` +
        "set_creation out and add a Hot Spot that asks which is right"
    );
}

/** The origin with the ID of the field it names, or why there can't be such an origin. */
function settledOrigin(
    model: Model,
    { command, field, from, fromField }: FieldOrigin,
    fieldsOf: (e: Element) => Field[] | undefined,
    isOld: boolean,
): Result<FieldOrigin, InvalidOrigin> {
    const handler = handlerOf(model, command);
    if (!handler) {
        return invalid(`"${command}" is no Command that a Component of this Model handles, so it has no origins here`);
    }
    const owner = fieldOwners(model).find((o) => allFields(o.fields!).some((f) => f.id === field));
    const target = owner?.fields?.find((f) => f.id === field);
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
    const whole = { command, field, from };
    // Its fields are those of another Model, where an Undo may bring one back.
    if (isOld && source.reference) return Ok({ ...whole, ...(fromField && { fromField }) });
    // A field of the aggregate that comes from the aggregate is one that it works out itself.
    if (isAggregate && owner.is === "aggregate") return Ok(whole);
    const there = (isAggregate ? aggregateDetails(model, handler.id)?.fields : fieldsOf(source)) ?? [];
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
