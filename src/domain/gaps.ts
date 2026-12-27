// The Gaps of a Model: where its structure is still undecided. Everything that shows or marks a Gap
// takes it from here, so that all places agree. Gaps are computed, never stored (ADR 0012).

import { isUndecided } from "./fields";
import type { Element, Model } from "./model";

/** Why a place is a Gap. The Blueprint's schema lists and explains the same reasons. */
export type GapReason = "not assigned to a Component" | "no fields described" | "type undecided";

export interface Gap {
    /** The ID of the Element where the structure is undecided. */
    element: string;
    /** The ID of the field, when only this field of the Element is undecided. */
    field?: string;
    reason: GapReason;
}

/** Every Gap of the Model, in the order of its Elements; those of its fields follow the Element's own. */
export function gapsOf(model: Model): Gap[] {
    const systemUnderDesign = model.elements.find((e) => e.systemUnderDesign);
    return model.elements.filter((e) => e.kind === "command").flatMap((e) => gapsOfCommand(e, systemUnderDesign));
}

function gapsOfCommand(command: Element, systemUnderDesign: Element | undefined): Gap[] {
    const element = command.id;
    const gaps: Gap[] = [];
    if (systemUnderDesign && command.handledBy === systemUnderDesign.id) {
        gaps.push({ element, reason: "not assigned to a Component" });
    }
    if (!command.fields) gaps.push({ element, reason: "no fields described" });
    for (const field of command.fields ?? []) {
        if (isUndecided(field)) gaps.push({ element, field: field.id, reason: "type undecided" });
    }
    return gaps;
}
