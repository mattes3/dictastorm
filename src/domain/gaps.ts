// The Gaps of a Model: where its structure is still undecided. Everything that shows or marks a Gap
// takes it from here, so that all places agree. Gaps are computed, never stored (ADR 0012).

import { allFields, isEmptyGroup, isUndecided } from "./fields";
import { carriesData, type Element, type Model } from "./model";

/** Why a place is a Gap. The Blueprint's schema lists and explains the same reasons. */
export type GapReason = "not assigned to a Component" | "no fields described" | "type undecided";

export interface Gap {
    /** The ID of the Element where the structure is undecided. */
    element: string;
    /** The ID of the field, when only this field of the Element is undecided; it may be inside a group. */
    field?: string;
    reason: GapReason;
}

/** Every Gap of the Model, in the order of its Elements; those of its fields follow the Element's own. */
export function gapsOf(model: Model): Gap[] {
    const systemUnderDesign = model.elements.find((e) => e.systemUnderDesign);
    return model.elements.filter((e) => carriesData(e.kind)).flatMap((e) => gapsOfElement(e, systemUnderDesign));
}

function gapsOfElement(e: Element, systemUnderDesign: Element | undefined): Gap[] {
    const element = e.id;
    const gaps: Gap[] = [];
    if (e.kind === "command" && systemUnderDesign && e.handledBy === systemUnderDesign.id) {
        gaps.push({ element, reason: "not assigned to a Component" });
    }
    if (!e.fields) gaps.push({ element, reason: "no fields described" });
    for (const field of allFields(e.fields ?? []).filter(isUndecided)) {
        gaps.push({ element, field: field.id, reason: isEmptyGroup(field) ? "no fields described" : "type undecided" });
    }
    return gaps;
}
