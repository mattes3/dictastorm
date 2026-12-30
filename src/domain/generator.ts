// Turns the whole Model into a self-contained PlantUML document (SPEC §7, ADR 0001).
// The output depends only on the Model and the Statements, so the same input
// always gives the same text.

import { knownOnce } from "./actors";
import type { BoundedContext } from "./bounded-contexts";
import { shownFields } from "./ddd";
import { countFields, type Field } from "./fields";
import { fileSlug } from "./file-name";
import { type Element, type ElementKind, isHandler, type Link, type Model } from "./model";
import { modelName, placeOfOriginal, whyWithheld } from "./references";
import { componentGroups } from "./responsibility";
import { commandsElsewhere } from "./whole-components";

/** PlantUML stereotype and sticky-note color per Element kind (GLOSSARY.md). */
export const KIND_COLORS: Record<ElementKind, readonly [stereotype: string, color: string]> = {
    domain_event: ["event", "#FFB66C"],
    command: ["command", "#A7C7E7"],
    actor: ["actor", "#FFF59D"],
    policy: ["policy", "#D7B8F3"],
    read_model: ["readmodel", "#B5E3A1"],
    system: ["system", "#FADADD"],
    component: ["component", "#FFE066"],
    hot_spot: ["hotspot", "#E0218A"],
};

const FONT_SIZE: Record<ElementKind, number> = {
    domain_event: 13,
    command: 13,
    actor: 12,
    policy: 13,
    read_model: 13,
    system: 16,
    component: 16,
    hot_spot: 12,
};

/**
 * Sticky size per Element kind: a System, a Component and a Policy are wider than high, all others
 * square, as on an event storming wall. PlantUML can fix a width but not a height, so a
 * label is wrapped here and padded with blank lines to `lines` lines; only a label too
 * long for that grows. A smaller font needs more lines for the same height.
 */
export const SHAPE: Record<ElementKind, { width: number; lines: number }> = {
    domain_event: { width: 96, lines: 6 },
    command: { width: 96, lines: 6 },
    actor: { width: 96, lines: 6 }, // its icon line is as high as three text lines
    policy: { width: 200, lines: 3 },
    read_model: { width: 96, lines: 6 },
    system: { width: 200, lines: 3 },
    component: { width: 200, lines: 3 },
    hot_spot: { width: 96, lines: 7 },
};

/** The person icon on an Actor sticky, above the name: built into PlantUML (OpenIconic). */
export const ACTOR_ICON = "<size:36><&person></size>";

/**
 * Average Helvetica character width as a share of the font size, as measured in rendered
 * labels. A line that still comes out too wide is wrapped again by PlantUML (MaximumWidth).
 */
const CHAR_WIDTH = 0.55;

const STYLE = [
    "skinparam shadowing false",
    "skinparam defaultTextAlignment center",
    "skinparam defaultFontName Helvetica",
    "skinparam ArrowColor #444444",
    "skinparam rectangle {",
    "  BorderColor #666666",
    "  FontColor #222222",
    "}",
    ...(Object.keys(KIND_COLORS) as ElementKind[]).flatMap((kind) => {
        const [stereotype, color] = KIND_COLORS[kind];
        return [
            `skinparam rectangle<<${stereotype}>> {`,
            `  BackgroundColor ${color}`,
            `  FontSize ${FONT_SIZE[kind]}`,
            ...(kind === "hot_spot" ? ["  FontColor #FFFFFF", "  BorderColor #A0105F"] : []),
            "}",
        ];
    }),
    "skinparam rectangle<<box>> {",
    "  BackgroundColor transparent",
    "  BorderColor #888888",
    "  BorderStyle dashed",
    "  FontSize 14",
    "  FontStyle bold",
    "}",
    "hide stereotype",
    "<style>",
    ...(Object.keys(SHAPE) as ElementKind[]).flatMap((kind) => {
        const { width } = SHAPE[kind];
        return [`.${KIND_COLORS[kind][0]} {`, `  MinimumWidth ${width}`, `  MaximumWidth ${width}`, "}"];
    }),
    "</style>",
];

type Area = "triggers" | "process" | "outcomes";

interface Node {
    alias: string;
    element: Element;
    area: Area;
    /** Another Bounded Context, shown as a System: it is computed, and no Element of the Model (ADR 0027). */
    computed?: true;
}

/**
 * The aliases drawn in the Time-based View for each Element ID, in drawing order: one for most
 * Elements, one per copy of an Actor, a System or a Component.
 */
export function pumlAliases(model: Model): Record<string, string[]> {
    return aliasesOf(timeLayout(model).nodes.filter((n) => !n.computed));
}

/** What the Time-based View draws: the Model's Elements, and the Systems that other Bounded Contexts are. */
export const timeElements = (model: Model): Element[] => [...new Set(timeLayout(model).nodes.map((n) => n.element))];

/** The aliases drawn in the Responsibility-based View for each Element ID it shows: one each. */
export function responsibilityPumlAliases(model: Model): Record<string, string[]> {
    const alias = aliasOfElement(model);
    const drawn = componentGroups(model).flatMap(({ component, commands }) => [
        component,
        ...commands.flatMap(({ command, events }) => [command, ...events]),
    ]);
    return aliasesOf(drawn.map((element) => ({ alias: alias(element), element })));
}

function aliasesOf(nodes: { alias: string; element: Element }[]): Record<string, string[]> {
    const aliases: Record<string, string[]> = {};
    for (const { alias, element } of nodes) aliases[element.id] = [...(aliases[element.id] ?? []), alias];
    return aliases;
}

/** The alias of an Element drawn once, or the first part of its copies' aliases: `e` and its place in the Model. */
function aliasOfElement(model: Model): (e: Element) => string {
    const index = new Map(model.elements.map((e, i) => [e.id, i]));
    return (e) => `e${index.get(e.id)! + 1}`;
}

/** What the Time-based View draws, and where: its nodes, their copies and areas, and where each Link goes. */
function timeLayout(model: Model) {
    const elements = model.elements;
    const alias = aliasOfElement(model);
    const byId = new Map(elements.map((e) => [e.id, e]));

    const nodes: Node[] = [];
    // A Component is drawn like a System: once per Command that goes to it.
    /** System or Component copy alias per Command ID. */
    const systemCopyFor = new Map<string, string>();
    /** The first drawn node per System or Component ID, for attaching Hot Spots. */
    const firstSystemNode = new Map<string, string>();
    /** Actor copy alias per Actor ID and Command ID. */
    const actorCopyFor = new Map<string, string>();
    const actorKey = (actorId: string, commandId: string) => `${actorId}\u0000${commandId}`;
    /** All drawn nodes per Actor ID, in order. */
    const actorNodes = new Map<string, string[]>();

    /** The alias of the copy that a Domain Event from another Bounded Context follows, per Domain Event ID. */
    const systemBefore = new Map<string, string>();
    /**
     * Draws the Bounded Context as a System of its own for this Command or Domain Event, and gives its alias. A
     * dictated System of that name is the same one, so then it is a copy of that.
     */
    const drawContext = ({ number, name }: BoundedContext, beside: Element, area: Area): string => {
        const dictated = elements.find((e) => e.boundedContext?.number === number);
        const copy = `${dictated ? alias(dictated) : `bc${number}`}_${alias(beside)}`;
        if (dictated && !firstSystemNode.has(dictated.id)) firstSystemNode.set(dictated.id, copy);
        const system: Element = dictated ?? {
            id: `bounded-context/${number}`,
            kind: "system",
            label: name,
            role: null,
        };
        nodes.push({ alias: copy, element: system, area, ...(!dictated && { computed: true }) });
        return copy;
    };

    for (const e of elements) {
        if (isHandler(e.kind) || e.kind === "actor") continue;
        const from = e.original?.boundedContext;
        if (e.kind === "domain_event" && from) {
            // The System stands before a Domain Event whose Command isn't shown, in the Triggers box if that is there.
            if (!elements.some((c) => c.kind === "command" && resultsFromShown(e, c))) {
                systemBefore.set(e.id, drawContext(from, e, e.role === "trigger" ? "triggers" : "process"));
            }
        }
        if (e.kind === "command") {
            // An Actor is drawn once per Command they issue, right before it, as on a real
            // event storming wall: each decision gets its own sticky.
            for (const l of model.links) {
                const actor = byId.get(l.from);
                if (l.to !== e.id || actor?.kind !== "actor") continue;
                const copy = `${alias(actor)}_${alias(e)}`;
                actorCopyFor.set(actorKey(actor.id, e.id), copy);
                actorNodes.set(actor.id, [...(actorNodes.get(actor.id) ?? []), copy]);
                // Only the copy issuing a Trigger Command is part of the Trigger.
                const area = actor.role === "trigger" && e.role === "trigger" ? "triggers" : "process";
                nodes.push({ alias: copy, element: actor, area });
            }
        }
        nodes.push({ alias: alias(e), element: e, area: areaOf(e) });
        if (e.kind === "command" && e.handledBy && byId.has(e.handledBy)) {
            const handler = byId.get(e.handledBy)!;
            const copy = `${alias(handler)}_${alias(e)}`;
            systemCopyFor.set(e.id, copy);
            if (!firstSystemNode.has(handler.id)) firstSystemNode.set(handler.id, copy);
            // The copy for an Outcome Command goes in the Outcomes box; all others in the process area.
            nodes.push({ alias: copy, element: handler, area: e.role === "outcome" ? "outcomes" : "process" });
        } else if (e.kind === "command" && from) {
            systemCopyFor.set(e.id, drawContext(from, e, e.role === "outcome" ? "outcomes" : "process"));
        }
    }
    for (const e of elements) {
        if (isHandler(e.kind) && !firstSystemNode.has(e.id)) {
            firstSystemNode.set(e.id, alias(e));
            nodes.push({ alias: alias(e), element: e, area: "process" });
        }
        if (e.kind === "actor" && !actorNodes.has(e.id)) {
            actorNodes.set(e.id, [alias(e)]);
            nodes.push({ alias: alias(e), element: e, area: "process" });
        }
    }
    /** The Actor node each Read Model → Actor Link points to, by Link. */
    const readModelTarget = new Map<Link, string>();
    for (const l of model.links) {
        const from = byId.get(l.from);
        const actor = byId.get(l.to);
        if (!from || actor?.kind !== "actor") continue;
        const named = l.command ? actorCopyFor.get(actorKey(actor.id, l.command)) : undefined;
        const drawn = actorNodes.get(actor.id)!;
        if (named) {
            readModelTarget.set(l, named);
        } else if (drawn.length === 1) {
            readModelTarget.set(l, drawn[0]!);
        } else {
            // Unknown which decision the information is for: the Actor gets a sticky of their
            // own after it, issuing nothing yet, instead of arrows to every decision.
            const own = `${alias(actor)}_${alias(from)}`;
            if (!nodes.some((n) => n.alias === own)) nodes.push({ alias: own, element: actor, area: "process" });
            readModelTarget.set(l, own);
        }
    }

    // A Read Model that nothing leads to and that only the Trigger decision is based on
    // (e.g. the Menu read before ordering) is part of the Trigger, not a process step.
    const areaOfNode = new Map(nodes.map((n) => [n.alias, n.area]));
    for (const n of nodes) {
        const e = n.element;
        if (e.kind !== "read_model" || n.area !== "process") continue;
        if (model.links.some((l) => l.to === e.id)) continue;
        const targets = [...readModelTarget].filter(([l]) => l.from === e.id).map(([, target]) => target);
        if (targets.length > 0 && targets.every((t) => areaOfNode.get(t) === "triggers")) n.area = "triggers";
    }

    return {
        alias,
        byId,
        nodes,
        systemCopyFor,
        systemBefore,
        firstSystemNode,
        actorCopyFor,
        actorKey,
        actorNodes,
        readModelTarget,
    };
}

export function generatePuml(model: Model, statements: string[]): string {
    const elements = model.elements;
    const {
        alias,
        byId,
        nodes,
        systemCopyFor,
        systemBefore,
        firstSystemNode,
        actorCopyFor,
        actorKey,
        actorNodes,
        readModelTarget,
    } = timeLayout(model);

    const out: string[] = ["@startuml"];
    for (const s of statements) out.push(`' ${oneLine(s)}`);
    out.push("left to right direction");
    if (model.title) out.push(`title ${oneLine(model.title)}`);
    out.push(...STYLE, "");

    const inArea = (area: Area) => nodes.filter((n) => n.area === area);
    const triggers = inArea("triggers");
    if (triggers.length > 0) {
        out.push('rectangle "Triggers" <<box>> as box_triggers {');
        for (const n of triggers) out.push(`  ${nodeLine(n, model)}`);
        out.push("}");
    }
    for (const n of inArea("process")) out.push(nodeLine(n, model));
    const outcomes = inArea("outcomes");
    if (outcomes.length > 0) {
        out.push('rectangle "Outcomes" <<box>> as box_outcomes {');
        for (const n of outcomes) out.push(`  ${nodeLine(n, model)}`);
        out.push("}");
    }

    out.push("");
    const arrows = new Set<string>();
    const arrow = (from: string, to: string) => arrows.add(`${from} --> ${to}`);
    for (const e of elements) {
        if (e.kind !== "command") continue;
        const copy = systemCopyFor.get(e.id);
        if (!copy) continue;
        arrow(alias(e), copy);
        for (const ev of elements) {
            if (ev.kind === "domain_event" && resultsFromShown(ev, e)) arrow(copy, alias(ev));
        }
    }
    for (const [event, copy] of systemBefore) arrow(copy, alias(byId.get(event)!));
    for (const l of model.links) {
        const from = byId.get(l.from);
        const to = byId.get(l.to);
        if (!from || !to) continue;
        if (from.kind === "actor") {
            arrow(actorCopyFor.get(actorKey(from.id, to.id)) ?? alias(from), alias(to));
        } else if (to.kind === "actor") {
            arrow(alias(from), readModelTarget.get(l)!);
        } else {
            arrow(alias(from), alias(to));
        }
    }
    out.push(...arrows);
    for (const e of elements) {
        if (e.kind !== "hot_spot" || !e.attachedTo) continue;
        const target = byId.get(e.attachedTo);
        if (!target) continue;
        const targetAlias = isHandler(target.kind)
            ? firstSystemNode.get(target.id)!
            : target.kind === "actor"
              ? actorNodes.get(target.id)![0]!
              : alias(target);
        out.push(`${alias(e)} .. ${targetAlias}`);
    }

    out.push("@enduml");
    return out.join("\n");
}

/**
 * The Responsibility-based View as a self-contained PlantUML document (SPEC §6.8): each Component once,
 * in a box of its own, with its Commands left of it and the Domain Events resulting from
 * each right of it. Systems and all other kinds are left out.
 */
export function generateResponsibilityPuml(model: Model, statements: string[]): string {
    const alias = aliasOfElement(model);
    const node = (e: Element) => `rectangle "${shaped(e, model)}" <<${KIND_COLORS[e.kind][0]}>> as ${alias(e)}`;

    const out: string[] = ["@startuml"];
    for (const s of statements) out.push(`' ${oneLine(s)}`);
    out.push("left to right direction");
    if (model.title) out.push(`title ${oneLine(model.title)}`);
    out.push(...STYLE, "");

    const groups = componentGroups(model);
    if (groups.length === 0)
        out.push(
            'label "The Time-based View has no Components yet. Add Components there first, e.g. by dictating “the shopping cart is a component”."',
        );
    const arrows: string[] = [];
    // With left to right direction, PlantUML stacks what is declared later higher up, so
    // everything is declared in reverse to read in Model order from top to bottom.
    for (const { component, commands } of [...groups].reverse()) {
        const rows = [...commands].reverse();
        out.push(`rectangle " " <<box>> as box_${alias(component)} {`);
        for (const { command } of rows) out.push(`  ${node(command)}`);
        out.push(`  ${node(component)}`);
        for (const { command, events } of rows) {
            arrows.push(`${alias(command)} --> ${alias(component)}`);
            for (const ev of [...events].reverse()) {
                out.push(`  ${node(ev)}`);
                arrows.push(`${alias(component)} --> ${alias(ev)}`);
            }
        }
        out.push("}");
    }
    out.push("", ...arrows, "@enduml");
    return out.join("\n");
}

/** Whether the Domain Event results from the Command, here or, if both are from the same other Bounded Context, there. */
const resultsFromShown = (event: Element, command: Element): boolean =>
    event.resultsFrom === command.id ||
    (event.original?.resultsFrom !== undefined &&
        event.original.model === command.original?.model &&
        event.original.resultsFrom === command.original.element);

function areaOf(e: Element): Area {
    if (e.role === "trigger") return "triggers";
    if (e.role === "outcome") return "outcomes";
    return "process";
}

function nodeLine(n: Node, model: Model): string {
    const [stereotype] = KIND_COLORS[n.element.kind];
    return `rectangle "${shaped(n.element, model)}" <<${stereotype}>> as ${n.alias}`;
}

/**
 * The label wrapped to its sticky's width and centered in its fixed number of lines. That a Domain Event is private,
 * or where its original is, if that is in another Model, stands right below it. The count of the fields, or of the
 * Commands that other Models add to a Component, if there are any, takes the lowest of these lines.
 */
function shaped(e: Element, model: Model): string {
    const { width, lines } = SHAPE[e.kind];
    const wrapped = wrap(label(e.label), Math.floor(width / (FONT_SIZE[e.kind] * CHAR_WIDTH)));
    if (e.kind === "actor") wrapped.unshift(ACTOR_ICON);
    if (e.private) wrapped.push(small(wordsIn(model.fieldsLanguage).private));
    wrapped.push(...originLines(e, model.fieldsLanguage));
    const count = [...fieldCount(e, model), ...commandCount(e, model)];
    const blank = Math.max(0, lines - count.length - wrapped.length);
    const above = Math.floor(blank / 2);
    return [...Array(above).fill(""), ...wrapped, ...Array(blank - above).fill(""), ...count].join("\\n");
}

/** The words below a label, per dictation language; any other language gets the English ones. */
const WORDS = {
    en: {
        field: "field",
        fields: "fields",
        undecided: "undecided",
        noLongerIn: "no longer in",
        private: "private",
        privateIn: "private in",
        otherContext: "in another Bounded Context",
        describedTwice: "described twice",
        commandElsewhere: "Command in another Model",
        commandsElsewhere: "Commands in other Models",
    },
    de: {
        field: "Feld",
        fields: "Felder",
        undecided: "offen",
        noLongerIn: "nicht mehr in",
        private: "privat",
        privateIn: "privat in",
        otherContext: "in anderem Bounded Context",
        describedTwice: "doppelt beschrieben",
        commandElsewhere: "Command in einem anderen Model",
        commandsElsewhere: "Commands in anderen Models",
    },
};
const wordsIn = (language: string | undefined) => (language === "de" ? WORDS.de : WORDS.en);

/** What is undecided or gone. */
export const RED = "#B00020";

/** The font size of what a sticky says below its label. */
const SMALL = 10;
const small = (line: string) => `<size:${SMALL}>${line}</size>`;
/** How many characters of that size fit into a line. */
const perLineOf = (kind: ElementKind) => Math.floor(SHAPE[kind].width / (SMALL * CHAR_WIDTH));

/**
 * "↗ Order", for an Element with its original in the Model "Order"; "↗ Purchasing: Order", if that Model has another
 * Bounded Context; "no longer in Order", in red, if it was removed there, or "private in Order" if it is private. A
 * Component also says in red that its original is in another Bounded Context, or that it is described twice, as a
 * Command does. No line for any other Element without a reference.
 */
function originLines({ kind, original, alsoDescribedIn }: Element, language: string | undefined): string[] {
    const words = wordsIn(language);
    const inRed = (text: string) => wrap(text, perLine).map((line) => small(`<color:${RED}>${line}</color>`));
    const perLine = perLineOf(kind);
    if (alsoDescribedIn) return inRed(words.describedTwice);
    if (!original) return [];
    const reason = whyWithheld(original);
    if (!reason) return wrap(`↗ ${label(placeOfOriginal(original))}`, perLine).map(small);
    if (reason === "original in another Bounded Context") return inRed(words.otherContext);
    const model = label(modelName(original.model, original.title));
    return inRed(`${reason === "original removed" ? words.noLongerIn : words.privateIn} ${model}`);
}

/** What the whole Room knows about the Actor. A field with two different types is undecided. */
const knownForCount = (model: Model, actor: Element): Field[] =>
    knownOnce(model, actor).map(({ field, disputed }) =>
        disputed ? { id: field.id, name: field.name, type: null } : field,
    );

/** "5 fields, 2 undecided", with both Layers taken together, in lines short enough for a sticky; no line for an Element without fields. */
function fieldCount(e: Element, model: Model): string[] {
    const { all, undecided } = countFields(
        e.kind === "actor" ? knownForCount(model, e) : (shownFields(model, e) ?? []),
    );
    if (all === 0) return [];
    const words = wordsIn(model.fieldsLanguage);
    const fields = `${all} ${all === 1 ? words.field : words.fields}`;
    const lines = undecided === 0 ? [fields] : [`${fields},`, `${undecided} ${words.undecided}`];
    return lines.map(small);
}

/** "+3 Commands in other Models", for a Component whose inside shows more Commands than this Model; else no line. */
function commandCount(e: Element, model: Model): string[] {
    const count = commandsElsewhere(model, e);
    if (count === 0) return [];
    const words = wordsIn(model.fieldsLanguage);
    const text = `+${count} ${count === 1 ? words.commandElsewhere : words.commandsElsewhere}`;
    return wrap(text, perLineOf(e.kind)).map(small);
}

/** Greedy word wrap; a word longer than a line keeps a line of its own. */
export function wrap(text: string, perLine: number): string[] {
    const lines: string[] = [];
    for (const word of text.split(" ")) {
        const last = lines.length - 1;
        if (last >= 0 && lines[last]!.length + 1 + word.length <= perLine) lines[last] += ` ${word}`;
        else lines.push(word);
    }
    return lines;
}

function label(text: string): string {
    return oneLine(text).replace(/"/g, "'");
}

export function oneLine(text: string): string {
    return text.replace(/\s*[\r\n]+\s*/g, " ").trim();
}

/** File name for the download, from the Title and, for a view other than the Time-based View, the view (SPEC §6.7). */
export function pumlFileName(title: string | null, view?: string): string {
    return `${fileSlug(title)}${view ? `-${view}` : ""}.puml`;
}
