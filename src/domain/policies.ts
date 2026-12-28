// What a Policy does when a Domain Event happens: it issues its Commands, and their fields come from the Domain Event or
// from the Read Models it uses, by name and type. Its steps are in `business-rules.ts`, and what Modelers dictated about
// its reads and origins in `origins.ts`. Here they come together, as in `read-models.ts` for a Projection.

import { eventsAt } from "./business-rules";
import { shownFields } from "./ddd";
import { allFields, type Field } from "./fields";
import type { Element, Model } from "./model";
import { dictatedOrigin, isCarried, issuedBy, isUndescribed, type KnownOrigin, readsAt } from "./origins";

/** A field of a Command that comes from nowhere. */
export interface UnknownInCommand {
    command: Element;
    field: Field;
}

export interface Reaction {
    /** Made from the IDs of the Policy and the Domain Event, so it stays when they are renamed. */
    id: string;
    event: Element;
    /** The Read Models it uses, in the order of the Model. */
    reads: Element[];
    /** Where Modelers said that it takes fields of its Commands from. */
    origins: KnownOrigin[];
    /**
     * The fields of its Commands that come from nowhere. Which Command follows which Domain Event isn't modeled, so one
     * source is enough, and what has none is unknown at the first Domain Event only.
     */
    unknown: UnknownInCommand[];
}

/** One for each Domain Event that triggers the Policy, in the order of the Model. */
export function reactionsOf(model: Model, policy: Element): Reaction[] {
    const triggers = policy.kind === "policy" ? eventsAt(model, policy.id) : [];
    const events = model.elements.filter((e) => e.kind === "domain_event" && triggers.includes(e.id));
    const inCommands = issuedBy(model, policy)
        .filter((c) => !c.original?.removed)
        .flatMap((command) => (shownFields(model, command) ?? []).map((field) => ({ command, field })));
    const reactions = events.map((event) => {
        const place = { of: policy.id, on: event.id };
        const origins = inCommands.flatMap(({ command, field }) => {
            const origin = dictatedOrigin(model, place, field);
            return origin ? [{ ...origin, command }] : [];
        });
        return { id: `${policy.id}/on-${event.id}`, event, reads: readsAt(model, place, origins), origins };
    });

    const ofEvents = events.map((e) => shownFields(model, e));
    // While nobody has described the fields of a Domain Event, that is the Gap, and nothing can be compared with them.
    const isComparable = ofEvents.every((fields) => fields !== undefined);
    const read = reactions.flatMap((r) => r.reads.flatMap((e) => shownFields(model, e) ?? []));
    const given = allFields([...ofEvents.flatMap((fields) => fields ?? []), ...read]);
    const isDictated = (field: Field) => reactions.some((r) => r.origins.some((o) => o.field.id === field.id));
    const unknown = inCommands.filter(
        ({ field }) =>
            !field.optional && !isUndescribed(field) && !isDictated(field) && !isCarried(model, field, given),
    );
    return reactions.map((r, i) => ({ ...r, unknown: isComparable && i === 0 ? unknown : [] }));
}

/** The Policy and what it does at the operation with this ID. */
export function reactionWith(model: Model, id: string): { policy: Element; reaction: Reaction } | undefined {
    for (const policy of model.elements) {
        const reaction = reactionsOf(model, policy).find((r) => r.id === id);
        if (reaction) return { policy, reaction };
    }
    return undefined;
}
