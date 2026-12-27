// Where a Domain Event comes from that no Command produces: it is a point in time being reached, or it comes from
// outside (#65). Only Modelers know which, so nothing is computed; without a word, `gaps.ts` makes it a Gap.
// `applyChanges` in `model.ts` calls this module and stays the only way in.

import { Err, Ok, type Result } from "ts-results-es";
import type { DddLayer } from "./ddd";
import type { Element, Model } from "./model";

export const EVENT_ORIGINS = ["point_in_time", "outside"] as const;

export interface EventOrigin {
    domainEvent: string;
    origin: (typeof EVENT_ORIGINS)[number];
    /** Point in time only: the plain sentence that says when. Left out while nobody has said it. */
    when?: string;
}

/** What the `DddLayer` stores of them: at most one per Domain Event. */
export interface EventOriginList {
    eventOrigins?: EventOrigin[];
}

export type InvalidEventOrigin = { kind: "invalidEventOrigin"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidEventOrigin" as const, reason });

/** Whether this is a Domain Event of this Model that no Command produces, so that somebody has to say where it comes from. */
export const needsOrigin = (e: Element): boolean => e.kind === "domain_event" && !e.resultsFrom && !e.reference;

/** Where Modelers said that the Domain Event comes from. */
export const eventOriginOf = (model: Model, domainEvent: string): EventOrigin | undefined =>
    model.ddd?.eventOrigins?.find((o) => o.domainEvent === domainEvent);

/** "comes from outside", or for a point in time when it is reached, as far as somebody has said it. */
export function eventOriginInWords(model: Model, domainEvent: string): string | undefined {
    const said = eventOriginOf(model, domainEvent);
    if (said?.origin === "point_in_time") return said.when ? `point in time: ${said.when}` : "point in time";
    return said && "comes from outside";
}

/** An origin as a change describes it; null: nobody knows it any more. */
export interface EventOriginDescription {
    domainEvent: string;
    origin: EventOrigin["origin"] | null;
    when?: string | null;
}

/** Says where a Domain Event comes from. Whether something produces it is settled after all changes. */
export function setEventOrigin(
    model: Model,
    { domainEvent, origin, when }: EventOriginDescription,
): Result<DddLayer, InvalidEventOrigin> {
    if (origin !== null && !EVENT_ORIGINS.includes(origin)) {
        return invalid(`unknown origin "${origin}" of a Domain Event; allowed: ${EVENT_ORIGINS.join(", ")}`);
    }
    if (model.elements.find((e) => e.id === domainEvent)?.kind !== "domain_event") {
        return invalid(`only a Domain Event is a point in time or comes from outside, and "${domainEvent}" is none`);
    }
    const sentence = when?.trim();
    if (sentence && origin !== "point_in_time") {
        return invalid(`only a point in time says when it is reached; leave "when" empty for "${domainEvent}"`);
    }
    const others = (model.ddd?.eventOrigins ?? []).filter((o) => o.domainEvent !== domainEvent);
    const said = origin && { domainEvent, origin, ...(sentence && { when: sentence }) };
    return Ok({ ...model.ddd, eventOrigins: said ? [...others, said] : others });
}

/**
 * The layer after a Statement, and what is wrong with what the Statement itself said. What was dictated before goes
 * without a word once a Command produces the Domain Event.
 */
export function settleEventOrigins(before: Model, model: Model): { layer: DddLayer; problems: string[] } {
    const problems: string[] = [];
    const eventOrigins = model.ddd?.eventOrigins?.filter((o) => {
        const event = model.elements.find((e) => e.id === o.domainEvent)!;
        if (needsOrigin(event)) return true;
        const old = eventOriginOf(before, o.domainEvent);
        if (old?.origin !== o.origin || old.when !== o.when) {
            const why = event.reference
                ? `has its original in Model ${event.reference.model}, and only there it is described where it comes from`
                : `results from the Command "${event.resultsFrom}"`;
            problems.push(`the Domain Event "${event.id}" ${why}; leave set_event_origin out`);
        }
        return false;
    });
    return { layer: { ...model.ddd, eventOrigins }, problems };
}
