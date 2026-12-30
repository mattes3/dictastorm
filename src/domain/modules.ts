// The Modules of a Bounded Context, the chapters of its story (ADR 0027): their names. The Room keeps them with their
// Bounded Context. Which one a Component or a Policy belongs to is dictated, so the Model stores that: by the number of
// the Module, which `resolveReferences` looks up. A Module has no rules about consistency.

import type { Result } from "ts-results-es";
import { checkedName, type NameProblem } from "./bounded-contexts";

export interface Module {
    /** Its number in the Room, which is never used again after it is removed. */
    number: number;
    name: string;
}

export type ModuleNameError = { kind: "invalidModuleName"; reason: NameProblem };

/** The Bounded Context has no Module of that number, e.g. because another Modeler has just removed it. */
export type NoModule = { kind: "noModule" };

export const NO_MODULE: NoModule = { kind: "noModule" };

/** The name as kept. It follows the rules of a Bounded Context's name, and is unique among the Modules of one. */
export const moduleName = (raw: string, inContext: readonly Module[]): Result<string, ModuleNameError> =>
    checkedName(raw, inContext).mapErr((reason) => ({ kind: "invalidModuleName", reason }));

/** The new name of a Module. Only the names of the others are taken, so it may change only its case. */
export const moduleRename = (
    { number }: Module,
    raw: string,
    inContext: readonly Module[],
): Result<string, ModuleNameError> =>
    moduleName(
        raw,
        inContext.filter((m) => m.number !== number),
    );
