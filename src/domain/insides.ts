// The DDD Layer of a Model: the inside of each Component and Policy (ADR 0014, ADR 0027). It is
// computed each time (ADR 0012), together with what Modelers dictated: DDD Elements in `ddd.ts`, and operations in `operations.ts`. The
// Blueprint and the diagrams take it from here.

import { type BusinessRule, type Dictated, dictatedOn } from "./business-rules";
import {
    aggregateDetails,
    aggregateId,
    commandOperationId,
    componentShowing,
    type DddElement,
    dddElementsOf,
    type StorageStyle,
} from "./ddd";
import { holdsData } from "./ddd-kinds";
import { impliedFieldsOf, type KnownImpliedField } from "./event-sourcing";
import type { Field } from "./fields";
import { type MissingInputs, missingInputs } from "./lookup-inputs";
import { type Element, isDesignLevel, type Model } from "./model";
import {
    type DictatedOperation,
    findersOf,
    operationsOf,
    operationsUsedBy,
    REPOSITORY_OPERATIONS,
    serviceWith,
} from "./operations";
import { type Input, issuedBy, type KnownOrigin, type Origins, originsOf } from "./origins";
import { reactionsOf, type UnknownInCommand } from "./policies";
import { reactionName } from "./words";

/**
 * Something computed. Its ID is made from the IDs of Event Storming Elements, never from their
 * names, so it stays when they are renamed. It is unique in the Model.
 */
interface Computed {
    id: string;
    /** The Event Storming Element it was computed from. */
    from: Element;
    name: string;
}

/** An operation, with the Business Rules, steps and Rejections dictated on it. */
interface Operation extends Computed {
    dictated: Dictated;
}

/**
 * An operation that Modelers dictated, with the Business Rules, steps and Rejections on it. `result` also says what
 * is implied: an operation of a Value Object returns a new one unless they said otherwise, and a finder returns
 * aggregates. A finder has no steps.
 */
export interface OwnOperation {
    id: string;
    name: string;
    finder?: true;
    /** Empty when it takes nothing; left out while nobody has described them. */
    inputs?: Field[];
    result?: Field;
    dictated: Dictated;
}

/**
 * An operation of an Application Service, computed from a Command or a Domain Event. What is dictated on its Command
 * is also at the operation of the aggregate that was computed from the same Command.
 */
export interface ServiceOperation extends Operation {
    /** The Command it handles, or the Domain Event it reacts to. */
    input: Element;
    /**
     * For a Command, unless its Component keeps no data: the IDs of the operations of the aggregate that it calls. They
     * are the dictated ones that the Command uses, or else the one computed from it.
     */
    calls?: string[];
    /** For a Command: the Domain Events that result from it. `platform.ts` says which of them are published. */
    resultingEvents?: Element[];
    /** For a Command: what it creates and where its data comes from. */
    origins?: Origins;
    /** For a Domain Event: the Commands that the Policy issues. */
    issues?: Element[];
    /** For a Domain Event: the Read Models that the Policy uses. For a Command, `origins` has them. */
    reads?: Element[];
    /** For a Domain Event: where the fields of the Commands that the Policy issues come from. */
    issuedWith?: { dictated: KnownOrigin[]; unknown: UnknownInCommand[] };
    /** What it needs to find the Read Models it uses and doesn't have. */
    missing: MissingInputs[];
}

export interface ApplicationService {
    id: string;
    /** The Component or Policy it was computed from; left out for a dictated one. */
    from?: Element;
    name: string;
    operations: ServiceOperation[];
    /** What Modelers dictated besides; the computed service has none. */
    ownOperations: OwnOperation[];
}

/** A dictated Domain Service, or a service of which nobody has said yet which sort it is. */
export interface OtherService {
    id: string;
    name: string;
    ownOperations: OwnOperation[];
}

/** A dictated factory: an operation that creates the aggregate, an Entity or a Value Object of its Component or Policy. */
export interface Factory {
    id: string;
    name: string;
    /** The ID of what it creates; that of the aggregate, not of its Component. */
    creates: string;
    /** Left out while nobody has described them. */
    inputs?: Field[];
    dictated: Dictated;
}

/** An operation of an aggregate. It never gets the Command, only what the Command carries. */
export interface AggregateOperation extends Operation {
    /** Left out while nobody has described the Command's fields. */
    inputs?: Input[];
    /** The Domain Events that it hands to the Application Service. */
    handsOver: Element[];
}

/** A dictated operation of an aggregate. */
export interface OwnAggregateOperation extends OwnOperation {
    /** The Commands whose operations call it. */
    usedBy: Element[];
    /** The dictated ones, and all of a Command that uses no other operation. */
    handsOver: Element[];
}

export interface Aggregate extends Computed {
    /** The dictated fields; left out while nobody has described them. */
    fields?: Field[];
    /** There is never more than one, so nobody has to name its ID. */
    onlyOne?: true;
    /** How its repository keeps it: state-based unless Modelers said otherwise. */
    storageStyle: StorageStyle;
    /** Event-sourced only: what else follows from its Domain Events, in their order. */
    impliedFields: KnownImpliedField[];
    /** Its Invariants; left out while there are none. */
    rules?: BusinessRule[];
    /** One per Command that uses no dictated one. */
    operations: AggregateOperation[];
    ownOperations: OwnAggregateOperation[];
}

export interface Repository extends Computed {
    operations: readonly string[];
    finders: OwnOperation[];
}

/** The inside of a Component or a Policy. */
export interface Inside extends Computed {
    /** The application part: how the Component or Policy is called, and what it shows. */
    application: { services: ApplicationService[]; readModels: Element[] };
    /** Services that belong to neither part yet, because nobody has said which sort they are. */
    undecidedServices: OtherService[];
    /**
     * The domain part, with everything that Modelers dictated. A Policy, or a Component of which Modelers say so,
     * keeps no data, so it has neither an aggregate nor a repository.
     */
    domain: {
        aggregate?: Aggregate;
        repository?: Repository;
        entities: DictatedElement[];
        valueObjects: DictatedElement[];
        services: OtherService[];
        factories: Factory[];
    };
}

/** A dictated Entity or Value Object with its operations, and its Invariants, which are left out while there are none. */
export type DictatedElement = DddElement & { rules?: BusinessRule[]; ownOperations: OwnOperation[] };

/**
 * The insides of the Model: one per Component and one per Policy, in the order of its Elements. There are none, not
 * even for its Policies, while the application isn't design-level. If the application consists of several Models, a
 * Component in one of them is enough, so the caller says it.
 */
export function insidesOf(model: Model, designLevel = isDesignLevel(model)): Inside[] {
    if (!designLevel) return [];
    return model.elements.flatMap((e) => insideOfElement(model, e, designLevel) ?? []);
}

/**
 * The inside of a Component or a Policy; other Elements have none. A Policy has one in every Model,
 * because a Modeler can step inside it before there is a Component.
 */
export function insideOfElement(
    model: Model,
    element: Element,
    designLevel = isDesignLevel(model),
): Inside | undefined {
    if (element.kind === "component") return insideOfComponent(model, element);
    if (element.kind === "policy") return insideOfPolicy(model, element, designLevel);
    return undefined;
}

function insideOfComponent(model: Model, component: Element): Inside {
    const { id, label: name } = component;
    const commands = model.elements.filter((e) => e.kind === "command" && e.handledBy === id);
    const aggregate = aggregateId(id);
    const operationId = (command: Element) => `${aggregate}/${command.id}`;
    const { fields, keepsNoData, onlyOne, storageStyle = "state_based" } = aggregateDetails(model, id) ?? {};

    const commandOperation = (command: Element): ServiceOperation => {
        const used = operationsUsedBy(model, command.id).map((o) => o.id);
        return {
            id: commandOperationId(command.id),
            from: command,
            name: command.label,
            input: command,
            dictated: dictatedOn(model, { of: command.id }),
            ...(!keepsNoData && { calls: used.length > 0 ? used : [operationId(command)] }),
            resultingEvents: resultsOf(model, command),
            origins: originsOf(model, command),
            missing: missingInputs(model, command),
        };
    };

    return {
        id: `${id}/inside`,
        from: component,
        name,
        application: {
            services: applicationServices(
                model,
                component,
                commands.map((command) => ({
                    service: serviceWith(model, command.id),
                    operation: commandOperation(command),
                })),
            ),
            readModels: model.elements.filter(
                (e) => e.kind === "read_model" && componentShowing(model, e)?.id === component.id,
            ),
        },
        undecidedServices: servicesOf(model, component, "undecided_service"),
        domain: {
            ...(!keepsNoData && {
                aggregate: {
                    id: aggregate,
                    from: component,
                    name,
                    ...(fields && { fields }),
                    ...(onlyOne && { onlyOne }),
                    storageStyle,
                    impliedFields: impliedFieldsOf(model, id),
                    ...invariantsOf(model, id),
                    operations: commands
                        .filter((command) => operationsUsedBy(model, command.id).length === 0)
                        .map((command) => ({
                            id: operationId(command),
                            from: command,
                            name: command.label,
                            dictated: dictatedOn(model, { of: command.id }),
                            inputs: originsOf(model, command)?.inputs,
                            handsOver: resultsOf(model, command),
                        })),
                    ownOperations: operationsOf(model, id).map((o) => ownAggregateOperation(model, o)),
                },
                repository: {
                    id: `${id}/repository`,
                    from: component,
                    name: `${name} Repository`,
                    operations: REPOSITORY_OPERATIONS,
                    finders: findersOf(model, id).map((o) => ({
                        ...own(model, o),
                        result: implied(o, { id: aggregate, name }, o.returnsList),
                    })),
                },
            }),
            ...dictatedIn(model, component),
        },
    };
}

function insideOfPolicy(model: Model, policy: Element, designLevel: boolean): Inside {
    const { id, label: name } = policy;
    const issues = issuedBy(model, policy);
    const missing = missingInputs(model, policy);
    return {
        id: `${id}/inside`,
        from: policy,
        name,
        application: {
            services: applicationServices(
                model,
                policy,
                reactionsOf(model, policy).map(({ id: operation, event, reads, origins, unknown }) => ({
                    operation: {
                        id: operation,
                        from: policy,
                        name: reactionName(event),
                        dictated: dictatedOn(model, { of: id, on: event.id }),
                        input: event,
                        issues,
                        reads,
                        // Before there is a Component, an unknown one is no Gap.
                        issuedWith: { dictated: origins, unknown: designLevel ? unknown : [] },
                        missing: designLevel ? missing.filter((m) => m.carrier.id === event.id) : [],
                    },
                })),
            ),
            readModels: [],
        },
        undecidedServices: servicesOf(model, policy, "undecided_service"),
        domain: dictatedIn(model, policy),
    };
}

/**
 * The computed Application Service, then the dictated ones, each with those of the operations that name it. The
 * computed one has the rest, and is gone once a dictated one is there and nothing is left for it.
 */
function applicationServices(
    model: Model,
    from: Element,
    operations: { service?: string; operation: ServiceOperation }[],
): ApplicationService[] {
    const dictated = servicesOf(model, from, "application_service");
    const isDictated = (id: string | undefined) => dictated.some((s) => s.id === id);
    const rest = operations.filter((o) => !isDictated(o.service)).map((o) => o.operation);
    return [
        ...(rest.length > 0 || dictated.length === 0
            ? [{ id: `${from.id}/service`, from, name: `${from.label} Service`, operations: rest, ownOperations: [] }]
            : []),
        ...dictated.map((s) => ({
            ...s,
            operations: operations.filter((o) => o.service === s.id).map((o) => o.operation),
        })),
    ];
}

const servicesOf = (model: Model, owner: Element, kind: DddElement["kind"]): OtherService[] =>
    dddElementsOf(model, owner.id)
        .filter((d) => d.kind === kind)
        .map(({ id, name }) => ({ id, name, ownOperations: operationsOf(model, id).map((o) => own(model, o)) }));

const own = (model: Model, { id, name, finder, inputs, result }: DictatedOperation): OwnOperation => ({
    id,
    name,
    ...(finder && { finder }),
    ...(inputs && { inputs }),
    ...(result && { result }),
    dictated: dictatedOn(model, { of: id }),
});

/** What the operation returns without anybody saying it. */
const implied = (o: DictatedOperation, held: { id: string; name: string }, list?: true): Field => ({
    id: `${o.id}/result`,
    name: held.name,
    type: null,
    held,
    ...(list && { list }),
});

function ownAggregateOperation(model: Model, { commands, handsOver, ...o }: DictatedOperation): OwnAggregateOperation {
    const onlyUsedHere = (command: string) => operationsUsedBy(model, command).length === 1;
    const events = new Set([
        ...(handsOver ?? []),
        // Somebody has to hand them over, and there is only this one.
        ...model.elements
            .filter((e) => e.resultsFrom && commands?.includes(e.resultsFrom) && onlyUsedHere(e.resultsFrom))
            .map((e) => e.id),
    ]);
    return {
        ...own(model, o),
        usedBy: model.elements.filter((e) => commands?.includes(e.id)),
        handsOver: model.elements.filter((e) => events.has(e.id)),
    };
}

/** The Entities and Value Objects that belong to this Component, Policy or Read Model, with their Invariants and operations. */
export const dictatedElementsOf = (model: Model, owner: string): DictatedElement[] =>
    dddElementsOf(model, owner)
        .filter((d) => holdsData(d.kind))
        .map((d) => ({
            ...d,
            ...invariantsOf(model, d.id),
            ownOperations: operationsOf(model, d.id).map((o) => ({
                ...own(model, o),
                // It never changes, so its operations return a new one.
                ...(d.kind === "value_object" && !o.result && { result: implied(o, { id: d.id, name: d.name }) }),
            })),
        }));

/** The Invariants of an Entity or a Value Object, or, with the ID of a Component, of its aggregate. */
function invariantsOf(model: Model, of: string): { rules?: BusinessRule[] } {
    const { rules } = dictatedOn(model, { of });
    return rules ? { rules } : {};
}

const dictatedIn = (model: Model, owner: Element) => {
    const elements = dictatedElementsOf(model, owner.id);
    return {
        entities: elements.filter((d) => d.kind === "entity"),
        valueObjects: elements.filter((d) => d.kind === "value_object"),
        services: servicesOf(model, owner, "domain_service"),
        factories: dddElementsOf(model, owner.id)
            .filter((d) => d.kind === "factory")
            .map(
                ({ id, name, creates, inputs }): Factory => ({
                    id,
                    name,
                    creates: creates === owner.id ? aggregateId(owner.id) : creates!,
                    ...(inputs && { inputs }),
                    dictated: dictatedOn(model, { of: id }),
                }),
            ),
    };
};

/** The Domain Events that result from the Command. */
const resultsOf = (model: Model, command: Element) =>
    model.elements.filter((e) => e.kind === "domain_event" && e.resultsFrom === command.id);
