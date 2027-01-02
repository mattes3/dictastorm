// The Script: Models of a Room as one Markdown text to read, with every name that ever occurred in them and their
// processed Statements and Agent Questions. Whoever transcribes a video of the modeling takes the spelling from it. The same Models give
// the same text. Also what a Modeler can choose from. The choice is never stored.

import { None, type Option, Some } from "ts-results-es";
import { fileSlug } from "./file-name";
import { oneLine } from "./generator";
import type { Model } from "./model";
import { modelName, resolveReferences } from "./references";
import type { ModelWithCounts, ModelWithStatements } from "./repositories";
import { inWallOrder, type Wall } from "./room";
import { type NameKind, type ShownName, shownNames } from "./shown-names";
import { isProcessed, type ListedEntry, listedIn, processedOf } from "./state";

/** What each kind of name is called in the Script, in this order. */
const HEADINGS: Record<NameKind | "modeler", string> = {
    title: "Titles",
    modeler: "Modelers",
    actor: "Actors",
    command: "Commands",
    domain_event: "Domain Events",
    policy: "Policies",
    read_model: "Read Models",
    system: "Systems",
    component: "Components",
    field: "Fields",
    identified: "Identified by an ID",
    choice_value: "Values of a choice",
    entity: "Entities",
    value_object: "Value Objects",
    application_service: "Application Services",
    domain_service: "Domain Services",
    undecided_service: "Services",
    factory: "Factories",
    repository: "Repositories",
    operation: "Operations",
    finder: "Finders",
    rejection: "Rejections",
    module: "Modules",
    bounded_context: "Bounded Contexts",
};

const ABOUT =
    "This file was exported from Dictastorm. It contains Models of a business process and the Statements that people " +
    "dictated to build them, in their order, each with what it changed. The names are all that occurred on the way, also " +
    "those that were changed or removed later. If you transcribe a recording of this work, spell the names as they are here.";

/** Follows `ABOUT` if the Script has an Agent Question. */
const ABOUT_QUESTIONS =
    ' What is marked "Agent Question" was asked by a coding agent, whose name follows it. Nobody dictated it.';

/** A Script as a Modeler gets it: its file name and its text. */
export interface ScriptFile {
    name: string;
    text: string;
}

/** The chosen Models that have a processed Statement, the oldest first. A Model's number tells how old it is. */
const inScript = (numbers: readonly number[], room: ModelWithStatements[]): ModelWithStatements[] =>
    room
        .filter((m) => numbers.includes(m.number) && processedOf(m.statements).length > 0)
        .toSorted((a, b) => a.number - b.number);

/**
 * The Model after each of its processed Statements. A Statement keeps the Model from before it, so that of the first one
 * was before any of them, and the last state is the Model as it is now.
 */
const statesOf = ({ model, statements }: ModelWithStatements): Model[] => [
    ...statements
        .filter(isProcessed)
        .slice(1)
        .flatMap((s) => s.modelBefore ?? []),
    model,
];

/** The names in all states of the Model, each as its page showed it, with the Room's other Models as they are now. */
const namesOf = (own: ModelWithStatements, room: ModelWithStatements[]): ShownName[] => [
    ...statesOf(own).flatMap((model) =>
        shownNames(
            resolveReferences(
                model,
                room.map((m) => (m.number === own.number ? { ...m, model } : m)),
                own.number,
            ),
        ),
    ),
    { kind: "bounded_context", name: own.boundedContext.name },
];

/**
 * One Script of the Models with these numbers, called after the oldest Model in it. There is none unless each of them
 * hangs on a Wall of the Room and one has a processed Statement.
 */
export function scriptOf(numbers: readonly number[], room: ModelWithStatements[]): Option<ScriptFile> {
    const allHang = numbers.every((n) => room.some((m) => m.number === n && !m.takenOff));
    const models = inScript(numbers, room);
    const [oldest] = models;
    if (!allHang || !oldest) return None;
    return Some({ name: `${fileSlug(oldest.model.title)}.script.md`, text: textOf(models, room) });
}

function textOf(models: ModelWithStatements[], room: ModelWithStatements[]): string {
    const names = [
        ...models.flatMap((m) => namesOf(m, room)),
        ...models.flatMap((m) =>
            processedOf(m.statements).map(({ modeler }) => ({ kind: "modeler" as const, name: modeler })),
        ),
    ];
    const titles = models.map((m) => modelName(m.number, m.model.title));
    return [
        heading("#", titles.join(", ")),
        models.some((m) => m.agentQuestions.length > 0) ? ABOUT + ABOUT_QUESTIONS : ABOUT,
        "## Names",
        (Object.keys(HEADINGS) as (keyof typeof HEADINGS)[])
            .map((kind) => ({ kind, its: sorted(names.filter((n) => n.kind === kind).map((n) => oneLine(n.name))) }))
            .filter(({ its }) => its.length > 0)
            .map(({ kind, its }) => `- **${HEADINGS[kind]}:** ${its.map(inline).join(", ")}`)
            .join("\n"),
        ...models.flatMap((m, i) => [heading("##", titles[i]!), listedIn(m).map(item).join("\n")]),
    ]
        .join("\n\n")
        .concat("\n");
}

const alphabetic = new Intl.Collator("en");

/** Each once, in alphabetic order. */
const sorted = (names: string[]): string[] =>
    [...new Set(names)].toSorted((a, b) => alphabetic.compare(a, b) || (a < b ? -1 : 1));

/** "1. the customer books a ticket (Ada)", and its summary below; or "2. Agent Question: Who issues it? (Ada's Claude)". */
function item(entry: ListedEntry, index: number): string {
    const number = `${index + 1}. `;
    if (entry.kind === "agentQuestion") {
        return `${number}Agent Question: ${inline(entry.text)} (${inline(entry.agent)})`;
    }
    const { text, modeler, summary } = entry;
    const statement = `${number}${atStart(inline(text))} (${inline(modeler)})`;
    return summary ? `${statement}\n${" ".repeat(number.length)}→ ${inline(summary)}` : statement;
}

/** A heading may end with "#", which Markdown would take for its end. */
const heading = (level: string, text: string): string => `${level} ${inline(text).replace(/(^| )(#+)$/, "$1\\$2")}`;

/**
 * Dictated text in one line, without anything Markdown would read as markup. What it wouldn't stays as it is, such as the
 * "_" inside a word, because whoever reads the file takes the spelling from it.
 */
const inline = (text: string): string =>
    oneLine(text)
        .replace(/[\\`*[~]/g, "\\$&")
        .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, "\\_")
        .replace(/<(?=[a-z/!?])/gi, "\\<")
        .replace(/&(?=#?\w+;)/g, "\\&");

/** The same at the start of a block, where a few more characters would begin a heading, a list or a quote. */
const atStart = (text: string): string => text.replace(/^[#>+-]/, "\\$&").replace(/^(\d+)([.)])(?= |$)/, "$1\\$2");

/** A Wall with the Models that a Modeler can tick. */
export interface WallToChooseFrom {
    number: number;
    name: string;
    models: { number: number; name: string; ticked: boolean }[];
}

/** What a Modeler can choose for a Script, and what the choice leaves out. */
export interface ScriptChoices {
    /** In the order of the Room, without those on which no Model hangs. */
    walls: WallToChooseFrom[];
    /** The names of the Models that were ticked and are taken off, so that they can't be. */
    takenOff: string[];
    /** The ticked Models with Statements that aren't processed, and how many. */
    leftOut: { model: string; statements: number }[];
    /** Whether any ticked Model has a processed Statement. Without one, there is no Script. */
    hasStatements: boolean;
}

export function scriptChoices(wanted: readonly number[], walls: Wall[], room: ModelWithCounts[]): ScriptChoices {
    const hanging = room.filter((m) => !m.takenOff);
    const ticked = hanging.filter((m) => wanted.includes(m.number));
    const nameOf = ({ number, title }: ModelWithCounts) => modelName(number, title);
    return {
        walls: walls
            .map(({ number, name, order }) => ({
                number,
                name,
                models: inWallOrder(
                    hanging.filter((m) => m.wall === number).map((m) => ({ ...m, model: { title: m.title } })),
                    order,
                ).map((m) => ({
                    number: m.number,
                    name: nameOf(m),
                    ticked: ticked.some((t) => t.number === m.number),
                })),
            }))
            .filter(({ models }) => models.length > 0),
        takenOff: room.filter((m) => m.takenOff && wanted.includes(m.number)).map(nameOf),
        leftOut: ticked.filter((m) => m.unprocessed > 0).map((m) => ({ model: nameOf(m), statements: m.unprocessed })),
        hasStatements: ticked.some((m) => m.processed > 0),
    };
}
