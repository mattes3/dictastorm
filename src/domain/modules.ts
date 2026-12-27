// The DDD Layer of a Model: what is inside each Component and Policy, as modules (ADR 0014). It is
// computed each time (ADR 0012), together with the DDD Elements that Modelers dictated, which `ddd.ts` owns. The
// Blueprint and the diagrams take it from here.

import { type BusinessRule, type Dictated, dictatedOn } from "./business-rules";
import { aggregateDetails, aggregateId, type DddElement, dddElementsOf } from "./ddd";
import type { Field } from "./fields";
import type { Element, Model } from "./model";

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
 * An operation of an Application Service. What is dictated on its Command is also at the operation of the
 * aggregate that was computed from the same Command.
 */
export interface ServiceOperation extends Operation {
    /** The Command it handles, or the Domain Event it reacts to. */
    input: Element;
    /** For a Command, unless its Component keeps no data: the IDs of the operations of the aggregate that it calls. */
    calls?: string[];
    /** For a Command: the Domain Events that result from it. */
    publishes?: Element[];
    /** For a Domain Event: the Commands that the Policy issues. */
    issues?: Element[];
}

export interface ApplicationService extends Computed {
    operations: ServiceOperation[];
}

/** An operation of an aggregate. It never gets the Command, only what the Command carries. */
export interface AggregateOperation extends Operation {
    /** Each input is a field of the Element `from`. Left out while nobody has described the Command's fields. */
    inputs?: { field: Field; from: Element }[];
    /** The Domain Events that it hands to the Application Service. */
    handsOver: Element[];
}

export interface Aggregate extends Computed {
    /** The dictated fields; left out while nobody has described them. */
    fields?: Field[];
    /** Its Invariants; left out while there are none. */
    rules?: BusinessRule[];
    operations: AggregateOperation[];
}

export interface Repository extends Computed {
    operations: readonly string[];
}

export interface Module extends Computed {
    /** The application part: how the module is called, and what it shows. */
    application: { services: ApplicationService[]; readModels: Element[] };
    /**
     * The domain part, with the dictated Entities and Value Objects and their Invariants. A Policy, or a Component of which Modelers say
     * so, keeps no data, so it has neither an aggregate nor a repository.
     */
    domain: {
        aggregate?: Aggregate;
        repository?: Repository;
        entities: DictatedElement[];
        valueObjects: DictatedElement[];
    };
}

/** A dictated Entity or Value Object with its Invariants, which are left out while there are none. */
export type DictatedElement = DddElement & { rules?: BusinessRule[] };

const REPOSITORY_OPERATIONS = ["Find by ID", "Add", "Remove"] as const;

/**
 * The modules of the Model: one per Component and one per Policy, in the order of its Elements. A
 * Model without Components has none, not even for its Policies: it isn't design-level yet.
 */
export function modulesOf(model: Model): Module[] {
    if (!model.elements.some((e) => e.kind === "component")) return [];
    return model.elements.flatMap((e) => moduleOf(model, e) ?? []);
}

/**
 * The module of a Component or a Policy; other Elements have none. A Policy has one in every Model,
 * because a Modeler can step inside it before there is a Component.
 */
export function moduleOf(model: Model, element: Element): Module | undefined {
    if (element.kind === "component") return moduleOfComponent(model, element);
    if (element.kind === "policy") return moduleOfPolicy(model, element);
    return undefined;
}

function moduleOfComponent(model: Model, component: Element): Module {
    const { id, label: name } = component;
    const commands = model.elements.filter((e) => e.kind === "command" && e.handledBy === id);
    const aggregate = aggregateId(id);
    const operationId = (command: Element) => `${aggregate}/${command.id}`;
    const { fields, keepsNoData } = aggregateDetails(model, id) ?? {};

    return {
        id: `${id}/module`,
        from: component,
        name,
        application: {
            services: [
                serviceOf(
                    component,
                    commands.map((command) => ({
                        id: `${command.id}/operation`,
                        from: command,
                        name: command.label,
                        input: command,
                        dictated: dictatedOn(model, { of: command.id }),
                        ...(!keepsNoData && { calls: [operationId(command)] }),
                        publishes: resultsOf(model, command),
                    })),
                ),
            ],
            readModels: model.elements.filter(
                (e) => e.kind === "read_model" && componentShowing(model, e)?.id === component.id,
            ),
        },
        domain: {
            ...(!keepsNoData && {
                aggregate: {
                    id: aggregate,
                    from: component,
                    name,
                    ...(fields && { fields }),
                    ...invariantsOf(model, id),
                    operations: commands.map((command) => ({
                        id: operationId(command),
                        from: command,
                        name: command.label,
                        dictated: dictatedOn(model, { of: command.id }),
                        ...(command.fields && { inputs: command.fields.map((field) => ({ field, from: command })) }),
                        handsOver: resultsOf(model, command),
                    })),
                },
                repository: {
                    id: `${id}/repository`,
                    from: component,
                    name: `${name} Repository`,
                    operations: REPOSITORY_OPERATIONS,
                },
            }),
            ...dictatedIn(model, component),
        },
    };
}

function moduleOfPolicy(model: Model, policy: Element): Module {
    const { id, label: name } = policy;
    const issues = model.elements.filter((e) => e.kind === "command" && isLinked(model, policy, e));
    const reactsTo = model.elements.filter((e) => e.kind === "domain_event" && isLinked(model, e, policy));
    return {
        id: `${id}/module`,
        from: policy,
        name,
        application: {
            services: [
                serviceOf(
                    policy,
                    reactsTo.map((event) => ({
                        id: `${id}/on-${event.id}`,
                        from: policy,
                        name: `On ${event.label}`,
                        dictated: dictatedOn(model, { of: id, on: event.id }),
                        input: event,
                        issues,
                    })),
                ),
            ],
            readModels: [],
        },
        domain: dictatedIn(model, policy),
    };
}

/** The Entities and Value Objects that belong to this Component, Policy or Read Model, with their Invariants. */
export const dictatedElementsOf = (model: Model, owner: string): DictatedElement[] =>
    dddElementsOf(model, owner).map((d) => ({ ...d, ...invariantsOf(model, d.id) }));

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
    };
};

const serviceOf = (from: Element, operations: ServiceOperation[]): ApplicationService => ({
    id: `${from.id}/service`,
    from,
    name: `${from.label} Service`,
    operations,
});

/** The Domain Events that result from the Command. */
const resultsOf = (model: Model, command: Element) =>
    model.elements.filter((e) => e.kind === "domain_event" && e.resultsFrom === command.id);

/**
 * The Component whose module has the Read Model: the first in the Model with a Domain Event that
 * updates it, so that a Read Model of several Components is in one module only.
 */
function componentShowing(model: Model, readModel: Element): Element | undefined {
    const producers = new Set(
        model.elements
            .filter((e) => e.kind === "domain_event" && isLinked(model, e, readModel))
            .map((event) => model.elements.find((c) => c.id === event.resultsFrom)?.handledBy),
    );
    return model.elements.find((e) => e.kind === "component" && producers.has(e.id));
}

const isLinked = (model: Model, from: Element, to: Element) =>
    model.links.some((l) => l.from === from.id && l.to === to.id);
