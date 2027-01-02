// The diagrams of a Model: its two Views, and the inside of each Component, Policy and System. What
// each draws, its `.puml`, and when it has nothing to draw. Both the Model page and the drawings
// (ADR 0009) are made from this.

import { createHash } from "node:crypto";
import { fileSlug } from "./file-name";
import {
    generatePuml,
    generateResponsibilityPuml,
    pumlAliases,
    pumlFileName,
    responsibilityPumlAliases,
    timeElements,
} from "./generator";
import { generateInsidePuml, hasInside, insideElements, insidePumlAliases } from "./inside";
import type { Element, Model } from "./model";
import { componentGroups } from "./responsibility";
import { processedStatements, type State } from "./state";

/** The Time-based View (the whole Model along the time line) or the Responsibility-based View (per Component). */
export type View = "time" | "responsibility";

export const VIEW_NAMES: Record<View, string> = {
    time: "Time-based View",
    responsibility: "Responsibility-based View",
};

export const VIEWS: readonly View[] = ["time", "responsibility"];

/**
 * What a drawing is of, as the key it is stored under (ADR 0009): one of the two Views, or the inside
 * of one Element. An Element's ID may be any text, also "time", so it stands behind a prefix.
 */
export type Diagram = View | `${typeof INSIDE}${string}`;

const INSIDE = "inside/";

/** The inside of the Element with this ID, whether the Model has it or not. */
export const insideDiagram = (element: string): Diagram => `${INSIDE}${element}`;

/** The Elements that a Modeler can step inside: the Components, Policies and Systems. */
export const elementsWithInside = (model: Model): Element[] => model.elements.filter((e) => hasInside(e.kind));

/** Every diagram that the Model has now. */
export const diagramsOf = (model: Model): Diagram[] => [
    ...VIEWS,
    ...elementsWithInside(model).map((e) => insideDiagram(e.id)),
];

/**
 * What the generators give for a diagram: its `.puml`, the aliases it draws each Element with,
 * every copy included, the Elements it draws, and its download's file name.
 */
interface Generated {
    puml: (model: Model, statements: string[]) => string;
    /** What the page's drawing is made from, if that is not the same: inside an Element, a red text is a link to its Gap. */
    drawnPuml?: (model: Model) => string;
    aliases: (model: Model) => Record<string, string[]>;
    drawn: (model: Model) => Element[];
    fileName: (title: string | null) => string;
}

const GENERATED_VIEWS: Record<View, Generated> = {
    time: {
        puml: generatePuml,
        aliases: pumlAliases,
        drawn: timeElements,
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

const generatedInside = (element: Element): Generated => ({
    puml: (model, statements) => generateInsidePuml(model, element, statements),
    drawnPuml: (model) => generateInsidePuml(model, element, [], { gapsAsLinks: true }),
    aliases: (model) => insidePumlAliases(model, element),
    drawn: (model) => insideElements(model, element),
    fileName: (title) => pumlFileName(title, fileSlug(element.label)),
});

/** A diagram the Model doesn't have draws nothing and has no `.puml`. */
const NOTHING: Generated = { puml: () => "", aliases: () => ({}), drawn: () => [], fileName: pumlFileName };

function generated(model: Model, diagram: Diagram): Generated {
    if (isView(diagram)) return GENERATED_VIEWS[diagram];
    const element = elementInside(model, diagram);
    return element ? generatedInside(element) : NOTHING;
}

const isView = (diagram: Diagram): diagram is View => !diagram.startsWith(INSIDE);

/** The Element whose inside the diagram is, as long as the Model has it. */
const elementInside = (model: Model, diagram: Diagram): Element | undefined =>
    elementsWithInside(model).find((e) => insideDiagram(e.id) === diagram);

/** Whether the Model has the diagram: always for a View, and for an inside as long as its Element is there. */
export const hasDiagram = (model: Model, diagram: Diagram): boolean =>
    isView(diagram) || elementInside(model, diagram) !== undefined;

/** The `.puml` of the diagram, with the processed Statements as comments: what is downloaded. */
export function diagramPuml(state: Pick<State, "model" | "statements">, diagram: Diagram): string {
    return generated(state.model, diagram).puml(state.model, processedStatements(state));
}

/**
 * What a drawing is made from: the diagram's `.puml` without the Statements, because they change each
 * time and draw nothing, and its hash, by which the drawing is recognised.
 */
export function drawingSource(model: Model, diagram: Diagram): { puml: string; hash: string } {
    const { puml: download, drawnPuml = (m) => download(m, []) } = generated(model, diagram);
    const puml = drawnPuml(model);
    return { puml, hash: createHash("sha256").update(puml).digest("hex") };
}

/** The aliases the diagram draws each Element with, every copy included. */
export const diagramAliases = (model: Model, diagram: Diagram) => generated(model, diagram).aliases(model);

/** The Elements the diagram draws, also the Systems that other Bounded Contexts are. */
export const drawnElements = (model: Model, diagram: Diagram) => generated(model, diagram).drawn(model);

/** The file name the diagram's `.puml` downloads as. */
export const diagramFileName = (model: Model, diagram: Diagram) => generated(model, diagram).fileName(model.title);

/**
 * True when the diagram has nothing to draw: the Model is empty; in the Responsibility-based View, it
 * has no Component yet; inside a System, no Command goes to it. Such a diagram gets no SVG; the
 * pages show a hint instead.
 */
export function drawsNothing(model: Model, diagram: Diagram): boolean {
    if (diagram === "time") return model.elements.length === 0 && !model.title;
    if (diagram === "responsibility") return componentGroups(model).length === 0;
    const element = elementInside(model, diagram);
    return !element || (element.kind === "system" && insideElements(model, element).length === 0);
}
