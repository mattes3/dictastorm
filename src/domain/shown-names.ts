// Every name that the page shows of a Model, in its diagrams and in the field panel, by kind. A Script collects them for
// each state of a Model (`script.ts`). Which names there are, computed ones among them, comes from the modules that the
// generators and the field panel take them from, so a name is never made up here.

import { knownFields } from "./actors";
import type { Dictated } from "./business-rules";
import { entityHeld, shownFields, shownLookup } from "./ddd";
import type { DddKind } from "./ddd-kinds";
import { allFields, type Field } from "./fields";
import { shownInside } from "./inside";
import type { Aggregate, DictatedElement, OtherService, OwnOperation, ServiceOperation } from "./insides";
import { type MissingInputs, missingInputs } from "./lookup-inputs";
import type { Element, ElementKind, Model } from "./model";
import { type KnownOrigin, originsOf, returnedNames } from "./origins";
import { projectionsOf } from "./read-models";
import { diagramsOf, drawnElements, elementsWithInside } from "./views";
import { reactionName } from "./words";

/** The kinds that names are listed by. A Hot Spot is a sentence, not a name. */
export type NameKind =
    | Exclude<ElementKind, "hot_spot">
    | DddKind
    | "title"
    | "field"
    /** What an ID identifies, in words: the "Courier" of "ID of Courier". */
    | "identified"
    /** An allowed value of a choice. */
    | "choice_value"
    | "repository"
    | "operation"
    | "finder"
    | "rejection"
    | "module"
    | "bounded_context";

export interface ShownName {
    kind: NameKind;
    name: string;
}

const named = (kind: NameKind, name: string | null | undefined): ShownName[] => (name ? [{ kind, name }] : []);

/**
 * The names that the page shows of the Model, whose references are resolved, also the same one several times. Business
 * Rules, steps and Hot Spots are sentences, so they are left out. So is the Platform Layer, which the page never shows.
 */
export const shownNames = (model: Model): ShownName[] => [
    ...named("title", model.title),
    ...diagramsOf(model).flatMap((diagram) => drawnElements(model, diagram).flatMap(ofElement)),
    ...model.elements.flatMap((e) => ofData(model, e)),
    ...elementsWithInside(model).flatMap((e) => ofInside(model, e)),
];

/** The name of the Element and of its Module, and where it is described if that is another Model. */
const ofElement = ({ kind, label, moduleName, original, alsoDescribedIn = [] }: Element): ShownName[] => [
    ...(kind === "hot_spot" ? [] : named(kind, label)),
    ...named("module", moduleName),
    ...named("title", original?.title),
    ...named("bounded_context", original?.boundedContext?.name),
    ...alsoDescribedIn.flatMap(({ title }) => named("title", title)),
];

/** The fields at every depth, with what their types name, what they hold and refer to, and where that is. */
const ofFields = (model: Model, fields: Field[] | undefined): ShownName[] =>
    allFields(fields ?? []).flatMap((field) => [
        ...named("field", field.name),
        ...named("identified", field.identifies),
        ...(field.allowedValues ?? []).flatMap((value) => named("choice_value", value)),
        ...named(entityHeld(model, field) ? "entity" : "value_object", field.held?.name),
        ...named("title", field.refersTo?.title),
        ...named("component", field.refersTo?.target?.component.name),
        ...(field.refersTo?.target?.kind === "entity" ? named("entity", field.refersTo.target.name) : []),
    ]);

/** What the sticky, the field panel and the inside of a Component say about the data of the Element. */
function ofData(model: Model, e: Element): ShownName[] {
    const known = e.kind === "actor" ? knownFields(model, e) : [];
    const origins = originsOf(model, e);
    return [
        ...ofFields(model, e.kind === "actor" ? known.map((k) => k.field) : shownFields(model, e)),
        ...known.flatMap((k) => named("title", k.saidIn?.title)),
        ...(e.kind === "read_model" ? ofFields(model, shownLookup(model, e)?.inputs) : []),
        ...projectionsOf(model, e).flatMap(({ event, reads, origins }) => [
            ...named("operation", reactionName(event)),
            ...ofSources(model, reads, origins),
        ]),
        ...ofMissing(model, missingInputs(model, e)),
        ...(origins
            ? [
                  ...returnedNames(origins).flatMap((name) => named("field", name)),
                  ...ofFields(model, shownFields(model, { fields: origins.returnsUnstored })),
                  ...ofSources(model, origins.reads, origins.dictated),
              ]
            : []),
    ];
}

/** Where something takes its fields from. In a Component of several Models, that may be an Element of another one. */
const ofSources = (model: Model, reads: Element[], origins: KnownOrigin[]): ShownName[] => [
    ...[...reads, ...origins.map((o) => o.from)].flatMap(ofElement),
    ...ofFields(
        model,
        origins.flatMap((o) => (o.fromField ? [o.field, o.fromField] : [o.field])),
    ),
];

const ofMissing = (model: Model, missing: MissingInputs[]): ShownName[] =>
    missing.flatMap(({ readModel, inputs }) => [...ofElement(readModel), ...ofFields(model, inputs)]);

/** What stands inside the Component or Policy, also of the other Models that describe the Component. */
function ofInside(model: Model, element: Element): ShownName[] {
    const { model: its, around, inside } = shownInside(model, element);
    const { places = [], shownIn } = element.whole ?? {};
    const ofRules = ({ rules = [], rejections = [] }: Dictated): ShownName[] =>
        [...rejections, ...rules.map((r) => r.rejection)].flatMap((name) => named("rejection", name));
    /** A result that nobody has dictated has the name of what it holds. */
    const ofResult = (result: Field | undefined) => (result && result.held?.name !== result.name ? [result] : []);
    const ofOwn = ({ name, finder, inputs = [], result, dictated }: OwnOperation): ShownName[] => [
        ...named(finder ? "finder" : "operation", name),
        ...ofFields(its, [...inputs, ...ofResult(result)]),
        ...ofRules(dictated),
    ];
    /** The operation of a Command has its name, and that is there already. */
    const ofComputed = ({ name, input, reads = [], issuedWith, missing, dictated }: ServiceOperation): ShownName[] => [
        ...(input.kind === "command" ? [] : named("operation", name)),
        ...ofSources(its, reads, issuedWith?.dictated ?? []),
        ...ofMissing(its, missing),
        ...ofRules(dictated),
    ];
    const ofService =
        (kind: DddKind) =>
        ({ name, ownOperations }: OtherService): ShownName[] => [...named(kind, name), ...ownOperations.flatMap(ofOwn)];
    const ofDescribed = ({ fields, rules, ownOperations }: Aggregate | DictatedElement): ShownName[] => [
        ...ofFields(its, fields && shownFields(its, { fields })),
        ...ofRules({ rules }),
        ...ownOperations.flatMap(ofOwn),
    ];
    return [
        ...around.flatMap((e) => [...ofElement(e), ...ofData(its, e)]),
        ...places.filter((p) => p.model !== shownIn?.model).flatMap((p) => named("title", p.title)),
        ...(inside
            ? [
                  ...inside.application.services.flatMap((service) => [
                      ...ofService("application_service")(service),
                      ...service.operations.flatMap(ofComputed),
                  ]),
                  ...inside.undecidedServices.flatMap(ofService("undecided_service")),
                  // The aggregate has the name of its Component.
                  ...(inside.domain.aggregate ? ofDescribed(inside.domain.aggregate) : []),
                  ...[...inside.domain.entities, ...inside.domain.valueObjects].flatMap((d) => [
                      ...named(d.kind, d.name),
                      ...ofDescribed(d),
                  ]),
                  ...inside.domain.services.flatMap(ofService("domain_service")),
                  ...inside.domain.factories.flatMap(({ name, inputs, dictated }) => [
                      ...named("factory", name),
                      ...ofFields(its, inputs),
                      ...ofRules(dictated),
                  ]),
                  ...named("repository", inside.domain.repository?.name),
                  ...(inside.domain.repository?.finders ?? []).flatMap(ofOwn),
              ]
            : []),
    ];
}
