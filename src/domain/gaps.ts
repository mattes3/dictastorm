// The Gaps of a Model: where its structure is still undecided. Everything that shows or marks a Gap
// takes it from here, so that all places agree. Gaps are computed, never stored (ADR 0012).

import type { Model } from "./model";

/** Why a place is a Gap. The Blueprint's schema lists and explains the same reasons. */
export type GapReason = "not assigned to a Component";

export interface Gap {
    /** The ID of the Element where the structure is undecided. */
    element: string;
    reason: GapReason;
}

/** Every Gap of the Model, in the order of its Elements. */
export function gapsOf(model: Model): Gap[] {
    const systemUnderDesign = model.elements.find((e) => e.systemUnderDesign);
    if (!systemUnderDesign) return [];
    return model.elements
        .filter((e) => e.kind === "command" && e.handledBy === systemUnderDesign.id)
        .map((e) => ({ element: e.id, reason: "not assigned to a Component" }));
}
