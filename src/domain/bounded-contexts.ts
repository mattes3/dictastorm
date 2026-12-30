// The Bounded Contexts of a Room (ADR 0027): their names, when one can be removed, and which one a new
// Model belongs to. The Room keeps the list, and each Model belongs to exactly one of them. Modelers
// choose it on the page; it is never dictated, and it isn't part of the stored Model.

import { Err, Ok, type Result } from "ts-results-es";
import { sameWord } from "./words";

export interface BoundedContext {
    /** Its number in the Room, which is never used again after it is removed. */
    number: number;
    name: string;
}

/** A Bounded Context as its Room lists it: with how many Models belong to it, those taken off included. */
export interface BoundedContextInRoom extends BoundedContext {
    modelCount: number;
}

/** What every Room starts with. Modelers can rename it, and remove it once there is another one. */
export const DEFAULT_CONTEXT: BoundedContext = { number: 1, name: "Default context" };

export const BOUNDED_CONTEXT_NAME_MAX = 80;

export type BoundedContextNameError = {
    kind: "invalidBoundedContextName";
    reason: "empty" | "tooLong" | "taken";
};

/** The Room has no Bounded Context of that number, e.g. because another Modeler has just removed it. */
export type NoBoundedContext = { kind: "noBoundedContext" };

export const NO_BOUNDED_CONTEXT: NoBoundedContext = { kind: "noBoundedContext" };

/** The Bounded Context has Models, or it is the last one of its Room. */
export type NotRemovable = { kind: "notRemovable"; reason: "hasModels" | "last" };

/** The name as kept: trimmed, 1 to 80 characters, and unique in the Room, ignoring case. */
export function boundedContextName(
    raw: string,
    inRoom: readonly BoundedContext[],
): Result<string, BoundedContextNameError> {
    const refused = (reason: BoundedContextNameError["reason"]) =>
        Err({ kind: "invalidBoundedContextName" as const, reason });
    const name = raw.trim();
    if (!name) return refused("empty");
    if (name.length > BOUNDED_CONTEXT_NAME_MAX) return refused("tooLong");
    if (inRoom.some((b) => sameWord(b.name, name))) return refused("taken");
    return Ok(name);
}

/** The new name of a Bounded Context. Only the names of the others are taken, so it may change only its case. */
export function boundedContextRename(
    { number }: BoundedContext,
    raw: string,
    inRoom: readonly BoundedContext[],
): Result<string, BoundedContextNameError> {
    return boundedContextName(
        raw,
        inRoom.filter((b) => b.number !== number),
    );
}

/** Whether the Bounded Context can be removed: no Model belongs to it, and the Room has another one. */
export function mayRemove(
    { modelCount }: BoundedContextInRoom,
    inRoom: readonly BoundedContext[],
): Result<void, NotRemovable> {
    if (inRoom.length < 2) return Err({ kind: "notRemovable", reason: "last" });
    if (modelCount > 0) return Err({ kind: "notRemovable", reason: "hasModels" });
    return Ok.EMPTY;
}

/** The Bounded Context that a new Model belongs to: the one with the lowest number. */
export function forNewModel<B extends BoundedContext>(inRoom: readonly B[]): B {
    const [first, ...others] = inRoom;
    if (!first) throw new Error("a Room always has a Bounded Context");
    return others.reduce((lowest, b) => (b.number < lowest.number ? b : lowest), first);
}
