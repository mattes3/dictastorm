// What the application knows about whoever uses it as an Actor: the fields of the Actor (ADR 0028). They are described
// like those of any Element, and `fields.ts` and `ddd.ts` own the rules for that. What differs for an Actor is here, and
// so is which fields of a Command take their value from the Actor who issues it. That is computed by name and type, as in
// `origins.ts`, and Modelers dictate only the exceptions. `applyChanges` in `model.ts` calls this module.

import { Err, Ok, type Result } from "ts-results-es";
import { type DddLayer, isLinked, shownFields } from "./ddd";
import { allFields, type Field } from "./fields";
import type { Element, Model } from "./model";
import { matching } from "./origins";
import { sameWord } from "./words";

/** Where the value of a field comes from when an Actor issues the Command: they enter it, the application knows it, or nobody gives it. */
export const ACTOR_ORIGINS = ["entered", "from_actor", "left_out"] as const;
export type ActorOrigin = (typeof ACTOR_ORIGINS)[number];

/** What Modelers said about one field of a Command when this Actor issues it, in place of what is computed. */
export interface DictatedActorOrigin {
    actor: string;
    /** The ID of the Command. */
    of: string;
    /** The ID of an outermost field of the Command. */
    field: string;
    origin: ActorOrigin;
    /** From the Actor only: the ID of the field there, at any depth. */
    fromField?: string;
}

/** What the `DddLayer` stores of them: at most one per Actor, Command and field. */
export interface ActorOriginList {
    actorOrigins?: DictatedActorOrigin[];
}

export type InvalidActorOrigin = { kind: "invalidActorOrigin"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidActorOrigin" as const, reason });

// ---------- Reading ----------

/** An outermost field of a Command, and where its value comes from when a certain Actor issues it. */
export interface SuppliedField {
    field: Field;
    origin: ActorOrigin;
    /** From the Actor only: their field. */
    fromField?: Field;
    /** A Modeler said it. */
    dictated?: true;
}

/** Where each field of the Command comes from when this Actor issues it; none while the Command shows no fields. */
export function suppliedBy(model: Model, actor: Element, command: Element): SuppliedField[] {
    const known = shownFields(model, actor) ?? [];
    return (shownFields(model, command) ?? []).map((field): SuppliedField => {
        const said = model.ddd?.actorOrigins?.find((o) =>
            isSame(o, { actor: actor.id, of: command.id, field: field.id }),
        );
        const fromField = said ? allFields(known).find((f) => f.id === said.fromField) : matching(field, known);
        return {
            field,
            origin: said?.origin ?? (fromField ? "from_actor" : "entered"),
            ...(fromField && { fromField }),
            ...(said && { dictated: true as const }),
        };
    });
}

/**
 * The same for each Actor who issues the Command. Empty while no such Actor has fields and nothing is dictated, because
 * then there is nothing to say: everything is entered.
 */
export function suppliedByActors(model: Model, command: Element): { actor: Element; fields: SuppliedField[] }[] {
    const actors = model.elements
        .filter((e) => e.kind === "actor" && isLinked(model, e.id, command.id))
        .map((actor) => ({ actor, fields: suppliedBy(model, actor, command) }))
        .filter(({ fields }) => fields.length > 0);
    const isSaid = actors.some(({ actor, fields }) => actor.fields || fields.some((f) => f.dictated));
    return isSaid ? actors : [];
}

/**
 * What an Actor supplies for one Command that they issue in several Models of an export: one adapter does it for all of
 * them. For each field, what is dictated wins over what is computed. If two Models still differ, it comes from the Actor,
 * because that mistake is visible (ADR 0028).
 */
export function combined<A>(places: { actor: A; fields: SuppliedField[] }[]): (SuppliedField & { actor: A })[] {
    const all = places.flatMap(({ actor, fields }) => fields.map((f) => ({ ...f, actor })));
    const weight = (f: SuppliedField) => (f.dictated ? 2 : 0) + (f.origin === "from_actor" ? 1 : 0);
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

/** An origin as a change describes it. `fromField` may be the ID or the name of the field of the Actor. */
export interface ActorOriginDescription extends Omit<DictatedActorOrigin, "origin" | "fromField"> {
    /** null: what is computed counts again. */
    origin: ActorOrigin | null;
    fromField?: string | null;
}

/**
 * Says where a field of the Command comes from when this Actor issues it. Whether they issue it, and have the field, is
 * settled after all changes. `fieldsOf` gives the fields that an Element shows, also those of an original in another Model.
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
    const command = model.elements.find((e) => e.id === of);
    if (command?.kind !== "command") return invalid(`"${of}" is no Command`);
    if (fromField && origin !== "from_actor") {
        return invalid(
            `a field of the Actor is named only with origin "from_actor"; leave fromField empty for "${named}"`,
        );
    }
    const fields = fieldsOf(command) ?? [];
    // The field may be that of an original in another Model, which has no ID here, so Claude names it.
    const field =
        fields.find((f) => f.id === named) ??
        (command.reference ? fields.find((f) => sameWord(f.name, named)) : undefined);
    if (!field) {
        return invalid(
            allFields(fields).some((f) => f.id === named)
                ? `the field "${named}" is inside another field; say it about the outermost one instead`
                : `the Command "${of}" has no field "${named}"; add it to the Command before set_actor_origin, if the Statement says so`,
        );
    }
    const place = { actor, of, field: field.id };
    const others = (model.ddd?.actorOrigins ?? []).filter((o) => !isSame(o, place));
    const said = origin && { ...place, origin, ...(origin === "from_actor" && { fromField: fromField || field.name }) };
    return Ok({ ...model.ddd, actorOrigins: said ? [...others, said] : others });
}

/**
 * The layer after a Statement, and what is wrong with what the Statement itself said. What was dictated before goes
 * without a word when its Actor, its Command, one of the two fields or the Link is gone.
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
        const settled = settledActorOrigin(model, o, fieldsOf, isOld);
        if (settled.isOk()) return [settled.value];
        if (!isOld) problems.push(settled.error.reason);
        return [];
    });
    return { layer: { ...model.ddd, actorOrigins }, problems };
}

/** The origin with the ID of the field it names, or why there can't be such an origin. */
function settledActorOrigin(
    model: Model,
    said: DictatedActorOrigin,
    fieldsOf: (e: Element) => Field[] | undefined,
    isOld: boolean,
): Result<DictatedActorOrigin, InvalidActorOrigin> {
    const { actor: actorId, of, field: fieldId, fromField } = said;
    const [actor, command] = [actorId, of].map((id) => model.elements.find((e) => e.id === id));
    if (!actor || !command) return invalid(`"${actorId}" or "${of}" was removed; leave set_actor_origin out`);
    if (!isLinked(model, actorId, of)) {
        return invalid(
            `the Actor "${actorId}" doesn't issue the Command "${of}"; add the Link first, if the Statement says so, or ` +
                "leave set_actor_origin out",
        );
    }
    const field = fieldsOf(command)?.find((f) => f.id === fieldId);
    // The fields of an original are those of another Model, where an Undo may bring one back.
    if (!field && !(isOld && command.reference)) {
        return invalid(`the Command "${of}" has no outermost field "${fieldId}"; leave set_actor_origin out`);
    }
    if (fromField === undefined) return Ok(said);
    const known = actor.fields ?? [];
    const every = allFields(known);
    // An outermost field first, as when an origin names a field.
    const found =
        every.find((f) => f.id === fromField) ?? [...known, ...every].find((f) => sameWord(f.name, fromField));
    if (found) return Ok({ ...said, fromField: found.id });
    return invalid(
        `the Actor "${actorId}" has no field "${fromField}" for "${field?.name ?? fieldId}" to come from; it has ` +
            `${known.map((f) => `"${f.name}"`).join(", ") || "none"}. Name one of these in fromField. Add the field to the ` +
            "Actor only if the Statement says that the application knows it, and otherwise leave set_actor_origin out",
    );
}

/**
 * The layer in which what is dictated about the fields of this Command follows them: `there(id)` gives the field that the
 * Command shows instead of the one with that ID, because it was given a reference or lost it.
 */
export const withActorOriginsMoved = (
    layer: DddLayer,
    command: string,
    there: (field: string) => string | undefined,
): DddLayer => ({
    ...layer,
    actorOrigins: layer.actorOrigins?.flatMap((o) => {
        const field = o.of === command ? there(o.field) : o.field;
        return field === undefined ? [] : [{ ...o, field }];
    }),
});

/** The layer without what is dictated about this Actor and this Command. */
export const withoutActorOriginsOf = (layer: DddLayer, actor: string, command: string): DddLayer => ({
    ...layer,
    actorOrigins: layer.actorOrigins?.filter((o) => o.actor !== actor || o.of !== command),
});

// ---------- The fields of an Actor ----------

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
