// What is still undecided in a Model: its Gaps and its Hot Spots, for whoever counts or lists them. The Gaps come from
// `gaps.ts`. The Blueprint marks the same ones, so that the Blueprint dialog and the file always agree.

import { contradictingIn, knownFields, type Supply, suppliesOf, supplyWith, wayOf } from "./actors";
import { dictatedOn } from "./business-rules";
import { applicationOf, type ChosenModels, idIn } from "./chosen-models";
import {
    aggregateDetails,
    aggregateId,
    commandOperationId,
    dddElements,
    dddFieldOwners,
    lookupId,
    shownLookup,
    unstoredBy,
} from "./ddd";
import { DDD_KIND_NAMES } from "./ddd-kinds";
import { type Field, wayTo } from "./fields";
import { type Gap, type GapReason, gapsInState, gapsOf, gapsOfActorElsewhere, gapsOfElement } from "./gaps";
import { missingInputsWith } from "./lookup-inputs";
import { type Element, isDesignLevel, type Model } from "./model";
import { dictatedOperations } from "./operations";
import { reactionWith } from "./policies";
import { isWithheld, modelName, type RoomModel } from "./references";
import { kindName } from "./words";

export interface Undecided {
    gaps: Gap[];
    hotSpots: Element[];
}

/**
 * The Gaps and Hot Spots of a Model whose references are resolved. What is undecided about the fields and the lookup of
 * an original counts too, because the Model shows them, unless the original's Model `isChosen` for the same export: then
 * it counts there. The same goes for the fields that other Models say about an Actor.
 * `designLevel`: a Model of the same export has a Component.
 */
export function undecidedIn(
    model: Model,
    isChosen: (model: number) => boolean = () => false,
    designLevel = isDesignLevel(model),
): Undecided {
    const originals = model.elements.filter(
        (e) => e.original && !isWithheld(e.original) && !isChosen(e.original.model),
    );
    return {
        gaps: [
            ...gapsOf(model, designLevel),
            ...originals.flatMap((e) => (e.kind === "component" ? gapsInState(model, e) : gapsOfElement(model, e))),
            ...model.elements
                .filter((e) => e.kind === "actor")
                .flatMap((e) => gapsOfActorElsewhere(model, e))
                .flatMap(({ saidIn, gaps }) => (isChosen(saidIn) ? [] : gaps)),
        ],
        hotSpots: model.elements.filter((e) => e.kind === "hot_spot"),
    };
}

/** The same for each Model of an export. */
export function undecidedInExport(models: ChosenModels): (RoomModel & { undecided: Undecided })[] {
    const { has, designLevel } = applicationOf(models);
    const between = designLevel ? contradictionsIn(models.chosen) : [];
    return models.chosen.map((m) => {
        const { gaps, hotSpots } = undecidedIn(m.model, has, designLevel);
        const its = between.filter(({ model }) => model === m.number).map(({ gap }) => gap);
        return { ...m, undecided: { gaps: [...gaps, ...its], hotSpots } };
    });
}

/**
 * Where Modelers dictated in two Models of an export that the same Actor supplies the same field in different ways. No
 * Model has this Gap on its own, so it is only in the export, once in each of the Models that say it.
 */
function contradictionsIn(chosen: RoomModel[]): { model: number; gap: Gap }[] {
    /** What each Actor supplies for each Command or Read Model, in each Model where they use it. */
    const used = new Map<string, { model: number; supplies: Supply[] }[]>();
    for (const { number, model } of chosen) {
        for (const e of model.elements.filter((e) => !isWithheld(e.original))) {
            const { model: its, element } = e.original ?? { model: number, element: e.id };
            for (const supplies of Map.groupBy(suppliesOf(model, e), ({ actor }) => actor.id).values()) {
                const key = JSON.stringify([idIn(its)(element), supplies[0]!.actor.label.toLowerCase()]);
                used.set(key, [...(used.get(key) ?? []), { model: number, supplies }]);
            }
        }
    }
    return [...used.values()].flatMap((places) => {
        const contradicting = contradictingIn(places.map(({ supplies }) => supplies.map((s) => s.supplied)));
        return places.flatMap(({ model, supplies }, i) =>
            supplies
                .filter(({ supplied }) => contradicting[i]!.includes(supplied))
                .map(({ id: element, supplied: { field } }) => ({
                    model,
                    gap: { element, field: field.id, reason: "origin unknown" as const },
                })),
        );
    });
}

/** One Gap or Hot Spot, in words. */
export type UndecidedPlace =
    | { kind: "gap"; where: string; reason: GapReason }
    /** `where` is what it is attached to; null for one on its own. */
    | { kind: "hotSpot"; where: string | null; text: string };

/** Each of them with the Element it is at: the Gaps, then the Hot Spots. */
export const undecidedPlaces = (model: Model, { gaps, hotSpots }: Undecided): UndecidedPlace[] => [
    ...gaps.map((gap) => ({ kind: "gap" as const, where: placeOfGap(model, gap), reason: gap.reason })),
    ...hotSpots.map((h) => {
        const at = model.elements.find((e) => e.id === h.attachedTo);
        return { kind: "hotSpot" as const, where: at ? inWords(at) : null, text: h.label };
    }),
];

const quoted = (name: string) => `“${name}”`;
const inWords = (e: Element) => `${kindName(e.kind)} ${quoted(e.label)}`;
/** The same with the Model of its original, if that is another one. */
const named = (e: Element) =>
    `${inWords(e)}${e.original ? ` from ${quoted(modelName(e.original.model, e.original.title))}` : ""}`;

/** Where the Gap is: the Element, and the field or the Business Rule if only that is undecided. */
export function placeOfGap(model: Model, gap: Gap): string {
    const { name, fields = [], rulesOf, way } = ownerOf(model, gap);
    const path =
        gap.field === undefined ? undefined : (way ?? wayTo(fields, gap.field))?.map((f) => f.name).join(" › ");
    const rule = rulesOf && dictatedOn(model, { of: rulesOf }).rules?.find((r) => r.id === gap.rule);
    return [name, path && `field ${quoted(path)}`, rule && `rule ${quoted(rule.text)}`].filter(Boolean).join(", ");
}

/**
 * What a Gap names by this ID, with its fields. `rulesOf` is the ID its Business Rules are dictated on, and `way` leads to
 * the field where its ID may be there twice.
 */
function ownerOf(
    model: Model,
    { element: id, field }: Gap,
): { name: string; fields?: Field[]; rulesOf?: string; way?: Field[] } {
    for (const e of model.elements) {
        if (e.id === id && e.kind === "actor") {
            const known = knownFields(model, e);
            const saidIn = known.find((k) => wayTo([k.field], field ?? ""))?.saidIn;
            const from = saidIn ? ` from ${quoted(modelName(saidIn.model, saidIn.title))}` : "";
            return { name: `${inWords(e)}${from}`, fields: known.map((k) => k.field) };
        }
        if (e.id === id) {
            return { name: named(e), fields: e.fields };
        }
        if (e.kind === "component" && aggregateId(e.id) === id) {
            const { fields } = aggregateDetails(model, e.id) ?? {};
            return { name: `Aggregate ${quoted(e.label)}`, fields, rulesOf: e.id };
        }
        if (e.kind === "read_model" && lookupId(e.id) === id) {
            return { name: `Lookup of ${named(e)}`, fields: shownLookup(model, e)?.inputs };
        }
        // What a Command creates and returns: the fields are those of the aggregate, and the values that nobody stores.
        if (e.kind === "command" && commandOperationId(e.id) === id) {
            const stored = e.handledBy ? aggregateDetails(model, e.handledBy)?.fields : undefined;
            return {
                name: `Operation of ${inWords(e)}`,
                fields: [...(stored ?? []), ...(unstoredBy(model, e.id) ?? [])],
            };
        }
    }
    const supply = supplyWith(model, id, field);
    if (supply) {
        const { actor, of, supplied } = supply;
        const used = of.kind === "read_model" ? `Lookup of ${named(of)} seen by` : `${named(of)} issued by`;
        return { name: `${used} ${inWords(actor)}`, way: wayOf(supplied) };
    }
    const missing = missingInputsWith(model, id);
    if (missing) {
        const { by, readModel, inputs } = missing;
        return { name: `${named(by)}, Lookup of ${named(readModel)}`, fields: inputs };
    }
    const { policy, reaction } = reactionWith(model, id) ?? {};
    const command = reaction?.unknown.find((u) => u.field.id === field)?.command;
    if (policy && command) return { name: `${inWords(policy)}, ${named(command)}`, fields: command.fields };
    const fields = dddFieldOwners(model, id).flatMap((owner) => owner.fields ?? []);
    const dictated = dddElements(model).find((d) => d.id === id);
    if (dictated) return { name: `${DDD_KIND_NAMES[dictated.kind]} ${quoted(dictated.name)}`, fields, rulesOf: id };
    const operation = dictatedOperations(model).find((o) => o.id === id);
    if (!operation) return { name: id, fields };
    return { name: `${operation.finder ? "Finder" : "Operation"} ${quoted(operation.name)}`, fields };
}
