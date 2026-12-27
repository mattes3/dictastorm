// The Gaps of a Model: where its structure is still undecided. Everything that shows or marks a Gap
// takes it from here, so that all places agree. Gaps are computed, never stored (ADR 0012).

import { allFields, isEmptyGroup, isUndecided } from "./fields";
import { carriesData, type Element, type Model } from "./model";

/** Why a place is a Gap. The Blueprint's schema lists and explains the same reasons. */
export type GapReason = "not assigned to a Component" | "no fields described" | "type undecided" | "original removed";

export interface Gap {
    /** The ID of the Element where the structure is undecided. */
    element: string;
    /** The ID of the field, when only this field of the Element is undecided; it may be inside a group. */
    field?: string;
    reason: GapReason;
}

/**
 * Every Gap of the Model, in the order of its Elements; those of its fields follow the Element's own. The
 * Model's references are resolved, or an original that was removed isn't found.
 */
export function gapsOf(model: Model): Gap[] {
    const systemUnderDesign = model.elements.find((e) => e.systemUnderDesign);
    return model.elements.filter((e) => carriesData(e.kind)).flatMap((e) => gapsOfElement(e, systemUnderDesign));
}

function gapsOfElement(e: Element, systemUnderDesign: Element | undefined): Gap[] {
    const element = e.id;
    // The original describes everything else, so what is undecided there is a Gap of its own Model.
    if (e.reference) return e.original?.removed ? [{ element, reason: "original removed" }] : [];
    const gaps: Gap[] = [];
    if (e.kind === "command" && systemUnderDesign && e.handledBy === systemUnderDesign.id) {
        gaps.push({ element, reason: "not assigned to a Component" });
    }
    return [...gaps, ...gapsInFields(e)];
}

/**
 * What is undecided about the data that an Element shows. For an Element with an original in another Model these
 * are Gaps of that Model, but whoever shows the original's fields here has to mark them.
 */
export function gapsInFields(e: Element): Gap[] {
    const element = e.id;
    const gaps: Gap[] = [];
    if (!e.fields) gaps.push({ element, reason: "no fields described" });
    for (const field of allFields(e.fields ?? []).filter(isUndecided)) {
        gaps.push({ element, field: field.id, reason: isEmptyGroup(field) ? "no fields described" : "type undecided" });
    }
    return gaps;
}

/**
 * The Gaps to mark where an Element is shown with its fields: its own, or those of its original in another Model.
 * That the original was removed is not among them, because whoever shows the Element says so together with where
 * the original was.
 */
export function gapsShown(model: Model, e: Element): Gap[] {
    if (!e.original) return gapsOf(model).filter((gap) => gap.element === e.id);
    return e.original.removed ? [] : gapsInFields(e);
}
