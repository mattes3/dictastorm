// The Bounded Contexts of a Room (ADR 0027): their names, when one can be removed, and which one a new
// Model belongs to. The Room keeps the list, and each Model belongs to exactly one of them. Modelers
// choose it on the page; it is never dictated, and it isn't part of the stored Model.

import { Err, Ok, type Result } from "ts-results-es";
import type { Element, ElementKind } from "./model";
import type { Module } from "./modules";
import { type RoomModel, withModulesOf } from "./references";
import { renaming, sameWord } from "./words";

export interface BoundedContext {
    /** Its number in the Room, which is never used again after it is removed. */
    number: number;
    name: string;
    /** Its Modules, ordered by number; left out if there are none. */
    modules?: Module[];
}

/** A Bounded Context as its Room lists it: with how many Models belong to it, those taken off included. */
export interface BoundedContextInRoom extends BoundedContext {
    modelCount: number;
}

/** A Model as its Bounded Context lists it. */
export interface ModelInContext {
    number: number;
    title: string | null;
    takenOff: boolean;
}

/** A Component or a Policy as its Bounded Context lists it: where it is, by number of the Model and ID, and its name. */
export interface ElementInContext {
    model: number;
    id: string;
    kind: Extract<ElementKind, "component" | "policy">;
    name: string;
}

/** A Module with the Components and Policies that belong to it. */
export interface ModuleWithElements extends Module {
    elements: ElementInContext[];
}

/** A Bounded Context with its Models, those taken off included, in the order of their numbers, and what is in them. */
export interface BoundedContextWithModels extends BoundedContextInRoom {
    models: ModelInContext[];
    modules: ModuleWithElements[];
    /** The Components and Policies that belong to none of the Modules; empty while there is no Module. */
    inNoModule: ElementInContext[];
}

/** What every Room starts with. Modelers can rename it, and remove it once there is another one. */
export const DEFAULT_CONTEXT: BoundedContext = { number: 1, name: "Default context" };

export const BOUNDED_CONTEXT_NAME_MAX = 80;

/** Why a name is refused, of a Bounded Context or of a Module. */
export type NameProblem = "empty" | "tooLong" | "taken";

export type BoundedContextNameError = { kind: "invalidBoundedContextName"; reason: NameProblem };

/** The Room has no Bounded Context of that number, e.g. because another Modeler has just removed it. */
export type NoBoundedContext = { kind: "noBoundedContext" };

export const NO_BOUNDED_CONTEXT: NoBoundedContext = { kind: "noBoundedContext" };

/** The Bounded Context has Models, or it is the last one of its Room. */
export type NotRemovable = { kind: "notRemovable"; reason: "hasModels" | "last" };

/** The name as kept: trimmed, 1 to 80 characters, and none of the others', ignoring case. */
export function checkedName(raw: string, others: readonly { name: string }[]): Result<string, NameProblem> {
    const name = raw.trim();
    if (!name) return Err("empty");
    if (name.length > BOUNDED_CONTEXT_NAME_MAX) return Err("tooLong");
    if (others.some((o) => sameWord(o.name, name))) return Err("taken");
    return Ok(name);
}

/** The name as kept, unique in the Room. */
export const boundedContextName = (
    raw: string,
    inRoom: readonly BoundedContext[],
): Result<string, BoundedContextNameError> =>
    checkedName(raw, inRoom).mapErr((reason) => ({ kind: "invalidBoundedContextName", reason }));

/** The new name of a Bounded Context, under the same rules. */
export const boundedContextRename = renaming(boundedContextName);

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

/** A Component is listed from the Model with its original, so one that refers to another isn't. */
const isListed = (e: Element): e is Element & { kind: ElementInContext["kind"] } =>
    e.kind === "policy" || (e.kind === "component" && !e.reference);

/**
 * The Bounded Contexts with their Models, and with the Components and Policies of each Module and of none, given all
 * Models of the Room. Those of a Model that is taken off are left out. How many Models belong to each is counted here
 * again, so that the number fits the list.
 */
export const withTheirModels = (
    inRoom: readonly BoundedContextInRoom[],
    models: readonly (RoomModel & { takenOff: boolean })[],
): BoundedContextWithModels[] =>
    inRoom.map((b) => {
        const { modules = [] } = b;
        const its = models.filter((m) => m.boundedContext.number === b.number);
        const elements = its
            .filter((m) => !m.takenOff)
            .flatMap(({ number, model }) =>
                withModulesOf(b, model)
                    .elements.filter(isListed)
                    .map(({ id, kind, label, module }) => ({
                        module,
                        listed: { model: number, id, kind, name: label },
                    })),
            );
        const belongingTo = (module: number | undefined) =>
            elements.filter((e) => e.module === module).map((e) => e.listed);
        return {
            ...b,
            modelCount: its.length,
            models: its.map(({ number, model: { title }, takenOff }) => ({ number, title, takenOff })),
            modules: modules.map((m) => ({ ...m, elements: belongingTo(m.number) })),
            inNoModule: modules.length > 0 ? belongingTo(undefined) : [],
        };
    });
