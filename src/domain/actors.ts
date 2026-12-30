// What the application knows about whoever uses it as an Actor: the fields of the Actor (ADR 0028). They are described
// like those of any Element, and `fields.ts` and `ddd.ts` own the rules for that. What differs for an Actor is here, and
// so is which fields of a Command take their value from the Actor who issues it, and which inputs of the Lookup of a Read
// Model from the Actor who sees it. `neededFrom` in `ddd.ts` gives both, and they have the same rules. That is computed by name and type, as in
// `origins.ts`, and Modelers dictate only the exceptions. `applyChanges` in `model.ts` calls this module.
//
// What is said about an Actor in one Model holds in every Model of the Room that has an Actor of the same name.
// `resolveReferences` brings along what the others say, and here it is put together.

import { Err, Ok, type Result } from "ts-results-es";
import { type DddLayer, isLinked, neededFrom, shownFields } from "./ddd";
import { allFields, type Field, isFromOtherModel } from "./fields";
import type { Element, Model } from "./model";
import { idsOfItsAggregate, isUndescribed, matching, refersToSame } from "./origins";
import { sameWord } from "./words";

/** Where the value of a field comes from when an Actor issues the Command or sees the Read Model: they enter it, the application knows it, or nobody gives it. */
export const ACTOR_ORIGINS = ["entered", "from_actor", "left_out"] as const;
export type ActorOrigin = (typeof ACTOR_ORIGINS)[number];

/** What Modelers said about one field of a Command, or one input of a Lookup, for this Actor, in place of what is computed. */
export interface DictatedActorOrigin {
    actor: string;
    /** The ID of the Command or Read Model. */
    of: string;
    /** The ID of an outermost field of the Command, or of the Lookup of the Read Model. */
    field: string;
    origin: ActorOrigin;
    /** From the Actor only: the ID of the field there, at any depth. */
    fromField?: string;
}

/** What the `DddLayer` stores of them: at most one per Actor, field and what has it. */
export interface ActorOriginList {
    actorOrigins?: DictatedActorOrigin[];
}

export type InvalidActorOrigin = { kind: "invalidActorOrigin"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidActorOrigin" as const, reason });

// ---------- What an Actor is known by ----------

/** What another Model of the Room says about an Actor of the same name. */
export interface KnownElsewhere {
    /** Its number and its Title. */
    model: number;
    title: string | null;
    /** As this Model shows them: their IDs have the number of the other Model in front. */
    fields: Field[];
}

/** An outermost field of an Actor. */
export interface KnownField {
    field: Field;
    /** The other Model that says it; left out for a field of this Model. */
    saidIn?: KnownElsewhere;
    /** The Room's Models say two different types for it, so nobody knows its value. */
    disputed?: true;
}

type KnownActor = Pick<Element, "id" | "fields" | "knownElsewhere" | "formerlyKnownBy">;

/** Every outermost field that this Model and the others say, also the same one several times: first those of this Model. */
const saidAbout = (model: Model, actor: KnownActor): KnownField[] => [
    ...(shownFields(model, { fields: actor.fields }) ?? []).map((field) => ({ field })),
    ...(actor.knownElsewhere ?? []).flatMap((saidIn) => saidIn.fields.map((field) => ({ field, saidIn }))),
];

/** Whether both have the same type, as far as anybody has said it. */
const haveSameType = (a: Field, b: Field): boolean => !!matching(a, [b]) && !!matching(b, [a]);

/**
 * The outermost fields of the Actor: all of this Model, then what the Room's other Models add. The same field with the
 * same type stands here once, and one with two different types once for each. One that is still undecided in another
 * Model adds nothing if somebody has decided it.
 */
export function knownFields(model: Model, actor: KnownActor): KnownField[] {
    const said = saidAbout(model, actor);
    return said.flatMap((known, i) => {
        const { field, saidIn } = known;
        const isAdded = (other: KnownField, at: number) =>
            isUndescribed(field)
                ? at < i || !isUndescribed(other.field)
                : at < i && !isUndescribed(other.field) && haveSameType(other.field, field);
        const isSameName = (other: KnownField) => other !== known && sameWord(other.field.name, field.name);
        if (saidIn && said.some((other, at) => isSameName(other) && isAdded(other, at))) return [];
        const disputed = said.some((other) => isSameName(other) && !haveSameType(other.field, field));
        return [{ ...known, ...(disputed && { disputed: true as const }) }];
    });
}

/** The same with each field once, whatever types it has: the first place that says it, and a decided one if there is any. */
export function knownOnce(model: Model, actor: KnownActor): KnownField[] {
    const known = knownFields(model, actor);
    const named = (name: string) => known.filter((k) => sameWord(k.field.name, name));
    return known
        .filter((k) => named(k.field.name)[0] === k)
        .map((k) => named(k.field.name).find((other) => !isUndescribed(other.field)) ?? k);
}

/** The field with this ID or, once no Model that counts has it, the one that has its name; undefined if there is none. */
function knownWithId(model: Model, actor: KnownActor, id: string): Pick<KnownField, "field" | "disputed"> | undefined {
    const once = knownOnce(model, actor);
    const withinOne = (among: KnownField[], isIt: (f: Field) => boolean) => {
        for (const { field: outermost } of among) {
            const field = allFields([outermost]).find(isIt);
            const disputed = once.find((k) => sameWord(k.field.name, outermost.name))?.disputed;
            if (field) return { field, ...(disputed && { disputed }) };
        }
        return undefined;
    };
    const name = actor.formerlyKnownBy?.find((f) => f.id === id)?.name;
    return (
        withinOne(saidAbout(model, actor), (f) => f.id === id) ??
        (name === undefined ? undefined : withinOne(once, (f) => sameWord(f.name, name)))
    );
}

// ---------- Where the fields of a Command and the inputs of a Lookup come from ----------

/** What the Actor supplies, or that nobody knows it yet. It is never said to be entered then. */
export type SuppliedOrigin = ActorOrigin | "unknown";

/**
 * Why Dictastorm asks about a field, because names and types don't decide it (ADR 0028):
 * - `own_id`: it is the ID of what the Command works on or the Read Model shows, which may be the Actor or somebody else.
 * - `other_id`: a field of the Actor has the same name and is an ID too, but of something else.
 * - `other_name`: it refers to the same thing as a field of the Actor with another name.
 * - `not_known`: another Actor supplies it, and this one doesn't have it.
 * - `said_nowhere`: a Modeler said that it comes from a field of the Actor that no Model that counts says now.
 * - `required`: a Modeler said that this Actor leaves it out, but the Command or the Lookup requires it.
 */
export type SupplyQuestion = "own_id" | "other_id" | "other_name" | "not_known" | "said_nowhere" | "required";

/** An outermost field that an Actor has to give (`neededFrom`), and where its value comes from for a certain Actor. */
export interface SuppliedField {
    field: Field;
    origin: SuppliedOrigin;
    /** From the Actor only: their field. */
    fromField?: Field;
    /** A Modeler said it. */
    dictated?: true;
    /** The Room's Models say two different types for the field of the Actor. That is a Gap at the Actor. */
    disputed?: true;
    /** What Dictastorm asks about it; `theirs` is the field of the Actor that it may come from. */
    question?: { why: SupplyQuestion; theirs?: Field };
}

/**
 * Where each field of the Command comes from when this Actor issues it, or each input of the Lookup when they see the Read
 * Model; none while it needs nothing from them. A field that another Actor supplies and this one doesn't have is
 * unknown, until a Modeler says whether this one enters it.
 */
export function suppliedBy(model: Model, actor: Element, of: Element): SuppliedField[] {
    const others = actorsAt(model, of)
        .filter((other) => other.id !== actor.id)
        .map((other) => suppliedAlone(model, other, of));
    return suppliedAlone(model, actor, of).map(({ isSettled, ...supplied }, i): SuppliedField => {
        if (supplied.origin !== "entered" || isSettled) return supplied;
        const elsewhere = others.map((fields) => fields[i]!.origin);
        const { field } = supplied;
        if (elsewhere.includes("from_actor")) return { field, origin: "unknown", question: { why: "not_known" } };
        // What the other Actor supplies has to be decided first. That may answer this too.
        return elsewhere.includes("unknown") ? { field, origin: "unknown" } : supplied;
    });
}

/** Whether the Actor issues this Command, or sees this Read Model. */
const isUsedBy = (model: Model, actor: string, { id, kind }: Element): boolean =>
    kind === "read_model" ? isLinked(model, id, actor) : isLinked(model, actor, id);

const actorsAt = (model: Model, of: Element): Element[] =>
    model.elements.filter((e) => e.kind === "actor" && isUsedBy(model, e.id, of));

/** `isSettled`: that it is entered is dictated or follows from another field, so no other Actor changes it. */
type SuppliedAlone = SuppliedField & { isSettled?: true };

/**
 * The same as if no other Actor used the Command or Read Model. What was dictated with a field of the Actor rests while no Model that
 * counts says that field. Then the computed rule holds, but it can't make the field an entered one.
 */
function suppliedAlone(model: Model, actor: Element, of: Element): SuppliedAlone[] {
    const known = knownOnce(model, actor);
    const single = singleFields(knownFields(model, actor).map((k) => k.field));
    const ownIds = idsOfItsAggregate(model, of);
    const supplied = (neededFrom(model, of) ?? []).map((field): SuppliedAlone => {
        const said = model.ddd?.actorOrigins?.find((o) => isSame(o, { actor: actor.id, of: of.id, field: field.id }));
        const named = said?.fromField === undefined ? undefined : knownWithId(model, actor, said.fromField);
        if (said && (said.origin !== "from_actor" || named)) {
            const isContradiction = said.origin === "left_out" && !field.optional;
            return {
                field,
                ...comingFrom(named, said.origin),
                dictated: true,
                ...(said.origin === "entered" && { isSettled: true as const }),
                ...(isContradiction && { question: { why: "required" as const } }),
            };
        }
        // While its type is disputed, nobody can say whether a field of the same name is the same one.
        const same = known.find(
            (k) => sameWord(k.field.name, field.name) && (k.disputed || matching(field, [k.field])),
        );
        if (same && !same.disputed && ownIds.includes(field.id)) return asking(field, "own_id", same.field);
        if (same) return { field, ...comingFrom(same, "from_actor") };
        if (said) return asking(field, "said_nowhere");
        const sameName = single.find((f) => sameWord(f.name, field.name) && areOtherIds(f, field));
        if (sameName) return asking(field, "other_id", sameName);
        const theirs = single.find((f) => refersToSame(f, field));
        return theirs ? asking(field, "other_name", theirs) : { field, origin: "entered" };
    });
    // The Actor is only one of those that the IDs refer to, so the others are somebody else.
    const taken = supplied.flatMap((s) => (s.origin === "from_actor" && s.fromField ? [s.fromField] : []));
    return supplied.map((s): SuppliedAlone => {
        const { field, question } = s;
        if (question?.why !== "other_name") return s;
        if (taken.some((f) => refersToSame(f, field))) return { field, origin: "entered", isSettled: true };
        // The Room's Models have to agree first, because then that one may come from the Actor.
        const isWaiting = supplied.some((other) => other.disputed && refersToSame(other.field, field));
        return isWaiting ? { field, origin: "unknown" } : s;
    });
}

/** Whether both are IDs, but of different things. A list of IDs never is that of the Actor. */
const areOtherIds = (a: Field, b: Field): boolean =>
    [a, b].every((f) => f.type === "id" && !f.list) && !refersToSame(a, b);

const comingFrom = (
    from: Pick<KnownField, "field" | "disputed"> | undefined,
    origin: ActorOrigin,
): Omit<SuppliedField, "field"> =>
    from?.disputed ? { origin: "unknown", disputed: true } : { origin, ...(from && { fromField: from.field }) };

const asking = (field: Field, why: SupplyQuestion, theirs?: Field): SuppliedField => ({
    field,
    origin: "unknown",
    question: { why, ...(theirs && { theirs }) },
});

/** All fields at any depth of which there is one value only: none that is a list or inside one. */
const singleFields = (fields: Field[]): Field[] =>
    fields.flatMap((f) => (f.list ? [] : [f, ...singleFields(f.fields ?? [])]));

/**
 * The same for each Actor who issues the Command or sees the Read Model. Empty while no such Actor has fields and nothing is dictated, because
 * then there is nothing to say: everything is entered.
 */
export function suppliedByActors(model: Model, of: Element): { actor: Element; fields: SuppliedField[] }[] {
    const actors = actorsAt(model, of)
        .map((actor) => ({ actor, fields: suppliedBy(model, actor, of) }))
        .filter(({ fields }) => fields.length > 0);
    const isSaid = actors.some(
        ({ actor, fields }) => saidAbout(model, actor).length > 0 || fields.some((f) => f.dictated || f.question),
    );
    return isSaid ? actors : [];
}

/** One field that Dictastorm asks about, for one Actor and one Command or Read Model. */
export interface AskedSupply {
    /** By this, a Gap names the Actor and the Command or Read Model. */
    id: string;
    actor: Element;
    /** The Command or Read Model. */
    of: Element;
    supplied: SuppliedField & { question: NonNullable<SuppliedField["question"]> };
}

/** Everything that Dictastorm asks about what the Actors of this Command or Read Model supply. */
export function askedSupplies(model: Model, of: Element): AskedSupply[] {
    if (!isNeeding(of)) return [];
    return suppliedByActors(model, of).flatMap(({ actor, fields }) =>
        fields.flatMap(({ question, ...supplied }) =>
            question
                ? [{ id: `${of.id}/supplied-by/${actor.id}`, actor, of, supplied: { ...supplied, question } }]
                : [],
        ),
    );
}

/** The one that a Gap names by this ID and this field. */
export const askedSupplyWith = (model: Model, id: string, field: string | undefined): AskedSupply | undefined =>
    model.elements
        .flatMap((e) => askedSupplies(model, e))
        .find((asked) => asked.id === id && asked.supplied.field.id === field);

/**
 * What an Actor supplies for one Command or Read Model that they use in several Models of an export: one adapter does it for all of
 * them. For each field, what is dictated wins over what is computed. If two Models still differ, it is unknown if one of
 * them says so, and otherwise it comes from the Actor, because that mistake is visible (ADR 0028).
 */
export function combined<A>(places: { actor: A; fields: SuppliedField[] }[]): (SuppliedField & { actor: A })[] {
    const all = places.flatMap(({ actor, fields }) => fields.map((f) => ({ ...f, actor })));
    const weights: Record<SuppliedOrigin, number> = { entered: 0, left_out: 0, from_actor: 1, unknown: 2 };
    const weight = (f: SuppliedField) => (f.dictated ? 3 : 0) + weights[f.origin];
    return all
        .filter((f, i) => all.findIndex((other) => sameWord(other.field.name, f.field.name)) === i)
        .map((f) =>
            all
                .filter((other) => sameWord(other.field.name, f.field.name))
                .reduce((best, other) => (weight(other) > weight(best) ? other : best)),
        );
}

const isSame = (a: Pick<DictatedActorOrigin, "actor" | "of" | "field">, b: typeof a) =>
    a.actor === b.actor && a.of === b.of && a.field === b.field;

// ---------- Changing ----------

/** Whether an Actor may have to give something for it. */
const isNeeding = ({ kind }: Element): boolean => kind === "command" || kind === "read_model";

/** That the Command has no such field, or the Lookup no such input. */
const lacks = ({ id, kind }: Element, field: string, outermost = ""): string =>
    kind === "read_model"
        ? `the Lookup of the Read Model "${id}" has no ${outermost}input "${field}"`
        : `the Command "${id}" has no ${outermost}field "${field}"`;

/** An origin as a change describes it. `fromField` may be the ID or the name of the field of the Actor. */
export interface ActorOriginDescription extends Omit<DictatedActorOrigin, "origin" | "fromField"> {
    /** null: what is computed counts again. */
    origin: ActorOrigin | null;
    fromField?: string | null;
}

/**
 * Says where a field of the Command comes from when this Actor issues it, or an input of the Lookup when they see the
 * Read Model. Whether they do, and have the field, is settled after all changes. `fieldsOf` gives what `neededFrom`
 * does, also for an original in another Model.
 */
export function setActorOrigin(
    model: Model,
    { actor, of, field: named, origin, fromField }: ActorOriginDescription,
    fieldsOf: (e: Element) => Field[] | undefined,
): Result<DddLayer, InvalidActorOrigin> {
    if (origin !== null && !ACTOR_ORIGINS.includes(origin)) {
        return invalid(`unknown origin "${origin}" of a field; allowed: ${ACTOR_ORIGINS.join(", ")}`);
    }
    if (model.elements.find((e) => e.id === actor)?.kind !== "actor") return invalid(`"${actor}" is no Actor`);
    const element = model.elements.find((e) => e.id === of);
    if (!element || !isNeeding(element)) return invalid(`"${of}" is no Command and no Read Model`);
    if (fromField && origin !== "from_actor") {
        return invalid(
            `a field of the Actor is named only with origin "from_actor"; leave fromField empty for "${named}"`,
        );
    }
    const fields = fieldsOf(element) ?? [];
    // The field may be that of an original in another Model, which has no ID here, so Claude names it.
    const field =
        fields.find((f) => f.id === named) ??
        (element.reference ? fields.find((f) => sameWord(f.name, named)) : undefined);
    if (!field) {
        return invalid(
            allFields(fields).some((f) => f.id === named)
                ? `the field "${named}" is inside another field; say it about the outermost one instead`
                : `${lacks(element, named)}; add it before set_actor_origin, if the Statement says so`,
        );
    }
    const place = { actor, of, field: field.id };
    const others = (model.ddd?.actorOrigins ?? []).filter((o) => !isSame(o, place));
    const said = origin && { ...place, origin, ...(origin === "from_actor" && { fromField: fromField || field.name }) };
    return Ok({ ...model.ddd, actorOrigins: said ? [...others, said] : others });
}

/**
 * The layer after a Statement, and what is wrong with what the Statement itself said. What was dictated before goes
 * without a word when its Actor, its Command or Read Model, one of the two fields or the Link is gone. A field of the Actor that another
 * Model says is never gone, because an Undo or Hang back may bring it back. `model` knows what the other Models say.
 */
export function settleActorOrigins(
    before: Model,
    model: Model,
    fieldsOf: (e: Element) => Field[] | undefined,
): { layer: DddLayer; problems: string[] } {
    const problems: string[] = [];
    const actorOrigins = model.ddd?.actorOrigins?.flatMap((o): DictatedActorOrigin[] => {
        const isOld = !!before.ddd?.actorOrigins?.some(
            (b) => isSame(b, o) && b.origin === o.origin && b.fromField === o.fromField,
        );
        const settled = settledActorOrigin(before, model, o, fieldsOf, isOld);
        if (settled.isOk()) return [settled.value];
        if (!isOld) problems.push(settled.error.reason);
        return [];
    });
    return { layer: { ...model.ddd, actorOrigins }, problems };
}

/** The origin with the ID of the field it names, or why there can't be such an origin. */
function settledActorOrigin(
    before: Model,
    model: Model,
    said: DictatedActorOrigin,
    fieldsOf: (e: Element) => Field[] | undefined,
    isOld: boolean,
): Result<DictatedActorOrigin, InvalidActorOrigin> {
    const { actor: actorId, of, field: fieldId, fromField } = said;
    const [actor, element] = [actorId, of].map((id) => model.elements.find((e) => e.id === id));
    if (!actor || !element) return invalid(`"${actorId}" or "${of}" was removed; leave set_actor_origin out`);
    if (!isUsedBy(model, actorId, element)) {
        const uses = element.kind === "read_model" ? "see the Read Model" : "issue the Command";
        return invalid(
            `the Actor "${actorId}" doesn't ${uses} "${of}"; add the Link first, if the Statement says so, or ` +
                "leave set_actor_origin out",
        );
    }
    const field = fieldsOf(element)?.find((f) => f.id === fieldId);
    // The fields of an original are those of another Model, where an Undo may bring one back.
    if (!field && !(isOld && element.reference)) {
        return invalid(`${lacks(element, fieldId, "outermost ")}; leave set_actor_origin out`);
    }
    if (fromField === undefined) return Ok(said);
    if (allFields(saidAbout(model, actor).map((k) => k.field)).some((f) => f.id === fromField)) return Ok(said);
    if (isOld && isFromOtherModel(fromField)) return Ok(said);
    const known = knownOnce(model, actor).map((k) => k.field);
    // If the field was removed here, another Model may still say it.
    const removed = allFields(before.elements.find((e) => e.id === actorId)?.fields ?? []).find(
        (f) => f.id === fromField,
    );
    const name = isOld && removed ? removed.name : fromField;
    // An outermost field first, as when an origin names a field.
    const found = [...known, ...allFields(known)].find((f) => sameWord(f.name, name));
    if (found) return Ok({ ...said, fromField: found.id });
    return invalid(
        `the Actor "${actorId}" has no field "${fromField}" for "${field?.name ?? fieldId}" to come from; it has ` +
            `${known.map((f) => `"${f.name}"`).join(", ") || "none"}. Name one of these in fromField. Add the field to the ` +
            "Actor only if the Statement says that the application knows it, and otherwise leave set_actor_origin out",
    );
}

/**
 * The layer in which what is dictated about the fields of this Command, or the inputs of this Read Model, follows them:
 * `there(id)` gives the one that it shows instead of the one with that ID, because it was given a reference or lost it.
 */
export const withActorOriginsMoved = (
    layer: DddLayer,
    of: string,
    there: (field: string) => string | undefined,
): DddLayer => ({
    ...layer,
    actorOrigins: layer.actorOrigins?.flatMap((o) => {
        const field = o.of === of ? there(o.field) : o.field;
        return field === undefined ? [] : [{ ...o, field }];
    }),
});

/** The layer without what is dictated about this Actor and this Command or Read Model. */
export const withoutActorOriginsOf = (layer: DddLayer, actor: string, of: string): DddLayer => ({
    ...layer,
    actorOrigins: layer.actorOrigins?.filter((o) => o.actor !== actor || o.of !== of),
});

// ---------- The rules for the fields of an Actor ----------

/**
 * What is wrong with the fields of the Actors, after all changes. None is optional, because a value that may be missing
 * would have to be asked for, and then it could be that of somebody else.
 */
export const actorFieldProblems = (model: Model): string[] =>
    model.elements
        .filter((e) => e.kind === "actor")
        .flatMap(({ label, fields }) =>
            allFields(fields ?? [])
                .filter((f) => f.optional)
                .map(
                    (f) =>
                        `the field "${f.name}" (ID "${f.id}") of the Actor "${label}" can't be optional, because it says ` +
                        "what the application knows about everybody who is this Actor. Somebody who isn't logged in is " +
                        "an Actor of their own, e.g. a Visitor. Make the field required, or leave it out and say so in " +
                        "the summary",
                ),
        );
