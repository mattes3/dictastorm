// The inside of a Component, Policy or System as a self-contained PlantUML class diagram (#67): its
// module from the DDD Layer, with its Commands on the left and its Domain Events on the right. The
// output depends only on the Model and the Statements, so the same input always gives the same text.

import { type Field, typeInWords } from "./fields";
import { type Gap, gapsShown } from "./gaps";
import { KIND_COLORS, oneLine, wrap } from "./generator";
import type { Element, ElementKind, Model } from "./model";
import { type Module, moduleOf, type ServiceOperation } from "./modules";
import { modelName } from "./references";

/** The kinds that a Modeler can step inside. */
export const KINDS_WITH_INSIDE: readonly ElementKind[] = ["component", "policy", "system"];
export const hasInside = (kind: ElementKind) => KINDS_WITH_INSIDE.includes(kind);

/** What the inside of an Element shows. */
interface Inside {
    /** The Event Storming Elements around the module, from left to right. */
    around: Element[];
    /** A System has none: nobody designs its inside here. */
    module?: Module;
    /** From and to: an Element, or the module's Application Service. */
    arrows: [from: Element | "service", to: Element | "service"][];
}

function insideOf(model: Model, element: Element): Inside {
    const module = moduleOf(model, element);
    if (!module) return insideOfSystem(model, element);
    const operations = module.application.services.flatMap((s) => s.operations);
    // A Policy's Commands are read from the Model, because it may issue them before it reacts to anything.
    const results =
        element.kind === "policy"
            ? model.elements.filter((e) => e.kind === "command" && isLinked(model, element, e))
            : operations.flatMap((o) => o.publishes ?? []);
    const inputs = operations.map((o) => o.input);
    const { readModels } = module.application;
    return {
        around: [...inputs, ...results, ...readModels],
        module,
        arrows: [
            ...inputs.map((input): Inside["arrows"][number] => [input, "service"]),
            ...results.map((result): Inside["arrows"][number] => ["service", result]),
            ...results.flatMap((event) =>
                readModels.filter((r) => isLinked(model, event, r)).map((r): Inside["arrows"][number] => [event, r]),
            ),
        ],
    };
}

/** Only what goes into the System and comes out of it. */
function insideOfSystem(model: Model, system: Element): Inside {
    const commands = model.elements.filter((e) => e.kind === "command" && e.handledBy === system.id);
    const arrows = commands.flatMap((command) =>
        model.elements
            .filter((e) => e.kind === "domain_event" && e.resultsFrom === command.id)
            .map((event): [Element, Element] => [command, event]),
    );
    return { around: [...commands, ...arrows.map(([, event]) => event)], arrows };
}

const isLinked = (model: Model, from: Element, to: Element) =>
    model.links.some((l) => l.from === from.id && l.to === to.id);

/** The Commands, Domain Events and Read Models that the inside of the Element shows. */
export const insideElements = (model: Model, element: Element): Element[] => insideOf(model, element).around;

/** The alias drawn inside the Element for each Element ID it shows: one each. */
export const insidePumlAliases = (model: Model, element: Element): Record<string, string[]> =>
    Object.fromEntries(insideElements(model, element).map((e, i) => [e.id, [aliasAt(i)]]));

/** Counted in this diagram only, so that a change elsewhere in the Model leaves its `.puml` as it is. */
const aliasAt = (index: number) => `e${index + 1}`;

export function generateInsidePuml(model: Model, element: Element, statements: string[]): string {
    const { around, module, arrows } = insideOf(model, element);
    const alias = (e: Element | "service") => (e === "service" ? e : aliasAt(around.indexOf(e)));
    return [
        "@startuml",
        ...statements.map((s) => `' ${oneLine(s)}`),
        ...STYLE,
        "",
        ...around.flatMap((e) => stickyBox(e, alias(e), gapsShown(model, e))),
        ...(module ? moduleLines(module) : []),
        "",
        ...(module?.domain.aggregate ? ["service ..> aggregate"] : []),
        ...(module?.domain.repository ? ["repository ..> aggregate"] : []),
        ...arrows.map(([from, to]) => `${alias(from)} --> ${alias(to)}`),
        "@enduml",
    ].join("\n");
}

const STYLE = [
    "left to right direction",
    "skinparam shadowing false",
    "skinparam defaultFontName Helvetica",
    "skinparam ArrowColor #444444",
    "skinparam ClassBorderColor #666666",
    "skinparam ClassAttributeIconSize 0",
    "skinparam ClassAttributeFontSize 12",
    "skinparam PackageBorderColor #888888",
    "skinparam nodesep 25",
    "skinparam ranksep 45",
    "hide circle",
    "hide empty members",
];

const [, COMPONENT_COLOR] = KIND_COLORS.component;
/** Lighter than the Component or Policy they belong to. */
const SERVICE_COLORS: Partial<Record<ElementKind, string>> = { component: "#FFF6CC", policy: "#EFE3FA" };
const REPOSITORY_COLOR = "#EEEEEE";

const STEREOTYPES: Partial<Record<ElementKind, string>> = {
    command: "Command",
    domain_event: "Domain Event",
    read_model: "Read Model",
};

/**
 * A Command, Domain Event or Read Model: where its original is, if that is in another Model, then its fields,
 * then what is undecided about it as a whole.
 */
function stickyBox(e: Element, alias: string, gaps: Gap[]): string[] {
    const fields = e.fields?.length === 0 ? [gray("carries no data")] : fieldLines(e.fields ?? [], gaps);
    const own = gaps.filter((g) => g.field === undefined).map((g) => red(g.reason));
    return box(alias, e.label, STEREOTYPES[e.kind]!, KIND_COLORS[e.kind][1], [originLines(e), fields, own]);
}

/** "↗ Order", for an original in the Model "Order"; "no longer in Order", in red, if it was removed there. */
function originLines({ original }: Element): string[] {
    if (!original) return [];
    const model = modelName(original.model, original.title);
    return original.removed ? lines(`no longer in ${model}`).map(red) : lines(`↗ ${model}`).map(gray);
}

/** The module as a package. All of it is computed, so its boxes have a dashed border. */
function moduleLines({ from, name, application, domain }: Module): string[] {
    const boxes = [
        ...application.services.flatMap((service) =>
            box(
                "service",
                service.name,
                "Application Service",
                `${SERVICE_COLORS[from.kind]};line.dashed`,
                service.operations.length > 0 ? service.operations.map(operationLines) : [[gray("no operations yet")]],
            ),
        ),
        ...(domain.aggregate
            ? box("aggregate", domain.aggregate.name, "Aggregate", `${COMPONENT_COLOR};line.dashed`, [
                  [gray("nothing dictated yet")],
              ])
            : []),
        ...(domain.repository
            ? box("repository", domain.repository.name, "Repository", `${REPOSITORY_COLOR};line.dashed`, [])
            : []),
    ];
    return [`package "${quoted(name)}" as module {`, ...boxes.map((line) => `  ${line}`), "}"];
}

/** A box of the module, as a change to it is found: by what it says, not by where it stands. */
export interface ModuleBox {
    /** Stays the same when anything is renamed. */
    id: string;
    alias: string;
    /** What the box says, each part under the ID of the Element it comes from. */
    says: Record<string, string>;
}

/** The boxes that `moduleLines` draws for the inside of the Element; a System has none. */
export function moduleBoxes(model: Model, element: Element): ModuleBox[] {
    const module = moduleOf(model, element);
    if (!module) return [];
    const { application, domain } = module;
    const named = (alias: string, { id, from, name }: { id: string; from: Element; name: string }): ModuleBox => ({
        id,
        alias,
        says: { [from.id]: name },
    });
    return [
        named("module", module),
        ...application.services.map((service) => {
            const box = named("service", service);
            for (const { input, name } of service.operations) box.says[input.id] = name;
            return box;
        }),
        ...(domain.aggregate ? [named("aggregate", domain.aggregate)] : []),
        ...(domain.repository ? [named("repository", domain.repository)] : []),
    ];
}

const operationLines = (operation: ServiceOperation): string[] => [
    ...wrapped(operation.name).map((line) => `<b>${line}</b>`),
    gray("steps not described"),
];

/**
 * A class with its sections. It starts with a separator, because PlantUML would otherwise move the
 * lines with parentheses to the end of the box, as methods.
 */
function box(alias: string, name: string, stereotype: string, look: string, sections: string[][]): string[] {
    const head = `class "${quoted(name)}" as ${alias} <<${stereotype}>> ${look}`;
    const filled = sections.filter((lines) => lines.length > 0);
    if (filled.length === 0) return [head];
    return [`${head} {`, ...filled.flatMap((lines) => ["--", ...lines]), "}"];
}

const INDENT = "<U+00A0>".repeat(4);

/** One field after the other, those of a group indented below it; what is undecided is red. */
function fieldLines(fields: Field[], gaps: Gap[], indent = ""): string[] {
    return fields.flatMap((field) => {
        const gap = gaps.find((g) => g.field === field.id);
        const name = `${field.name}${field.optional ? " (optional)" : ""}:`;
        const type = typeInWords(field, gap);
        const own = gap ? wrapped(name) : wrapped(`${name} ${type}`);
        if (gap) own[own.length - 1] += ` ${red(type)}`;
        return [
            ...own.map((line, i) => `${indent}${i > 0 ? INDENT : ""}${line}`),
            ...fieldLines(field.fields ?? [], gaps, `${indent}${INDENT}`),
        ];
    });
}

const red = (text: string) => `<color:#B00020>${escaped(text)}</color>`;
const gray = (text: string) => `<color:#777777>${escaped(text)}</color>`;

const LINE_LENGTH = 44;
const lines = (text: string): string[] => wrap(oneLine(text), LINE_LENGTH);

/** A dictated text in lines short enough for a box. */
const wrapped = (text: string): string[] => lines(text).map((line) => escaped(line));

/**
 * A dictated text as the name of a box or package. Its characters are escaped as entities, because a
 * class name that ends with `<…>` would be read as a generic type.
 */
const quoted = (text: string): string =>
    lines(text)
        .map((line) => escaped(line, (character) => `&#${character.codePointAt(0)};`))
        .join("\\n");

/**
 * The text without anything PlantUML would read as markup, a separator, a directive, a comment or the
 * end of the box. Inside a box the text stands on lines of its own, not in quotes as on a sticky.
 */
const escaped = (text: string, encode = unicodeEscape): string =>
    text.replace(/[^\p{L}\p{M}\p{N}\s(),.:;?/_'’…–—§€+-]|[-_./]{2,}|\/'|^['+-]|^[._/]/gu, (found) =>
        [...found].map(encode).join(""),
    );

function unicodeEscape(character: string): string {
    return `<U+${character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`;
}
