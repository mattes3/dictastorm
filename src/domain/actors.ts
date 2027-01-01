// What the application knows about whoever uses it as an Actor: the fields of the Actor (ADR 0028). They are described
// like those of any Element, and `fields.ts` and `ddd.ts` own the rules for that. What differs for an Actor is here, and
// so is which fields of a Command take their value from the Actor who issues it, and which inputs of the Lookup of a Read
// Model from the Actor who sees it. `neededFrom` in `ddd.ts` gives both, and they have the same rules. That is computed
// by name and type, as in `origins.ts`, and Modelers dictate only the exceptions. `applyChanges` in `model.ts` calls
// this module.
//
// What is said about an Actor in one Model holds in every Model of the Room that has an Actor of the same name. What an
// Actor supplies is compared with every Model that shows the same Command or Read Model, but decided in each one.
// `resolveReferences` brings along what the others say, and here it is put together.

import { Err, Ok, type Result } from "ts-results-es";
import { type DddLayer, isLinked, neededFrom, shownFields } from "./ddd";
import { allFields, allWays, type Field, isFromOtherModel, wayAlong } from "./fields";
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
    /** The ID of a field of the Command, or of the Lookup of the Read Model, at any depth. */
    field: string;
    /**
     * The IDs of the fields it is in, from the outermost one on; left out for an outermost field. Two fields may hold the
     * same Value Object, so the ID of a field inside doesn't say which one is meant.
     */
    inside?: string[];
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
 * - `in_group`: a field of the Actor has the same name and type, but this one is inside another field, which may be about somebody else.
 * - `said_elsewhere`: in another Model, a Modeler said that it comes from this field of the same Actor.
 * - `not_known`: another Actor supplies it, or may do so in another Model, and this one doesn't have it.
 * - `said_nowhere`: a Modeler said that it comes from a field of the Actor that no Model that counts says now.
 * - `required`: a Modeler said that this Actor leaves it out, but the Command or the Lookup requires it.
 */
export type SupplyQuestion =
    | "own_id"
    | "other_id"
    | "other_name"
    | "in_group"
    | "said_elsewhere"
    | "not_known"
    | "said_nowhere"
    | "required";

/** A field that an Actor has to give (`neededFrom`), and where its value comes from for a certain Actor. */
export interface SuppliedField {
    field: Field;
    /** The fields it is in, from the outermost one on; left out for an outermost field. */
    inside?: Field[];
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

/** The field, after those it is in. */
export const wayOf = ({ field, inside = [] }: Pick<SuppliedField, "field" | "inside">): Field[] => [...inside, field];

const isSamePath = (a: string[], b: string[]): boolean => a.length === b.length && a.every((id, i) => id === b[i]);
const pathOf = (supplied: SuppliedField): string[] => wayOf(supplied).map((f) => f.id);

/** "customer ID in the recipient": two groups may have a field of the same name. */
export const suppliedName = (supplied: Pick<SuppliedField, "field" | "inside">): string =>
    wayOf(supplied)
        .map((f) => f.name)
        .reverse()
        .join(" in the ");

/**
 * What an Actor of another Model that counts supplies for the same Command or Read Model. Only what may not be entered is
 * here, and it names its fields by their IDs at the original, which both Models have.
 */
export interface SuppliedElsewhere {
    /** The name of the Actor, who may be one of this Model too. */
    actor: string;
    /** `fromField`: the name of the field of the Actor. */
    fields: { path: string[]; origin: "from_actor" | "unknown"; fromField?: string }[];
}

/** What the Actors of this Model supply for the Command or Read Model, as other Models get to know it. Empty if all of it is entered. */
export const suppliedForOthers = (model: Model, of: Element): SuppliedElsewhere[] =>
    actorsAt(model, of).flatMap((actor) => {
        const fields = suppliedAlone(model, actor, of).flatMap((s): SuppliedElsewhere["fields"] => {
            const { origin, fromField } = s;
            if (origin !== "from_actor" && origin !== "unknown") return [];
            return [{ path: pathOf(s), origin, ...(fromField && { fromField: fromField.name }) }];
        });
        return fields.length > 0 ? [{ actor: actor.label, fields }] : [];
    });

/**
 * Where each field of the Command comes from when this Actor issues it, or each input of the Lookup when they see the Read
 * Model; none while it needs nothing from them. A field that another Actor supplies and this one doesn't have is
 * unknown, until a Modeler says whether this one enters it. What counts for a field counts for everything inside it. So a
 * field inside another one is listed only if something else is said about it, or if its origin is unknown.
 */
export function suppliedBy(model: Model, actor: Element, of: Element): SuppliedField[] {
    const others = actorsAt(model, of)
        .filter((other) => other.id !== actor.id)
        .map((other) => suppliedAlone(model, other, of));
    const compared = suppliedAlone(model, actor, of).map((supplied): SuppliedAlone => {
        const { origin, dictated, isSettled, field, inside, question, isSaid } = supplied;
        // What a Modeler said about this Actor in another Model is a better guess than what this one would ask about.
        const isGuess = !!question?.theirs;
        if (dictated || (origin !== "entered" && !isGuess)) return supplied;
        const path = pathOf(supplied);
        const elsewhere = (of.suppliedElsewhere ?? []).flatMap(({ actor, fields }) =>
            fields.filter((f) => isSamePath(f.path, path)).map((f) => ({ ...f, actor })),
        );
        const unknown = { field, ...(inside && { inside }), origin: "unknown" as const };
        const notKnown = { ...unknown, question: { why: "not_known" as const } };
        const own = elsewhere.find((e) => e.origin === "from_actor" && sameWord(e.actor, actor.label));
        if (own) {
            const theirs = own.fromField === undefined ? undefined : knownNamed(model, actor, own.fromField);
            if (theirs) return { ...unknown, question: { why: "said_elsewhere", theirs }, ...(isSaid && { isSaid }) };
            if (!isGuess) return notKnown;
        }
        if (isSettled || isGuess) return supplied;
        const here = others.map((fields) => fields.find((f) => isSamePath(pathOf(f), path))?.origin);
        if ([...here, ...elsewhere.map((e) => e.origin)].includes("from_actor")) return notKnown;
        // What the other Actor supplies has to be decided first. That may answer this too.
        if (here.includes("unknown")) return unknown;
        // Nobody sees here that another Model asks, so this one doesn't wait for the answer.
        return elsewhere.length > 0 ? notKnown : supplied;
    });
    const isAnswered = ({ inside = [] }: SuppliedField) =>
        inside.some((_, i) => {
            const around = compared.find((c) =>
                isSamePath(
                    pathOf(c),
                    inside.slice(0, i + 1).map((f) => f.id),
                ),
            );
            return around && around.origin !== "entered";
        });
    return compared
        .filter((s) => !s.inside || s.isSaid || (s.origin !== "entered" && !isAnswered(s)))
        .map(({ isSettled: _, isSaid: __, ...supplied }) => supplied);
}

/** The field of the Actor with this name, an outermost one first. */
function knownNamed(model: Model, actor: KnownActor, name: string): Field | undefined {
    const known = knownOnce(model, actor).map((k) => k.field);
    return [...known, ...allFields(known)].find((f) => sameWord(f.name, name));
}

/** Whether the Actor issues this Command, or sees this Read Model. */
const isUsedBy = (model: Model, actor: string, { id, kind }: Element): boolean =>
    kind === "read_model" ? isLinked(model, id, actor) : isLinked(model, actor, id);

/** The Actors who issue this Command, or see this Read Model. */
export const actorsAt = (model: Model, of: Element): Element[] =>
    model.elements.filter((e) => e.kind === "actor" && isUsedBy(model, e.id, of));

/**
 * `isSettled`: that it is entered follows from another field, so no other Actor changes it.
 * `isSaid`: a Modeler said something about this very field, also if it rests now.
 */
type SuppliedAlone = SuppliedField & { isSettled?: true; isSaid?: true };

/**
 * The same as if no other Actor used the Command or Read Model, also with every field inside an entered one. What was
 * dictated with a field of the Actor rests while no Model that counts says that field. Then the computed rule holds, but
 * it can't make the field an entered one.
 */
function suppliedAlone(model: Model, actor: Element, of: Element): SuppliedAlone[] {
    const known = knownOnce(model, actor);
    const single = singleFields(knownFields(model, actor).map((k) => k.field));
    const ownIds = idsOfItsAggregate(model, of);
    const saidAt = (way: Field[]) =>
        model.ddd?.actorOrigins?.find((o) => isSame(o, { actor: actor.id, of: of.id, ...placeAt(way) }));
    /** What is said about the innermost of the fields around it that somebody said something about. */
    const saidAround = (inside: Field[]) =>
        inside.map((_, i) => saidAt(inside.slice(0, i + 1))).findLast((said) => said !== undefined);

    const suppliedAt = (field: Field, inside: Field[]): SuppliedAlone => {
        const at = { field, ...(inside.length > 0 && { inside }) };
        const said = saidAt([...inside, field]);
        const isSaid = said && { isSaid: true as const };
        const named = said?.fromField === undefined ? undefined : knownWithId(model, actor, said.fromField);
        if (said && (said.origin !== "from_actor" || named)) {
            const isContradiction =
                said.origin === "left_out" && !field.optional && saidAround(inside)?.origin !== "left_out";
            return {
                ...at,
                ...comingFrom(named, said.origin),
                dictated: true,
                ...isSaid,
                ...(isContradiction && { question: { why: "required" as const } }),
            };
        }
        const asking = (why: SupplyQuestion, theirs?: Field): SuppliedAlone => ({
            ...at,
            origin: "unknown",
            question: { why, ...(theirs && { theirs }) },
            ...isSaid,
        });
        // While its type is disputed, nobody can say whether a field of the same name is the same one.
        const same = known.find(
            (k) => sameWord(k.field.name, field.name) && (k.disputed || matching(field, [k.field])),
        );
        if (same && !same.disputed && inside.length > 0) return asking("in_group", same.field);
        if (same && !same.disputed && ownIds.includes(field.id)) return asking("own_id", same.field);
        if (same) return { ...at, ...comingFrom(same, "from_actor"), ...isSaid };
        if (said) return asking("said_nowhere");
        const sameName = single.find((f) => sameWord(f.name, field.name) && areOtherIds(f, field));
        if (sameName) return asking("other_id", sameName);
        const theirs = single.find((f) => refersToSame(f, field));
        return theirs ? asking("other_name", theirs) : { ...at, origin: "entered" };
    };
    const suppliedIn = (fields: Field[], inside: Field[] = []): SuppliedAlone[] =>
        fields.flatMap((field) => {
            const supplied = suppliedAt(field, inside);
            const within = suppliedIn(field.fields ?? [], [...inside, field]);
            // The answer holds for everything inside, apart from what is said about a single field there.
            const isOpen = supplied.origin === "entered" && !supplied.dictated;
            return [supplied, ...(isOpen ? within : within.filter((s) => s.isSaid))];
        });

    const supplied = suppliedIn(neededFrom(model, of) ?? []);
    // The Actor is only one of those that the IDs refer to, so the others are somebody else.
    const taken = supplied.flatMap((s) => (s.origin === "from_actor" && s.fromField ? [s.fromField] : []));
    return supplied.map((s): SuppliedAlone => {
        const { field, inside, question } = s;
        if (question?.why !== "other_name") return s;
        const at = { field, ...(inside && { inside }) };
        if (taken.some((f) => refersToSame(f, field))) return { ...at, origin: "entered", isSettled: true };
        // The Room's Models have to agree first, because then that one may come from the Actor.
        const isWaiting = supplied.some((other) => other.disputed && refersToSame(other.field, field));
        return isWaiting ? { ...at, origin: "unknown" } : s;
    });
}

/** How a dictated origin names the last field of the way. */
const placeAt = (way: Field[]): Pick<DictatedActorOrigin, "field" | "inside"> => {
    const inside = way.slice(0, -1).map((f) => f.id);
    return { field: way.at(-1)!.id, ...(inside.length > 0 && { inside }) };
};

/** Whether both are IDs, but of different things. A list of IDs never is that of the Actor. */
const areOtherIds = (a: Field, b: Field): boolean =>
    [a, b].every((f) => f.type === "id" && !f.list) && !refersToSame(a, b);

const comingFrom = (
    from: Pick<KnownField, "field" | "disputed"> | undefined,
    origin: ActorOrigin,
): Omit<SuppliedField, "field"> =>
    from?.disputed ? { origin: "unknown", disputed: true } : { origin, ...(from && { fromField: from.field }) };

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

/** One field that an Actor supplies for one Command or Read Model. */
export interface Supply {
    /** By this, a Gap names the Actor, the Command or Read Model, and the fields around the one it is about. */
    id: string;
    actor: Element;
    /** The Command or Read Model. */
    of: Element;
    supplied: SuppliedField;
}

/** One that Dictastorm asks about. */
export interface AskedSupply extends Supply {
    supplied: SuppliedField & { question: NonNullable<SuppliedField["question"]> };
}

/** Everything that the Actors of this Command or Read Model supply; none for any other Element. */
export const suppliesOf = (model: Model, of: Element): Supply[] =>
    isNeeding(of)
        ? suppliedByActors(model, of).flatMap(({ actor, fields }) =>
              fields.map((supplied) => {
                  const inside = (supplied.inside ?? []).map((f) => `/in/${f.id}`).join("");
                  return { id: `${of.id}/supplied-by/${actor.id}${inside}`, actor, of, supplied };
              }),
          )
        : [];

const isAsked = (supply: Supply): supply is AskedSupply => supply.supplied.question !== undefined;

/** Everything that Dictastorm asks about what the Actors of this Command or Read Model supply. */
export const askedSupplies = (model: Model, of: Element): AskedSupply[] => suppliesOf(model, of).filter(isAsked);

/** The one that a Gap names by this ID and this field. */
export const supplyWith = (model: Model, id: string, field: string | undefined): Supply | undefined =>
    model.elements
        .flatMap((e) => suppliesOf(model, e))
        .find((supply) => supply.id === id && supply.supplied.field.id === field);

/** The same if Dictastorm asks about it. */
export function askedSupplyWith(model: Model, id: string, field: string | undefined): AskedSupply | undefined {
    const supply = supplyWith(model, id, field);
    return supply && isAsked(supply) ? supply : undefined;
}

/** What an Actor supplies for a Command or Read Model in one Model of an export. `actor` is their ID in the Blueprint. */
export interface SuppliedInModel {
    actor: string;
    fields: SuppliedField[];
}

/** Whether both are the same field in two Models: the names count, also those of the fields around it. */
const isSameField = (a: SuppliedField, b: SuppliedField): boolean => {
    const [ways, others] = [wayOf(a), wayOf(b)];
    return ways.length === others.length && ways.every((f, i) => sameWord(f.name, others[i]!.name));
};

/** What the answer for a field means for one directly inside it. */
function answerInside({ field: around, inside = [], origin, dictated, fromField }: SuppliedField, field: Field) {
    const its = fromField?.fields && matching(field, fromField.fields);
    return {
        field,
        inside: [...inside, around],
        origin,
        ...(its && { fromField: its }),
        ...(dictated && { dictated }),
    };
}

/** What one Model says about this field, and where: about the field itself, or else about the innermost one around it that is listed. */
function answerFor(
    fields: SuppliedField[],
    wanted: SuppliedField,
): { said: SuppliedField; answer: SuppliedField } | undefined {
    const way = wayOf(wanted);
    for (let depth = way.length; depth > 0; depth--) {
        const around = { field: way[depth - 1]!, inside: way.slice(0, depth - 1) };
        const said = fields.find((f) => isSameField(f, { ...around, origin: "entered" }));
        if (said) return { said, answer: way.slice(depth).reduce<SuppliedField>(answerInside, said) };
    }
    return undefined;
}

/**
 * What an Actor supplies for one Command or Read Model that they use in several Models of an export: one adapter does it
 * for all of them (ADR 0028). For each field, the first of these rules decides, in whatever order the Models are:
 * 1. It is unknown if one of the Models says so, or if two of them contradict each other.
 * 2. What is dictated wins over what is computed.
 * 3. It comes from the Actor if one of them says so, because that mistake is visible.
 * That an Actor leaves out a required field stays a question whatever the others say. What a Model says about a field
 * counts for each one inside it that another Model lists.
 */
export function suppliedInExport(models: SuppliedInModel[]): (SuppliedField & { actor: string })[] {
    const all = models.flatMap(({ actor, fields }) => fields.map((f) => ({ ...f, actor })));
    const firstOfEach = all.filter((f, i) => all.findIndex((other) => isSameField(other, f)) === i);
    return firstOfEach.map((first) => {
        const said = models.flatMap(({ actor, fields }) => {
            const found = answerFor(fields, first);
            return found ? [{ ...found.answer, actor }] : [];
        });
        const { actor, field, inside } = first;
        const isUnknown = said.some((f) => f.origin === "unknown") || contradict(said);
        const decided = said.find((f) => f.dictated) ?? said.find((f) => f.origin === "from_actor") ?? first;
        const question = said.find((f) => f.question?.why === "required")?.question;
        return {
            ...(isUnknown ? { actor, field, ...(inside && { inside }), origin: "unknown" } : decided),
            ...(question && { question }),
        };
    });
}

/**
 * An answer, one of `all`, as a reader needs it for whom every field that isn't listed is entered. It stands for everything
 * inside the field unless something else holds for a single field there. Then the others are listed in its place. One that
 * the field of the Actor doesn't have still comes from that field.
 */
export function spelledOut(answer: SuppliedField, all: SuppliedField[]): SuppliedField[] {
    const isLeftOutToo = (f: SuppliedField) => answer.origin === "left_out" && f.origin === "left_out";
    const way = wayOf(answer);
    const isInside = ({ inside = [] }: SuppliedField) =>
        inside.length >= way.length && way.every((f, i) => sameWord(f.name, inside[i]!.name));
    const others = all.filter((f) => isInside(f) && !isLeftOutToo(f));
    if (others.length === 0) return [answer];
    return (answer.field.fields ?? []).flatMap((field) => {
        const its = { fromField: answer.fromField, ...answerInside(answer, field) };
        return all.some((f) => isSameField(f, its)) ? [] : spelledOut(its, all);
    });
}

/** For each of these Models, what it says about fields for which another one says something else. Both are dictated. */
export const contradictingIn = (models: SuppliedField[][]): SuppliedField[][] => {
    const found = models.flat().flatMap((wanted) => {
        const answers = models.map((fields) => answerFor(fields, wanted)).filter((a) => a?.answer.dictated);
        return contradict(answers.map((a) => a!.answer)) ? answers.map((a) => a!.said) : [];
    });
    return models.map((fields) => fields.filter((f) => found.includes(f)));
};

/** Whether Modelers dictated different origins for one field, each in another Model. */
function contradict(said: SuppliedField[]): boolean {
    const [first, ...others] = said.filter((f) => f.dictated);
    return others.some(({ origin, fromField }) => {
        if (origin !== first!.origin) return true;
        return !!fromField && !!first!.fromField && !isSameKnown(fromField, first!.fromField);
    });
}

/** Whether both are the same field of an Actor, as two Models show it. */
const isSameKnown = (a: Field, b: Field): boolean => sameWord(a.name, b.name) && haveSameType(a, b);

const isSame = (a: Pick<DictatedActorOrigin, "actor" | "of" | "field" | "inside">, b: typeof a) =>
    a.actor === b.actor && a.of === b.of && isSamePath(stepsTo(a), stepsTo(b));

/** The IDs of the fields that lead to the one that the origin is about, itself included. */
const stepsTo = ({ field, inside = [] }: Pick<DictatedActorOrigin, "field" | "inside">): string[] => [...inside, field];

// ---------- Changing ----------

/** Whether an Actor may have to give something for it. */
const isNeeding = ({ kind }: Element): boolean => kind === "command" || kind === "read_model";

/** That the Command has no such field, or the Lookup no such input. */
const lacks = ({ id, kind }: Element, field: string): string =>
    kind === "read_model"
        ? `the Lookup of the Read Model "${id}" has no input "${field}"`
        : `the Command "${id}" has no field "${field}"`;

/** Stands between the steps when a change names a field by the fields it is in: "recipient > customer ID". */
const STEP = " > ";

/**
 * The ways that `named` may mean: an ID at any depth, or IDs and names with `STEP` between them, from the outermost field
 * on. With `byName`, a name alone is enough; an outermost field of that name comes first.
 */
function waysNamed(fields: Field[], named: string, byName: boolean): Field[][] {
    const along = (among: Field[], rest: string): Field[][] =>
        among.flatMap((f) =>
            [f.id, f.name].flatMap((step): Field[][] => {
                if (sameWord(rest, step)) return [[f]];
                if (!sameWord(rest.slice(0, step.length + STEP.length), step + STEP)) return [];
                return along(f.fields ?? [], rest.slice(step.length + STEP.length)).map((way) => [f, ...way]);
            }),
        );
    const ways = allWays(fields);
    const outermost = fields.find((f) => f.id === named);
    const found = [
        outermost ? [[outermost]] : ways.filter((way) => way.at(-1)!.id === named),
        named.includes(STEP) ? along(fields, named) : [],
        byName ? fields.filter((f) => sameWord(f.name, named)).map((f) => [f]) : [],
        byName ? ways.filter((way) => sameWord(way.at(-1)!.name, named)) : [],
    ].find((some) => some.length > 0);
    // An ID may be the name too.
    return (found ?? []).filter((way, i, all) => all.findIndex((other) => isSameWay(other, way)) === i);
}

const isSameWay = (a: Field[], b: Field[]): boolean =>
    isSamePath(
        a.map((f) => f.id),
        b.map((f) => f.id),
    );

/**
 * An origin as a change describes it. `field` is the ID of the field, or the way to it in IDs or names
 * ("recipient > customer ID"). `fromField` may be the ID or the name of the field of the Actor.
 */
export interface ActorOriginDescription extends Omit<DictatedActorOrigin, "origin" | "inside" | "fromField"> {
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
    // The field may be that of an original in another Model, which has no ID here, so Claude names it.
    const [way, ...otherWays] = waysNamed(fieldsOf(element) ?? [], named, !!element.reference);
    if (!way) return invalid(`${lacks(element, named)}; add it before set_actor_origin, if the Statement says so`);
    if (otherWays.length > 0) {
        const ways = [way, ...otherWays].map((w) => `"${w.map((f) => f.name).join(STEP)}"`).join(" or ");
        return invalid(
            `"${named}" is in several fields of "${of}"; write ${ways} in field. If the Statement doesn't say which one it ` +
                "means, leave set_actor_origin out and say so in the summary",
        );
    }
    const field = way.at(-1)!;
    const place = { actor, of, ...placeAt(way) };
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
    const field = wayAlong(fieldsOf(element) ?? [], stepsTo(said), (f, id) => f.id === id)?.at(-1);
    // The fields of an original are those of another Model, where an Undo may bring one back.
    if (!field && !(isOld && element.reference)) {
        return invalid(`${lacks(element, stepsTo(said).join(STEP))}; leave set_actor_origin out`);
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
 * The layer in which what is dictated about the fields of this Command, or the inputs of this Read Model, follows them by
 * name from those it had `before` to those that are `there` now, because it was given a reference or lost it. What is
 * dictated about a field that isn't there goes.
 */
export const withActorOriginsMoved = (layer: DddLayer, of: string, before: Field[], there: Field[]): DddLayer => ({
    ...layer,
    actorOrigins: layer.actorOrigins?.flatMap((o): DictatedActorOrigin[] => {
        if (o.of !== of) return [o];
        const names = wayAlong(before, stepsTo(o), (f, id) => f.id === id)?.map((f) => f.name);
        const way = names && wayAlong(there, names, (f, name) => sameWord(f.name, name));
        const { inside: _, ...others } = o;
        return way ? [{ ...others, ...placeAt(way) }] : [];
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
