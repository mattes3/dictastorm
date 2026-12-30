// The operations that Modelers dictate, finders among them, and which dictated Application Service has a
// Command. `ddd.ts` keeps their inputs and results, like all fields of the DDD Layer, and `applyChanges` in
// `model.ts` stays the only way in. What is computed from them is in `insides.ts`.
//
// They stand in flat lists of the `DddLayer`. Their Business Rules, steps and Rejections are in
// `business-rules.ts`, attached to the ID of the operation.

import { Err, Ok, type Result } from "ts-results-es";
import type { DddElement, DddLayer } from "./ddd";
import { DDD_KIND_NAMES, isService } from "./ddd-kinds";
import type { Field } from "./fields";
import type { Element, Model } from "./model";
import { sameWord } from "./words";

export interface DictatedOperation {
    /** Unique among all Elements and operations of the Model. */
    id: string;
    /** The ID of a service, an Entity or a Value Object; or of a Component, for its aggregate, or its repository for a finder. */
    of: string;
    name: string;
    /** An operation of the repository that returns aggregates. */
    finder?: true;
    /** Finder only: it returns a list of aggregates, not one. */
    returnsList?: true;
    /** What it is called with. Empty when a Modeler said that it takes nothing; left out while nobody has described it. */
    inputs?: Field[];
    /** Left out when nobody said that it returns something. A finder has none: it returns aggregates. */
    result?: Field;
    /** Operation of an aggregate only: the IDs of the Commands that use it, in place of their computed operation. */
    commands?: string[];
    /** Operation of an aggregate only: the IDs of the Domain Events it hands over. */
    handsOver?: string[];
}

/** A Command that a dictated Application Service has taken over. Without one, the computed service has it. */
export interface CommandAssignment {
    command: string;
    service: string;
}

/** What the `DddLayer` stores of them, in the order of the dictation. A Command has at most one assignment. */
export interface OperationLists {
    operations?: DictatedOperation[];
    assignments?: CommandAssignment[];
}

export type InvalidOperation = { kind: "invalidOperation"; reason: string };

const invalid = (reason: string) => Err({ kind: "invalidOperation" as const, reason });

/** The operations that every repository has by itself. */
export const REPOSITORY_OPERATIONS = ["Find by ID", "Store"] as const;

// ---------- Reading ----------

export const dictatedOperations = (model: Model): DictatedOperation[] => model.ddd?.operations ?? [];

/** The operations of a service, an Entity or a Value Object, or, with the ID of a Component, of its aggregate. */
export const operationsOf = (model: Model, owner: string): DictatedOperation[] =>
    dictatedOperations(model).filter((o) => o.of === owner && !o.finder);

export const findersOf = (model: Model, component: string): DictatedOperation[] =>
    dictatedOperations(model).filter((o) => o.of === component && o.finder);

/** The operations of the aggregate that the Command uses; none while its computed one stays. */
export const operationsUsedBy = (model: Model, command: string): DictatedOperation[] =>
    dictatedOperations(model).filter((o) => o.commands?.includes(command));

/** The ID of the dictated Application Service that has the Command; undefined while the computed one has it. */
export const serviceWith = (model: Model, command: string): string | undefined =>
    model.ddd?.assignments?.find((a) => a.command === command)?.service;

// ---------- Changing ----------

/** An operation as a change describes it, apart from its inputs and its result, which are fields. */
export interface OperationDescription {
    name: string;
    commands?: string[];
    handsOver?: string[];
    returnsList?: boolean;
}

type Changed = Result<DddLayer, InvalidOperation>;

/** Adds an operation under an ID that the caller knows to be free. */
export const addOperation = (
    model: Model,
    { id, of, finder, ...description }: { id: string; of: string; finder?: boolean } & OperationDescription,
): Changed =>
    described(description).map((own) => ({
        ...model.ddd,
        operations: [...dictatedOperations(model), { id, of, ...(finder && { finder: true as const }), ...own }],
    }));

/** Replaces everything but its place, its inputs and its result. */
export const changeOperation = (model: Model, { id, ...description }: { id: string } & OperationDescription): Changed =>
    findOperation(model, id).andThen(({ of, finder, inputs, result }) =>
        described(description).map((own) =>
            withOperation(model, {
                id,
                of,
                ...(finder && { finder }),
                ...own,
                ...(inputs && { inputs }),
                ...(result && { result }),
            }),
        ),
    );

/** Checks that there is such an operation; `ddd.ts` takes it away with everything on it. */
export const findOperation = (model: Model, id: string): Result<DictatedOperation, InvalidOperation> => {
    const operation = dictatedOperations(model).find((o) => o.id === id);
    return operation ? Ok(operation) : invalid(`there is no dictated operation with ID "${id}"`);
};

/** Gives the Command to a dictated Application Service, or, with null, back to the computed one. */
export function assignCommand(
    model: Model,
    { command, service }: { command: string; service: string | null },
): Changed {
    if (!model.elements.some((e) => e.id === command && e.kind === "command")) {
        return invalid(`only a Command can be assigned to an Application Service, and "${command}" is none`);
    }
    const others = (model.ddd?.assignments ?? []).filter((a) => a.command !== command);
    return Ok({ ...model.ddd, assignments: service ? [...others, { command, service }] : others });
}

/** The layer with this operation in the place of the one with its ID. */
export const withOperation = (model: Model, operation: DictatedOperation): DddLayer => ({
    ...model.ddd,
    operations: dictatedOperations(model).map((o) => (o.id === operation.id ? operation : o)),
});

/** The layer without operations that are gone, or whose owner is, and with nothing that names something gone. */
export const withoutOperations = (layer: DddLayer, isGone: (id: string) => boolean): DddLayer => ({
    ...layer,
    operations: layer.operations
        ?.filter((o) => !isGone(o.id) && !isGone(o.of))
        .map((o) =>
            naming(
                o,
                (command) => !isGone(command),
                (event) => !isGone(event),
            ),
        ),
    assignments: layer.assignments?.filter((a) => !isGone(a.command) && !isGone(a.service)),
});

/** The layer in which the operations and finders of one Component belong to another. */
export const withOperationsMoved = (layer: DddLayer, from: string, to: string): DddLayer => ({
    ...layer,
    operations: layer.operations?.map((o) => (o.of === from ? { ...o, of: to } : o)),
});

/**
 * The layer after a Statement moved Commands to other Components: what tied them to the old one before the Statement
 * goes too. What the Statement itself said stays, so that `operationProblems` finds it if it is wrong.
 */
export function withoutTiesOfMoved(before: Model, model: Model): DddLayer {
    const layer = model.ddd ?? {};
    const old = (id: string) => dictatedOperations(before).find((o) => o.id === id);
    return {
        ...layer,
        operations: layer.operations?.map((o) =>
            naming(
                o,
                (command) => handlerOf(model, command) === o.of || !old(o.id)?.commands?.includes(command),
                (event) => producerOf(model, event) === o.of || !old(o.id)?.handsOver?.includes(event),
            ),
        ),
        assignments: layer.assignments?.filter(
            ({ command, service }) =>
                handlerOf(model, command) === dddElement(model, service)?.belongsTo ||
                serviceWith(before, command) !== service,
        ),
    };
}

/**
 * What the Commands and Domain Events that moved lost by it: the names of the dictated Application Services and
 * operations they no longer belong to. `left` is the layer that `withoutTiesOfMoved` gave for the Model. What a
 * Domain Event lost together with its Command is said of the Command.
 */
export function tiesLost(model: Model, left: DddLayer): { element: string; to: string[] }[] {
    const lost = new Map<string, Set<string>>();
    const lose = (id: string, name: string) => lost.set(id, (lost.get(id) ?? new Set()).add(name));
    for (const { command, service } of model.ddd?.assignments ?? []) {
        if (left.assignments?.some((a) => a.command === command)) continue;
        lose(command, dddElement(model, service)?.name ?? service);
    }
    const before = dictatedOperations(model).map((o, i) => ({ ...o, left: left.operations![i]! }));
    for (const { name, commands = [], left } of before) {
        for (const id of commands) if (!left.commands?.includes(id)) lose(id, name);
    }
    for (const { name, handsOver = [], left } of before) {
        for (const id of handsOver) {
            const command = elementIn(model, id)?.resultsFrom;
            if (!left.handsOver?.includes(id)) lose(command && lost.has(command) ? command : id, name);
        }
    }
    return [...lost].map(([id, to]) => ({ element: elementIn(model, id)?.label ?? id, to: [...to] }));
}

/** The operation, naming only these of its Commands and Domain Events. */
function naming(
    { commands, handsOver, ...operation }: DictatedOperation,
    keepsCommand: (id: string) => boolean,
    keepsEvent: (id: string) => boolean,
): DictatedOperation {
    const kept = { commands: commands?.filter(keepsCommand), handsOver: handsOver?.filter(keepsEvent) };
    return {
        ...operation,
        ...(kept.commands?.length && { commands: kept.commands }),
        ...(kept.handsOver?.length && { handsOver: kept.handsOver }),
    };
}

function described({
    name,
    commands = [],
    handsOver = [],
    returnsList,
}: OperationDescription): Result<Omit<DictatedOperation, "id" | "of">, InvalidOperation> {
    const trimmed = typeof name === "string" ? name.trim() : "";
    if (!trimmed) return invalid("an operation needs a non-empty name");
    return Ok({
        name: trimmed,
        ...(returnsList && { returnsList: true as const }),
        ...(commands.length > 0 && { commands: [...new Set(commands)] }),
        ...(handsOver.length > 0 && { handsOver: [...new Set(handsOver)] }),
    });
}

const elementIn = (model: Model, id: string | null | undefined): Element | undefined =>
    model.elements.find((e) => e.id === id);
const dddElement = (model: Model, id: string): DddElement | undefined => model.ddd?.elements?.find((d) => d.id === id);

/** The ID of what handles the Command. */
const handlerOf = (model: Model, command: string | null | undefined) => {
    const e = elementIn(model, command);
    return e?.kind === "command" ? e.handledBy : undefined;
};
/** The ID of what produces the Domain Event. */
const producerOf = (model: Model, event: string) => handlerOf(model, elementIn(model, event)?.resultsFrom);

// ---------- What may have what ----------

/** Each way in which operations and assignments break a rule of the domain, in words that say how to correct it. */
export const operationProblems = (model: Model): string[] => [
    ...dictatedOperations(model).flatMap((o, i) => [
        ...(ownerProblem(model, o) ?? aggregateProblems(model, o)),
        ...[nameProblem(model, o, i) ?? []].flat(),
    ]),
    ...(model.ddd?.assignments ?? []).flatMap((a) => assignmentProblem(model, a) ?? []),
];

const inWords = (o: DictatedOperation) => `the ${o.finder ? "finder" : "operation"} "${o.name}" (ID "${o.id}")`;

function ownerProblem(model: Model, o: DictatedOperation): string[] | undefined {
    if (elementIn(model, o.of)?.kind === "component") return undefined;
    if (o.finder)
        return [`${inWords(o)} needs the ID of a Component in "of", for its repository, and "${o.of}" is none`];
    const owner = dddElement(model, o.of);
    if (owner?.kind === "factory") {
        return [
            `${inWords(o)} can't belong to the Factory "${owner.name}", which is an operation itself: put the inputs, ` +
                "Business Rules, steps and Rejections on the factory",
        ];
    }
    if (owner) return undefined;
    return [
        `${inWords(o)} must belong to a service, an Entity, a Value Object or a Component, for its aggregate, and ` +
            `"${o.of}" is none. What a Policy does on a Domain Event is computed: use steps, or a service of the Policy`,
    ];
}

/** What is wrong with the Commands and Domain Events of the operation, and with a list where it returns none. */
function aggregateProblems(model: Model, o: DictatedOperation): string[] {
    const { commands = [], handsOver = [] } = o;
    const problems = o.returnsList && !o.finder ? [`only a finder has returnsList; ${inWords(o)} has a result`] : [];
    if (commands.length + handsOver.length === 0) return problems;
    if (o.finder || elementIn(model, o.of)?.kind !== "component") {
        return [
            ...problems,
            `${inWords(o)} can't name Commands or Domain Events: only an operation of an aggregate does; leave both lists empty`,
        ];
    }
    return [
        ...problems,
        ...commands
            .filter((id) => handlerOf(model, id) !== o.of)
            .map((id) => `${inWords(o)} can't be used by "${id}", because that is no Command that "${o.of}" handles`),
        ...handsOver
            .filter((id) => producerOf(model, id) !== o.of)
            .map((id) => `${inWords(o)} can't hand over "${id}", because that is no Domain Event of "${o.of}"`),
    ];
}

/** What is wrong with a name that something beside the operation already has. */
function nameProblem(model: Model, o: DictatedOperation, index: number): string | undefined {
    const same = dictatedOperations(model)
        .slice(0, index)
        .find((other) => other.of === o.of && other.finder === o.finder && sameWord(other.name, o.name));
    if (same) return `"${o.of}" already has ${inWords(same)}; use that one instead of adding another`;
    if (o.finder) {
        const isComputed = REPOSITORY_OPERATIONS.some((name) => sameWord(name, o.name));
        return isComputed ? `every repository has "${o.name}" by itself; leave ${inWords(o)} out` : undefined;
    }
    const computed = model.elements.find(
        (e) =>
            e.kind === "command" &&
            e.handledBy === o.of &&
            operationsUsedBy(model, e.id).length === 0 &&
            sameWord(e.label, o.name),
    );
    if (!computed) return undefined;
    return (
        `the aggregate of "${o.of}" already has the computed operation "${o.name}" of the Command "${computed.id}". ` +
        `To put ${inWords(o)} in its place, name the Command in commands`
    );
}

function assignmentProblem(model: Model, { command, service }: CommandAssignment): string | undefined {
    const its = dddElement(model, service);
    const handler = elementIn(model, handlerOf(model, command));
    if (!its && handler?.reference) {
        return (
            `the Command "${command}" can't belong to "${service}": "${handler.id}" has its original in Model ` +
            `${handler.reference.model}, and a Command of another Model always has the computed Application Service. Leave ` +
            "the assignment out and say so in the summary"
        );
    }
    if (its?.kind !== "application_service") {
        const what = its ? `the ${DDD_KIND_NAMES[its.kind]} "${its.name}"` : `"${service}"`;
        const instead =
            its && isService(its.kind)
                ? "Make it an Application Service first, or give the Command to another service"
                : "Add the service first";
        return `the Command "${command}" can only belong to an Application Service, and ${what} is none. ${instead}`;
    }
    if (handlerOf(model, command) === its.belongsTo) return undefined;
    return (
        `the Application Service "${its.name}" can't have the Command "${command}", which "${its.belongsTo}" doesn't ` +
        "handle. Link the Command to that one first, or leave the assignment out"
    );
}
