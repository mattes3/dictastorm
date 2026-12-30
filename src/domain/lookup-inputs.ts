// Whether the inputs of a lookup are there where a Read Model has to be found: a Projection takes them from its Domain
// Event, the operation of a Command from the Command, and that of a Policy from its Domain Event, by name and type.
// One that isn't there is a Gap, so that a Modeler says it before a coding agent has to ask.

import { commandOperationId, lookupId, shownFields, shownLookup } from "./ddd";
import { allFields, type Field, idThere } from "./fields";
import type { Element, Model } from "./model";
import { isCarried, isUndescribed, originsOf } from "./origins";
import { reactionsOf } from "./policies";
import { projectionsOf } from "./read-models";

/** What an operation or a Projection lacks to find one Read Model. */
export interface MissingInputs {
    /** By this, a Gap names them. */
    id: string;
    /** The Command, Policy or Domain Event that needs the Read Model. */
    by: Element;
    /** The Command or Domain Event that doesn't carry them. */
    carrier: Element;
    readModel: Element;
    /** The inputs of its lookup; there is at least one. */
    inputs: Field[];
}

/** Everything that is missing at the operation of the Command, at the Projections of the Read Model, or at the Policy. */
export function missingInputs(model: Model, e: Element): MissingInputs[] {
    const missing = (at: string, by: Element, carrier: Element, readModels: Element[]) =>
        readModels.flatMap((readModel): MissingInputs[] => {
            const inputs = notCarried(model, readModel, carrier);
            return inputs.length > 0
                ? [{ id: `${at}/${lookupId(idThere(readModel.id))}`, by, carrier, readModel, inputs }]
                : [];
        });
    switch (e.kind) {
        case "command":
            return missing(commandOperationId(e.id), e, e, originsOf(model, e)?.reads ?? []);
        case "read_model":
            return projectionsOf(model, e).flatMap(({ id, event, reads }) => missing(id, event, event, [e, ...reads]));
        case "policy":
            return reactionsOf(model, e).flatMap(({ id, event, reads }) => missing(id, e, event, reads));
        default:
            return [];
    }
}

/** The one that a Gap names by this ID. */
export function missingInputsWith(model: Model, id: string): MissingInputs | undefined {
    for (const e of model.elements) {
        const found = missingInputs(model, e).find((m) => m.id === id);
        if (found) return found;
    }
    return undefined;
}

/** The inputs that the carrier has no field for. While nobody has described its fields, that is the Gap. */
function notCarried(model: Model, readModel: Element, carrier: Element): Field[] {
    const carried = carrier.original?.removed ? undefined : shownFields(model, carrier);
    if (!carried) return [];
    const given = allFields(carried);
    return (shownLookup(model, readModel)?.inputs ?? []).filter(
        (input) => !input.optional && !isUndescribed(input) && !isCarried(model, input, given),
    );
}
