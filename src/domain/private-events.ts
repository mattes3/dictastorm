// Private Domain Events (ADR 0025): one that never leaves the module that produces it. Modelers dictate the mark. What a
// private Domain Event may do is checked on the whole Model after every Statement, so the order in which things were
// dictated doesn't matter. `applyChanges` in `model.ts` calls this module and stays the only way in.

import { componentShowing, isLinked } from "./ddd";
import type { Element, Model } from "./model";

const TAKE_BACK = "make it no longer private (set_private with private: false)";
/** What Claude does when the Statement doesn't say which of two things is right. */
const OTHERWISE_ASK =
    "Do that only if the Statement decides it. Otherwise leave out what this Statement said, and add a Hot Spot, " +
    "attached to the Domain Event, that asks which is right";

/** What contradicts the private Domain Events of the Model, in words that say how to correct it. */
export const privateProblems = (model: Model): string[] =>
    model.elements.filter((e) => e.private).flatMap((e) => problemsOf(model, e));

function problemsOf(model: Model, event: Element): string[] {
    const its = `the private Domain Event "${event.id}"`;
    const notOurs = whyNotOurs(model, event);
    if (notOurs) {
        return [
            `${its} ${notOurs}, and only one that a Component or the System under Design produces can be private: ` +
                `${TAKE_BACK}. ${OTHERWISE_ASK}`,
        ];
    }
    const linked = (kind: Element["kind"]) =>
        model.elements.filter((e) => e.kind === kind && isLinked(model, event.id, e.id));
    // While no Component handles the Command, nobody knows the module.
    const component = handlerOf(model, event);
    const outside = component?.kind === "component" ? linked("read_model") : [];
    return [
        ...(event.role === "outcome"
            ? [`${its} can't be an Outcome, because it never leaves its module: set its role to null, or ${TAKE_BACK}`]
            : []),
        ...linked("policy").map(
            (policy) =>
                `${its} can't trigger the Policy "${policy.id}", because it never leaves its module: remove the Link ` +
                `between them, or ${TAKE_BACK}. ${OTHERWISE_ASK}`,
        ),
        ...outside.flatMap((readModel) => {
            const owner = componentShowing(model, readModel);
            if (!owner || owner.id === component!.id) return [];
            return [
                `${its} can't update the Read Model "${readModel.id}", because that is in the module of the Component ` +
                    `"${owner.id}", whose Domain Event was linked to it first, and "${component!.id}" produces this one: ` +
                    `remove the Link between them, or ${TAKE_BACK}. ${OTHERWISE_ASK}`,
            ];
        }),
    ];
}

const handlerOf = (model: Model, { resultsFrom }: Element): Element | undefined => {
    const command = model.elements.find((e) => e.id === resultsFrom);
    return model.elements.find((e) => e.id === command?.handledBy);
};

/** Why no module of the application produces the Domain Event, or will do so. */
function whyNotOurs(model: Model, event: Element): string | undefined {
    if (event.reference) return `has its original in Model ${event.reference.model}`;
    if (!event.resultsFrom) return "results from no Command of this Model";
    const handler = handlerOf(model, event);
    if (handler?.kind === "system" && !handler.systemUnderDesign) return `is produced by the System "${handler.id}"`;
    return undefined;
}

/** The Domain Events that are private in `after` and were not before. */
export const newlyPrivate = (before: Model, after: Model): Element[] =>
    after.elements.filter((e) => e.private && !before.elements.some((b) => b.id === e.id && b.private));
