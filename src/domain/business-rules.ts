// Business Rules, steps and Rejections: plain sentences and names that Modelers dictate on a DDD Element or an
// operation of the DDD Layer. Dictastorm keeps them and doesn't interpret them. `applyChanges` in `model.ts`
// calls this module and stays the only way in.
//
// They stand in flat lists of the `DddLayer`, and each entry says what it is attached to (`Place`). So an operation
// needs nothing of its own to have them, whether it is computed or dictated.

import { Err, Ok, type Result } from "ts-results-es";
import type { DddLayer } from "./ddd";
import { DDD_KIND_NAMES, holdsData, isService } from "./ddd-kinds";
import type { Element, Model } from "./model";

/** What a Business Rule, a step or a Rejection is attached to. */
export interface Place {
    /**
     * The ID of an Entity, a Value Object or a factory; of a Component, for its aggregate; of a dictated operation or
     * finder; of a Command, for its computed operation; of a Policy, for the computed operation that reacts to the
     * Domain Event `on`; or of a Read Model, for the Projection that updates it when the Domain Event `on` happens.
     */
    of: string;
    /** Policy and Read Model only: the ID of the Domain Event. */
    on?: string;
}

/** On an aggregate, Entity or Value Object it is an Invariant. */
export interface BusinessRule extends Place {
    /** Unique among the Business Rules and steps of the Model. */
    id: string;
    text: string;
    /** The name of the Rejection that a broken rule leads to. */
    rejection?: string;
    /** A Modeler said that nobody can break it, so it needs no Rejection. */
    cannotBeBroken?: true;
}

export interface Step extends Place {
    /** Unique among the Business Rules and steps of the Model. */
    id: string;
    text: string;
}

export interface Rejection extends Place {
    name: string;
}

/** What the `DddLayer` stores of them. The steps of one operation are in their order. */
export interface RuleLists {
    rules?: BusinessRule[];
    steps?: Step[];
    rejections?: Rejection[];
}

export type InvalidRule = { kind: "invalidRule"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidRule" as const, reason });

// ---------- Reading ----------

/** What is dictated on one DDD Element or operation. A list is left out while it is empty. */
export interface Dictated {
    rules?: BusinessRule[];
    steps?: Step[];
    /** The names of the Rejections, without those that stand at a rule. */
    rejections?: string[];
}

export function dictatedOn(model: Model, place: Place): Dictated {
    const at = <T extends Place>(list: T[] | undefined) => (list ?? []).filter((x) => samePlace(x, place));
    const rules = at(model.ddd?.rules);
    const steps = at(model.ddd?.steps);
    const rejections = at(model.ddd?.rejections).map((r) => r.name);
    return {
        ...(rules.length > 0 && { rules }),
        ...(steps.length > 0 && { steps }),
        ...(rejections.length > 0 && { rejections }),
    };
}

/** The Invariants of an aggregate or an Entity for which nobody has said yet what happens when they are broken. */
export const rulesWithoutRejection = (rules: BusinessRule[] | undefined): BusinessRule[] =>
    (rules ?? []).filter((r) => !r.rejection && !r.cannotBeBroken);

/** The IDs of the Domain Events that a Policy reacts to or that update a Read Model, in the order of the Links. */
export const eventsAt = (model: Model, id: string): string[] =>
    model.links.filter((l) => l.to === id).map((l) => l.from);

/** Every sentence and name dictated on what has this ID. */
export function sentencesOf(model: Model, of: string): string[] {
    const { rules = [], steps = [], rejections = [] } = model.ddd ?? {};
    return [
        ...[...rules, ...steps].filter((x) => x.of === of).map((x) => x.text),
        ...rejections.filter((r) => r.of === of).map((r) => r.name),
    ];
}

export const samePlace = (a: Place, b: Place) => a.of === b.of && a.on === b.on;
const sameWord = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

// ---------- Changing ----------

/** A place as a change names it: `on` may also be null. */
export interface PlaceDescription {
    of: string;
    on?: string | null;
}
export const placeIn = ({ of, on }: PlaceDescription): Place => ({ of, ...(on && { on }) });

export interface RuleDescription {
    text: string;
    rejection?: string | null;
    cannotBeBroken?: boolean;
}

type Changed = Result<DddLayer, InvalidRule>;

export const addRule = (model: Model, c: { id: string } & PlaceDescription & RuleDescription): Changed =>
    freeId(model, c.id)
        .andThen(() => described(c))
        .map((own) => ({ ...model.ddd, rules: [...rulesOf(model), { id: c.id, ...placeIn(c), ...own }] }));

/** Replaces everything but what the rule is attached to. */
export const changeRule = (model: Model, c: { id: string } & RuleDescription): Changed =>
    findRule(model, c.id).andThen(({ id, of, on }) =>
        described(c).map((own) => ({
            ...model.ddd,
            rules: rulesOf(model).map((r) => (r.id === id ? { id, ...placeIn({ of, on }), ...own } : r)),
        })),
    );

export const removeRule = (model: Model, id: string): Changed =>
    findRule(model, id).map(() => ({ ...model.ddd, rules: rulesOf(model).filter((r) => r.id !== id) }));

/** Adds a step before another one of its operation, or, without `before`, after all of them. */
export const addStep = (
    model: Model,
    c: { id: string; text: string; before?: string | null } & PlaceDescription,
): Changed =>
    freeId(model, c.id)
        .andThen(() => sentence(c.text, "a step"))
        .andThen((text) => inserted(model, stepsOf(model), { id: c.id, ...placeIn(c), text }, c.before));

export const changeStep = (model: Model, { id, text }: { id: string; text: string }): Changed =>
    findStep(model, id)
        .andThen(() => sentence(text, "a step"))
        .map((said) => ({
            ...model.ddd,
            steps: stepsOf(model).map((s) => (s.id === id ? { ...s, text: said } : s)),
        }));

/** Moves a step before another one of its operation, or, without `before`, after all of them. */
export const moveStep = (model: Model, { id, before }: { id: string; before?: string | null }): Changed =>
    findStep(model, id).andThen((step) =>
        before === id
            ? invalid(`the step "${id}" can't move before itself`)
            : inserted(
                  model,
                  stepsOf(model).filter((s) => s.id !== id),
                  step,
                  before,
              ),
    );

export const removeStep = (model: Model, id: string): Changed =>
    findStep(model, id).map(() => ({ ...model.ddd, steps: stepsOf(model).filter((s) => s.id !== id) }));

export const addRejection = (model: Model, c: { name: string } & PlaceDescription): Changed =>
    sentence(c.name, "a Rejection").map((name) => ({
        ...model.ddd,
        rejections: [...(model.ddd?.rejections ?? []), { ...placeIn(c), name }],
    }));

export function removeRejection(model: Model, c: { name: string } & PlaceDescription): Changed {
    const place = placeIn(c);
    const isIt = (r: Rejection) => samePlace(r, place) && sameWord(r.name, c.name);
    const rejections = model.ddd?.rejections ?? [];
    if (rejections.some(isIt)) return Ok({ ...model.ddd, rejections: rejections.filter((r) => !isIt(r)) });
    return invalid(
        `there is no Rejection "${c.name}" on "${c.of}" itself; one that stands at a Business Rule is changed with change_rule`,
    );
}

/** The layer without what is dictated on places that are gone. */
export function withoutPlaces(layer: DddLayer, isGone: (place: Place) => boolean): DddLayer {
    const left = <T extends Place>(list: T[] | undefined) => list?.filter((x) => !isGone(x));
    return {
        ...layer,
        rules: left(layer.rules),
        steps: left(layer.steps),
        rejections: left(layer.rejections),
        reads: left(layer.reads),
        origins: left(layer.origins),
    };
}

/** The layer in which the Invariants of one aggregate belong to that of another Component. */
export const withRulesMoved = (layer: DddLayer, from: string, to: string): DddLayer => ({
    ...layer,
    rules: layer.rules?.map((r) => (r.of === from ? { ...r, of: to } : r)),
});

const rulesOf = (model: Model) => model.ddd?.rules ?? [];
const stepsOf = (model: Model) => model.ddd?.steps ?? [];

/** The layer with the step put in among the others. */
function inserted(model: Model, others: Step[], step: Step, before: string | null | undefined): Changed {
    if (!before) return Ok({ ...model.ddd, steps: [...others, step] });
    const at = others.findIndex((s) => s.id === before && samePlace(s, step));
    if (at < 0) return invalid(`"${before}" is no step of the same operation, so "${step.id}" can't go before it`);
    return Ok({ ...model.ddd, steps: [...others.slice(0, at), step, ...others.slice(at)] });
}

function freeId(model: Model, id: string): Result<void, InvalidRule> {
    if (typeof id !== "string" || id.trim() === "") return invalid("a Business Rule or step needs an ID");
    const isTaken = [...rulesOf(model), ...stepsOf(model)].some((x) => x.id === id);
    return isTaken ? invalid(`a Business Rule or step with ID "${id}" already exists`) : Ok.EMPTY;
}

const findRule = (model: Model, id: string): Result<BusinessRule, InvalidRule> => {
    const rule = rulesOf(model).find((r) => r.id === id);
    return rule ? Ok(rule) : invalid(`there is no Business Rule with ID "${id}"`);
};
const findStep = (model: Model, id: string): Result<Step, InvalidRule> => {
    const step = stepsOf(model).find((s) => s.id === id);
    return step ? Ok(step) : invalid(`there is no step with ID "${id}"`);
};

function sentence(text: string, what: string): Result<string, InvalidRule> {
    const trimmed = typeof text === "string" ? text.trim() : "";
    return trimmed ? Ok(trimmed) : invalid(`${what} needs a ${what === "a Rejection" ? "name" : "sentence"}`);
}

const described = ({
    text,
    rejection,
    cannotBeBroken,
}: RuleDescription): Result<Pick<BusinessRule, "text" | "rejection" | "cannotBeBroken">, InvalidRule> =>
    sentence(text, "a Business Rule").andThen((said) => {
        const name = rejection?.trim();
        if (name && cannotBeBroken) {
            return invalid(`"${said}" can't be broken, so it leads to no Rejection; say only one of the two`);
        }
        return Ok({
            text: said,
            ...(name && { rejection: name }),
            ...(cannotBeBroken && { cannotBeBroken: true as const }),
        });
    });

// ---------- What may be attached to what ----------

/** Each way in which Business Rules, steps and Rejections break a rule of the domain, in words that say how to correct it. */
export function ruleProblems(model: Model): string[] {
    const { rules = [], steps = [], rejections = [] } = model.ddd ?? {};
    return [
        // Several steps at the same wrong place are one problem.
        ...new Set([
            ...rules.flatMap(
                (r) => placeProblem(model, r, true) ?? projectionProblem(model, r, "a Business Rule") ?? [],
            ),
            ...steps.flatMap((s) => placeProblem(model, s, false) ?? []),
            ...rejections.flatMap(
                (r) => placeProblem(model, r, false) ?? projectionProblem(model, r, "a Rejection") ?? [],
            ),
        ]),
        ...rejections.flatMap((r, i) => repeatedProblem(model, r, rejections.slice(0, i)) ?? []),
    ];
}

/** What is wrong with the place. Only a Business Rule may be on a DDD Element; everything may be on an operation. */
function placeProblem(model: Model, { of, on }: Place, isRule: boolean): string | undefined {
    const what = isRule ? "a Business Rule" : "a step or a Rejection";
    const onOperation =
        "belongs to an operation: name the dictated operation, the Command whose operation it is, or the Policy with " +
        "its Domain Event";
    const e = model.elements.find((x) => x.id === of);
    if (on !== undefined && e?.kind !== "policy" && e?.kind !== "read_model") {
        return `"on" is only for a Policy or a Read Model, and "${of}" is neither; leave it empty there`;
    }
    const operation = model.ddd?.operations?.find((o) => o.id === of);
    if (operation?.finder && !isRule) {
        return `${what} can't be on the finder "${operation.name}", only a Business Rule; say with one what it finds`;
    }
    if (operation) return undefined;
    const element = model.ddd?.elements?.find((d) => d.id === of);
    // A factory is an operation itself.
    if (element?.kind === "factory" || (element && holdsData(element.kind) && isRule)) return undefined;
    if (element) {
        const where = `${what} can't be on the ${DDD_KIND_NAMES[element.kind]} "${element.name}"`;
        return isService(element.kind)
            ? `${where}: name the one of its operations that it belongs to`
            : `${where}: it ${onOperation}`;
    }
    switch (e?.kind) {
        case undefined:
            return `there is no Element with ID "${of}" that ${what} could be on`;
        case "component":
            return isRule ? undefined : `${what} can't be on the Component "${of}": it ${onOperation}`;
        case "command":
            return commandProblem(model, e);
        case "policy":
            return policyProblem(model, e, on);
        case "read_model":
            return readModelProblem(model, e, on);
        default:
            return (
                `${what} can't be on "${of}", which is a ${e!.kind.split("_").map(capitalized).join(" ")}. Only a ` +
                "Component (for its Aggregate), an Entity and a Value Object can have Business Rules, and only the " +
                "operation of a Command or of a Policy, a dictated operation and a factory can have steps and Rejections too, and a Projection steps. Leave it out and say so in the summary"
            );
    }
}

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * A Command has an operation in the Component that handles it. While it goes to the System under Design, what is
 * dictated waits for that Component.
 */
function commandProblem(model: Model, command: Element): string | undefined {
    const why = `the Command "${command.id}" can't have Business Rules, steps or Rejections here`;
    const instead = "leave them out, or remove those it has, and say so in the summary";
    if (command.reference) return `${why}, because its original is in Model ${command.reference.model}; ${instead}`;
    const handler = model.elements.find((x) => x.id === command.handledBy);
    if (handler?.kind !== "system" || handler.systemUnderDesign) return undefined;
    return `${why}, because the System "${handler.label}" handles it, whose inside isn't designed here; ${instead}`;
}

function policyProblem(model: Model, policy: Element, on: string | undefined): string | undefined {
    const reactsTo = eventsAt(model, policy.id);
    if (on !== undefined && reactsTo.includes(on)) return undefined;
    const known = named(reactsTo);
    return (
        `the Policy "${policy.id}" has one operation for each Domain Event it reacts to, and "${on ?? ""}" is none of ` +
        `them; put the ID of one into "on" (${known}), or link the Domain Event to the Policy`
    );
}

function readModelProblem(model: Model, readModel: Element, on: string | undefined): string | undefined {
    if (readModel.reference) {
        return (
            `the Read Model "${readModel.id}" has its original in Model ${readModel.reference.model}, and only there it is ` +
            "described how it is updated; leave the steps out and say so in the summary"
        );
    }
    const updatedBy = eventsAt(model, readModel.id);
    if (on !== undefined && updatedBy.includes(on)) return undefined;
    return (
        `the Read Model "${readModel.id}" has one Projection for each Domain Event that updates it, and "${on ?? ""}" is ` +
        `none of them; put the ID of one into "on" (${named(updatedBy)}), or link the Domain Event to the Read Model`
    );
}

/** A Projection has steps only: it neither checks nor refuses anything. */
function projectionProblem(model: Model, { of }: Place, what: string): string | undefined {
    if (model.elements.find((e) => e.id === of)?.kind !== "read_model") return undefined;
    return (
        `${what} can't be on the Read Model "${of}": a Projection has only steps and refuses nothing. Say it as a step, or ` +
        "put it on the Component or the Command that decides"
    );
}

const named = (ids: string[]) => (ids.length > 0 ? ids.map((id) => `"${id}"`).join(", ") : "none yet");

/** What is wrong with a Rejection that the same operation already has, on its own or at a Business Rule. */
function repeatedProblem(model: Model, rejection: Rejection, earlier: Rejection[]): string | undefined {
    const { name, of } = rejection;
    if (earlier.some((r) => samePlace(r, rejection) && sameWord(r.name, name))) {
        return `the operation of "${of}" already has the Rejection "${name}"; leave out the second one`;
    }
    const rule = rulesOf(model).find(
        (r) => samePlace(r, rejection) && r.rejection !== undefined && sameWord(r.rejection, name),
    );
    if (!rule) return undefined;
    return (
        `the Rejection "${name}" already stands at the Business Rule "${rule.text}" (ID "${rule.id}") of the same ` +
        "operation; leave it out there or here"
    );
}
