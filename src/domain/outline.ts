// What the last processed Statement changed, as each diagram outlines it: the nearest visible thing
// (#74). Inside an Element that is the changed box, and in a View the Element whose inside changed.

import { insideBoxes, insideElements, insidePumlAliases } from "./inside";
import { type Element, emptyModel, type Model } from "./model";
import { changedElements, lastProcessed, type State } from "./state";
import { type Diagram, diagramAliases, elementsWithInside, insideDiagram, VIEWS } from "./views";

export interface Outline {
    /** The aliases to outline in the diagram, every copy included. */
    aliases: string[];
    /** The IDs of the other Components, Policies and Systems that changed, to mark in the bar. */
    insides: string[];
}

/** What to outline in the diagram after the last processed Statement. */
export function outlineOf(state: State, diagram: Diagram): Outline {
    const last = lastProcessed(state);
    if (!last) return { aliases: [], insides: [] };
    const { model } = state;
    const changed = new Set(changedElements(state));
    const before = namedAsNow(last.modelBefore ?? emptyModel(), state.model);
    const insides = elementsWithInside(model).map((e) => ({ of: e, boxes: changedBoxes(before, model, e, changed) }));
    const isView = VIEWS.some((view) => view === diagram);

    if (!isView) {
        const isOpen = (e: Element) => insideDiagram(e.id) === diagram;
        return {
            aliases: insides.filter(({ of }) => isOpen(of)).flatMap(({ boxes }) => boxes.map((box) => box.alias)),
            insides: insides
                .filter(({ of, boxes }) => !isOpen(of) && (changed.has(of.id) || boxes.length > 0))
                .map(({ of }) => of.id),
        };
    }
    const aliases = diagramAliases(model, diagram);
    // The View outlines a changed Element itself, so the box it changed inside a Component needs no outline too.
    const isOutlined = (id: string) => changed.has(id) && aliases[id] !== undefined;
    const onlyInside = insides
        .filter(({ boxes }) => boxes.some((box) => !box.because.every(isOutlined)))
        .map(({ of }) => of.id);
    return {
        aliases: [...new Set([...changed, ...onlyInside])].flatMap((id) => aliases[id] ?? []),
        insides: [],
    };
}

/** A box that changed inside an Element. */
interface ChangedBox {
    alias: string;
    /** The IDs of the Elements whose change it shows, also of those that were removed. */
    because: string[];
}

/**
 * The boxes inside the Element that changed: the Commands, Domain Events and Read Models around its
 * package, and each box in it, or the package itself, that now says something else.
 */
function changedBoxes(before: Model, now: Model, element: Element, changed: Set<string>): ChangedBox[] {
    const aliases = insidePumlAliases(now, element);
    const around = insideElements(now, element)
        .filter((e) => changed.has(e.id))
        .map((e) => ({ alias: aliases[e.id]![0]!, because: [e.id] }));
    const old = before.elements.find((e) => e.id === element.id);
    const oldBoxes = old ? insideBoxes(before, old) : [];
    const boxes = insideBoxes(now, element);
    const gone = oldBoxes.filter((old) => !boxes.some((box) => box.id === old.id));
    const ofInside = boxes.map(({ id, alias, says }, i) => ({
        alias,
        because: [
            ...differences(oldBoxes.find((box) => box.id === id)?.says ?? {}, says),
            // The package itself, the first box, shows that one inside it is gone.
            ...(i === 0 ? gone.flatMap((box) => Object.keys(box.says)) : []),
        ],
    }));
    return [...around, ...ofInside.filter((box) => box.because.length > 0)];
}

/** The keys whose text was added, removed or changed. */
const differences = (before: Record<string, string>, now: Record<string, string>): string[] =>
    [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((key) => before[key] !== now[key]);

/**
 * The Model from before the last processed Statement. An Element that already referred to the same original
 * has the original's name of now, and a Component its state of now, because no Statement in this Model changes them.
 */
function namedAsNow(before: Model, model: Model): Model {
    return {
        ...before,
        elements: before.elements.map((old) => {
            const now = model.elements.find((e) => e.id === old.id);
            const sameOriginal =
                old.reference &&
                old.reference.model === now?.reference?.model &&
                old.reference.element === now.reference.element;
            if (!sameOriginal) return old;
            const { label, original } = now;
            return { ...old, label, ...(old.kind === "component" && original && { original }) };
        }),
    };
}
