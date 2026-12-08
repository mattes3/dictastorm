// The two Views of a Model: what each draws, its `.puml`, and when it has nothing to draw. Both the
// Model page and the drawings (ADR 0009) are made from this.

import {
    generatePuml,
    generateResponsibilityPuml,
    pumlAliases,
    pumlFileName,
    responsibilityPumlAliases,
} from "./generator";
import type { Element, Model } from "./model";
import { componentGroups } from "./responsibility";
import { processedStatements, type State } from "./state";

/** The Time-based View (the whole Model along the time line) or the Responsibility-based View (per Component). */
export type View = "time" | "responsibility";

export const VIEWS: readonly View[] = ["time", "responsibility"];

/**
 * What the generator gives for each View: its `.puml`, the aliases it draws each Element with,
 * every copy included, the Elements it draws, and its download's file name.
 */
const GENERATED: Record<
    View,
    {
        puml: (model: Model, statements: string[]) => string;
        aliases: (model: Model) => Record<string, string[]>;
        drawn: (model: Model) => Element[];
        fileName: (title: string | null) => string;
    }
> = {
    time: {
        puml: generatePuml,
        aliases: pumlAliases,
        drawn: (model) => model.elements,
        fileName: (title) => pumlFileName(title),
    },
    responsibility: {
        puml: generateResponsibilityPuml,
        aliases: responsibilityPumlAliases,
        drawn: (model) =>
            componentGroups(model).flatMap((g) => [
                g.component,
                ...g.commands.flatMap((row) => [row.command, ...row.events]),
            ]),
        fileName: (title) => pumlFileName(title, "responsibility"),
    },
};

/** The `.puml` of the View, with the processed Statements as comments: what is drawn and downloaded. */
export function viewPuml(state: State, view: View): string {
    return GENERATED[view].puml(state.model, processedStatements(state));
}

/** The aliases the View draws each Element with, every copy included. */
export const viewAliases = (model: Model, view: View) => GENERATED[view].aliases(model);

/** The Elements the View draws. */
export const drawnElements = (model: Model, view: View) => GENERATED[view].drawn(model);

/** The file name the View's `.puml` downloads as. */
export const viewFileName = (title: string | null, view: View) => GENERATED[view].fileName(title);

/**
 * True when the View has nothing to draw: the Model is empty, or, in the Responsibility-based
 * View, it has no Component yet. Such a View gets no SVG; the pages show a hint instead.
 */
export function drawsNothing(model: Model, view: View): boolean {
    if (view === "responsibility") return componentGroups(model).length === 0;
    return model.elements.length === 0 && !model.title;
}
