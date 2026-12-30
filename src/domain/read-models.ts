// How a Read Model is updated: one Projection for each Domain Event that is linked to it (#65). A Projection uses only
// its Domain Event, the Read Model's own fields and the Read Models it reads; a rule that needs more belongs in a
// Component. Its steps are in `business-rules.ts`, its reads and the dictated origins in `origins.ts`, and how the
// Read Model is found in `ddd.ts`. Here they come together.

import { dictatedOn, eventsAt, type Step } from "./business-rules";
import { componentShowing, shownFields } from "./ddd";
import { type Field, idThere } from "./fields";
import type { Element, Model } from "./model";
import { dictatedOrigin, isCarried, isUndescribed, type KnownOrigin, originsOf, readsAt } from "./origins";

export interface Projection {
    /**
     * Made from the IDs of the Read Model and the Domain Event, so it stays when they are renamed. In a whole Component,
     * the number of their Model stands only in front.
     */
    id: string;
    event: Element;
    /** The other Read Models it uses, in the order of the Model. */
    reads: Element[];
    /** Where Modelers said that it takes fields of the Read Model from. */
    origins: KnownOrigin[];
    /** Left out while nobody has described them. */
    steps?: Step[];
}

/** The Projections of the Read Model, in the order of its Domain Events in the Model. One with its original elsewhere has none here. */
export function projectionsOf(model: Model, readModel: Element): Projection[] {
    const updatedBy = readModel.kind === "read_model" && !readModel.reference ? eventsAt(model, readModel.id) : [];
    const fields = shownFields(model, readModel) ?? [];
    return model.elements
        .filter((e) => updatedBy.includes(e.id))
        .map((event) => {
            const place = { of: readModel.id, on: event.id };
            const origins = fields.flatMap((field) => dictatedOrigin(model, place, field) ?? []);
            const { steps } = dictatedOn(model, place);
            return {
                id: `${readModel.id}/on-${idThere(event.id)}`,
                event,
                reads: readsAt(model, place, origins),
                origins,
                ...(steps && { steps }),
            };
        });
}

/**
 * The fields of the Read Model that come from nowhere: neither from its Domain Events nor from what its Projections
 * read, by name and type, and nobody has said it. While the fields of one of its Domain Events aren't described, that
 * is the Gap, and nothing can be compared with them.
 */
function unknownInReadModel(model: Model, readModel: Element): Field[] {
    if (readModel.kind !== "read_model" || readModel.reference) return [];
    const projections = projectionsOf(model, readModel);
    const ofEvents = projections.map(({ event }) => shownFields(model, event));
    if (ofEvents.some((fields) => fields === undefined)) return [];
    const read = projections.flatMap((p) => p.reads.flatMap((r) => shownFields(model, r) ?? []));
    const given = [...ofEvents.flatMap((fields) => fields ?? []), ...read];
    const isDictated = (f: Field) => projections.some((p) => p.origins.some((o) => o.field.id === f.id));
    return (shownFields(model, readModel) ?? []).filter(
        (f) => !isUndescribed(f) && !isDictated(f) && !isCarried(model, f, given),
    );
}

/** The fields of a Domain Event that one of our Components produces, or of a Read Model, that come from nowhere. */
export function fieldsFromNowhere(model: Model, e: Element): Field[] {
    if (e.kind === "read_model") return unknownInReadModel(model, e);
    const command = e.kind === "domain_event" && model.elements.find((c) => c.id === e.resultsFrom);
    const unknown = (command && originsOf(model, command)?.unknownInEvents) || [];
    return unknown.filter(({ event }) => event.id === e.id).map(({ field }) => field);
}

/**
 * The Read Models of this Model that belong to no Component, because no Component's Domain Event updates them. The
 * application runs their Projections when it receives the Domain Event.
 */
export const readModelsOfNoComponent = (model: Model): Element[] =>
    model.elements.filter((e) => e.kind === "read_model" && !e.reference && !componentShowing(model, e));
