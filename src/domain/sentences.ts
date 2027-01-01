// The example sentences that show Modelers what they can dictate (#76): a fixed set in English and German, with the
// names from the Model. Claude doesn't write them. `explainGap` has those that close a Gap; those for things that are
// optional are in `offered-sentences.ts`, made of the same words.
//
// Every sentence is said in both languages at once (`Both`), so none can be forgotten.

import { type AskedSupply, askedSupplyWith, knownFields, suppliedName } from "./actors";
import { eventsAt } from "./business-rules";
import {
    aggregateDetails,
    dddElements,
    dddElementsOf,
    eventsOf,
    type FieldOwner,
    fieldOwners,
    withoutAggregate,
} from "./ddd";
import type { DddKind } from "./ddd-kinds";
import { type Field, wayTo } from "./fields";
import { type Gap, type GapReason, gapsOf, withoutPart } from "./gaps";
import { oneLine } from "./generator";
import { type MissingInputs, missingInputsWith } from "./lookup-inputs";
import type { Element, ElementKind, Model } from "./model";
import { dictatedOperations, findersOf, operationsOf } from "./operations";
import { originsOf } from "./origins";
import { reactionWith } from "./policies";
import { modelName, type Original } from "./references";
import { placeOfGap } from "./undecided";
import { capitalized, sameWord } from "./words";

export const SENTENCE_LANGUAGES = ["en", "de"] as const;
export type SentenceLanguage = (typeof SENTENCE_LANGUAGES)[number];

/** A sentence in pieces: plain text, and the parts that the Modeler replaces by their own words. */
export type Sentence = (string | { replace: string })[];

/** The same sentence in each language. */
export type Both = Record<SentenceLanguage, Sentence>;

/** What a Gap is about and what to say about it. */
export interface Explained {
    /** What is undecided, in English like the rest of the page. */
    what: string;
    /** One or two, each of which closes the Gap; none if it is a Gap of another Model. */
    sentences: Sentence[];
    /** Where to say it instead, when another Model describes it. */
    elsewhere?: DescribedElsewhere;
}

/** The other Model that describes something: the original of an Element, or a field of an Actor. */
export type DescribedElsewhere = Pick<Original, "model" | "title"> & { isActor?: true };

/** The language of the example sentences: that of the last Statement, or English for any other and for an empty Model. */
export const sentenceLanguage = ({ elements, dictationLanguage }: Model): SentenceLanguage =>
    (elements.length > 0 && SENTENCE_LANGUAGES.find((l) => l === dictationLanguage)) || "en";

/** The whole sentence, as a click puts it into the field. */
export const sentenceText = (sentence: Sentence): string =>
    sentence.map((part) => (typeof part === "string" ? part : part.replace)).join("");

export function explainGap(model: Model, gap: Gap): Explained {
    const language = sentenceLanguage(model);
    const asked = askedSupplyWith(model, gap.element, gap.field);
    if (asked) {
        return { what: questionAbout(asked), sentences: decisionsOn(asked).map((both) => both[language]) };
    }
    const elsewhere = describedElsewhere(model, gap);
    if (elsewhere) return { what: inWords(model, gap), sentences: [], elsewhere };
    // What an Element shows of a Value Object is a Gap of the Value Object.
    const isSame = (g: Gap) => gap.field && g.field === gap.field && g.reason === gap.reason;
    const same = gapsOf(model).filter(isSame);
    const own = same.find((g) => g.element === gap.element) ?? same[0] ?? gap;
    return {
        what: inWords(model, own),
        sentences: CLOSING[gap.reason](model, gap, findPlace(model, gap)).map((both) => both[language]),
    };
}

/** As the Blueprint dialog lists it. */
const inWords = (model: Model, gap: Gap) => `${placeOfGap(model, gap)}: ${gap.reason}`;

/** The other Model that describes what is undecided: it can be said there only. */
function describedElsewhere(model: Model, { element, field, reason }: Gap): DescribedElsewhere | undefined {
    const known = elementWith(model, element)?.knownElsewhere?.find((k) => field && wayTo(k.fields, field));
    if (known) return { model: known.model, title: known.title, isActor: true };
    const isAboutOriginal =
        reason === "original is private" ||
        reason === "original in another Bounded Context" ||
        (reason === "original removed" && field === undefined);
    if (isAboutOriginal) return undefined;
    const describing =
        missingInputsWith(model, element)?.carrier ?? elementWith(model, withoutAggregate(withoutPart(element)));
    return describing?.original;
}

// ---------- What a sentence is about ----------

/** Something with a name that a sentence speaks about, e.g. the Command "Place Order". */
export interface Thing {
    noun: { en: string; de: string; gender: "n" | "f" | "m" };
    name: string;
    /** What it belongs to, where its name alone may not be enough. */
    of?: Thing;
}

/** What a Gap names: the thing, and the field in it with the names of the groups around that field. */
interface Place {
    thing: Thing;
    owner?: FieldOwner;
    field?: Field;
    groups: string[];
}

const neuter = (en: string, de: string): Thing["noun"] => ({ en, de, gender: "n" });
const AGGREGATE = neuter("aggregate", "Aggregat");
const COMPONENT = { en: "component", de: "Komponente", gender: "f" } as const;
const OPERATION = { en: "operation", de: "Operation", gender: "f" } as const;
const FINDER = { en: "finder", de: "Finder", gender: "m" } as const;

const ELEMENT_NOUNS: Record<ElementKind, Thing["noun"]> = {
    command: neuter("command", "Command"),
    domain_event: neuter("domain event", "Domain Event"),
    read_model: neuter("read model", "Read Model"),
    component: COMPONENT,
    system: neuter("system", "System"),
    policy: { en: "policy", de: "Policy", gender: "f" },
    actor: { en: "actor", de: "Akteur", gender: "m" },
    hot_spot: { en: "hot spot", de: "Hot Spot", gender: "m" },
};
const DDD_NOUNS: Record<DddKind, Thing["noun"]> = {
    entity: { en: "entity", de: "Entity", gender: "f" },
    value_object: neuter("value object", "Value Object"),
    application_service: { en: "application service", de: "Application Service", gender: "m" },
    domain_service: { en: "domain service", de: "Domain Service", gender: "m" },
    undecided_service: { en: "service", de: "Service", gender: "m" },
    factory: { en: "factory", de: "Factory", gender: "f" },
};

export const thingOf = ({ kind, label }: Element): Thing => ({ noun: ELEMENT_NOUNS[kind], name: oneLine(label) });

/** The aggregate of the Component, or the Component itself if it keeps no data. */
const aggregateOf = (model: Model, component: Element): Thing =>
    aggregateDetails(model, component.id)?.keepsNoData
        ? thingOf(component)
        : { noun: AGGREGATE, name: oneLine(component.label) };

export const elementWith = (model: Model, id: string | null | undefined) => model.elements.find((e) => e.id === id);

/** The thing with this ID; a Component stands for its aggregate. */
export function findThing(model: Model, id: string): Thing {
    const element = elementWith(model, id);
    if (element) return element.kind === "component" ? aggregateOf(model, element) : thingOf(element);
    const ddd = dddElements(model).find((d) => d.id === id);
    if (ddd) {
        const isAmbiguous = dddElements(model).some((d) => d.id !== id && d.kind === ddd.kind && d.name === ddd.name);
        const owner = elementWith(model, ddd.belongsTo);
        const of = isAmbiguous && owner ? thingOf(owner) : undefined;
        return { noun: DDD_NOUNS[ddd.kind], name: oneLine(ddd.name), ...(of && { of }) };
    }
    const operation = dictatedOperations(model).find((o) => o.id === id);
    if (!operation) return { noun: neuter("element", "Element"), name: id };
    return {
        noun: operation.finder ? FINDER : OPERATION,
        name: oneLine(operation.name),
        of: findThing(model, operation.of),
    };
}

function findPlace(model: Model, { element: at, field: id }: Gap): Place {
    // What a Policy doesn't know is a field of a Command it issues.
    const issued = reactionWith(model, at)?.reaction.unknown.find((u) => u.field.id === id)?.command;
    const element = issued?.id ?? at;
    const thing = findThing(model, withoutAggregate(withoutPart(element)));
    if (id === undefined) return { thing, groups: [] };
    const described = elementWith(model, withoutPart(element));
    // Those of an original come with the Element, and their IDs count in the other Model.
    const owners = described?.original
        ? [
              {
                  id: described.id,
                  name: described.label,
                  fields: described.fields,
                  is: "element",
                  part: "fields",
              } as const,
          ]
        : fieldOwners(model).filter((o) => o.is !== "element" || !elementWith(model, o.id)?.original);
    for (const owner of owners) {
        const way = wayTo(owner.fields ?? [], id);
        if (!way) continue;
        const groups = way.slice(0, -1).map((f) => oneLine(f.name));
        return { thing: findThing(model, owner.id), owner, field: way.at(-1), groups };
    }
    return { thing, groups: [] };
}

// ---------- Words ----------

/** A part of a sentence that the Modeler replaces. */
export const replace = (text: string) => ({ replace: text });

/** Puts a sentence together. Its first letter is a capital one, also when it starts with "the command". */
export function say(texts: TemplateStringsArray, ...values: Sentence[number][]): Sentence {
    const parts = texts.flatMap((text, i) => [text, ...values.slice(i, i + 1)]).filter((part) => part !== "");
    const [first, ...rest] = parts;
    if (first === undefined) return parts;
    return [typeof first === "string" ? capitalized(first) : replace(capitalized(first.replace)), ...rest];
}

/** "the operation Withdraw of the aggregate Account". */
export const en = ({ noun, name, of }: Thing): string => `the ${noun.en} ${name}${of ? ` of ${en(of)}` : ""}`;

const ARTICLES = {
    nominative: { n: "das", f: "die", m: "der" },
    genitive: { n: "des", f: "der", m: "des" },
    dative: { n: "dem", f: "der", m: "dem" },
};

/** "die Operation Withdraw des Aggregats Account". */
export function de({ noun, name, of }: Thing, grammaticalCase: keyof typeof ARTICLES = "nominative"): string {
    const ending = grammaticalCase === "genitive" && noun.gender !== "f" ? "s" : "";
    const article = ARTICLES[grammaticalCase][noun.gender];
    return `${article} ${noun.de}${ending} ${name}${of ? ` ${de(of, "genitive")}` : ""}`;
}

/** " inside “address” inside “recipient”", given the names of the groups from the outermost one on. */
const insideGroups = (groups: string[]): Record<SentenceLanguage, string> => ({
    en: [...groups]
        .reverse()
        .map((g) => ` inside “${g}”`)
        .join(""),
    de: [...groups]
        .reverse()
        .map((g) => ` in „${g}“`)
        .join(""),
});

/** The field in words that also say where it is: "the field “size” inside “lines” of the command Add Pizza". */
function fieldWords({ thing, owner, field, groups }: Place): Record<SentenceLanguage, string> {
    const name = oneLine(field?.name ?? "");
    const inside = insideGroups(groups);
    if (owner?.is === "lookup") {
        return {
            en: `the field “${name}”${inside.en}, by which ${en(thing)} is found,`,
            de: `das Feld „${name}“${inside.de}, über das ${de(thing)} gefunden wird,`,
        };
    }
    const isOutermost = groups.length === 0;
    if (owner?.is === "returned" && isOutermost) {
        return {
            en: `the returned value “${name}” of ${en(thing)}`,
            de: `der zurückgegebene Wert „${name}“ ${de(thing, "genitive")}`,
        };
    }
    const isResult = owner?.part === "result" && isOutermost;
    return {
        en: `the ${isResult ? "result" : "field"} “${name}”${inside.en} of ${en(thing)}`,
        de: `das ${isResult ? "Ergebnis" : "Feld"} „${name}“${inside.de} ${de(thing, "genitive")}`,
    };
}

// ---------- The sentences that close a Gap ----------

/** For every reason: the sentences for this Gap, the most likely one first. */
const CLOSING: Record<GapReason, (model: Model, gap: Gap, place: Place) => Both[]> = {
    "not assigned to a Component": (_model, _gap, { thing }) => [
        {
            en: say`the component ${replace("Order")} handles ${en(thing)}.`,
            de: say`die Komponente ${replace("Bestellung")} behandelt ${de(thing)}.`,
        },
    ],

    "no fields described": (model, gap, place) => (place.field ? contentOf(model, place) : dataOf(model, gap, place)),

    "type undecided": (_model, _gap, place) => {
        const field = fieldWords(place);
        const isList = place.field?.list;
        const simple = isList
            ? { en: "a list of texts", de: "eine Liste von Texten" }
            : { en: "a text", de: "ein Text" };
        return [
            {
                en: say`${field.en} is ${replace(simple.en)}.`,
                de: say`${field.de} ist ${replace(simple.de)}.`,
            },
            isList
                ? {
                      en: say`${field.en} is a list, each entry with ${replace("a name and a price")}.`,
                      de: say`${field.de} ist eine Liste, jeder Eintrag mit ${replace("einem Namen und einem Preis")}.`,
                  }
                : groupOf(field),
        ];
    },

    "sort of service undecided": (_model, _gap, { thing }) => [
        { en: say`${en(thing)} is a domain service.`, de: say`${de(thing)} ist ein Domain Service.` },
        { en: say`${en(thing)} is an application service.`, de: say`${de(thing)} ist ein Application Service.` },
    ],

    "rejection not named": (model, gap, { thing }) => {
        const rule = shortRule(model, gap.rule);
        return [
            {
                en: say`if the rule “${rule}” of ${en(thing)} is broken, reject it with ${replace("Limit Reached")}.`,
                de: say`wenn die Regel „${rule}“ ${de(thing, "genitive")} verletzt wird, lehne mit ${replace("Limit erreicht")} ab.`,
            },
            {
                en: say`the rule “${rule}” of ${en(thing)} can't be broken, because ${replace("the quantity is increased")}.`,
                de: say`die Regel „${rule}“ ${de(thing, "genitive")} kann nicht verletzt werden, weil ${replace("die Menge erhöht wird")}.`,
            },
        ];
    },

    "origin unknown": (model, gap, place) => {
        const missing = missingInputsWith(model, gap.element);
        if (missing) return carriedToFind(missing, gap);
        const policy = reactionWith(model, gap.element)?.policy;
        if (policy) return originsInPolicy(model, policy, place);
        const element = elementWith(model, withoutPart(gap.element));
        if (element?.kind === "read_model") return originsInReadModel(model, element, place);
        return element?.kind === "command"
            ? originsInAggregate(model, element, place)
            : originsInEvent(model, element, place);
    },

    "lookup undecided": (model, gap, { thing }) => {
        const id = idToFind(model, withoutPart(gap.element));
        return [
            {
                en: say`${en(thing)} is found by ${replace(id ? `the ${id}` : "its ID")}.`,
                de: say`${de(thing)} wird über ${replace(id ? `„${id}“` : "seine ID")} gefunden.`,
            },
            onlyOne(thing),
        ];
    },

    "origin undecided": (_model, _gap, { thing }) => [
        {
            en: say`${en(thing)} is a point in time: ${replace("the last day of the month at midnight")}.`,
            de: say`${de(thing)} ist ein Zeitpunkt: ${replace("der letzte Tag des Monats um Mitternacht")}.`,
        },
        { en: say`${en(thing)} comes from outside.`, de: say`${de(thing)} kommt von außen.` },
    ],

    "point in time not described": (_model, _gap, { thing }) => [
        {
            en: say`${en(thing)} happens ${replace("on the last day of the month at midnight")}.`,
            de: say`${de(thing)} passiert ${replace("am letzten Tag des Monats um Mitternacht")}.`,
        },
    ],

    "original removed": (model, gap, place) => {
        if (place.field) {
            const field = fieldWords(place);
            const { identifies = place.field.name } = place.field;
            return [
                {
                    en: say`${field.en} is just the ID of ${replace(identifies)} and refers to nothing.`,
                    de: say`${field.de} ist nur die ID von ${replace(identifies)} und verweist auf nichts.`,
                },
            ];
        }
        return withoutOriginal(model, gap);
    },

    "original is private": withoutOriginal,

    "in no Domain Event": (model, gap, place) => {
        const field = fieldWords(place);
        const event = eventToReplay(model, gap.element, place.field);
        const becomes = replayedValue(place.field);
        return [
            {
                en: say`${replace(en(event))} also carries ${field.en}.`,
                de: say`${replace(de(event))} enthält auch ${field.de}.`,
            },
            {
                en: say`with ${replace(en(event))}, ${field.en} becomes ${replace(becomes.en)}.`,
                de: say`mit ${replace(de(event, "dative"))} wird ${field.de} ${replace(becomes.de)}.`,
            },
        ];
    },

    "leads to no Domain Event": (model, gap, { thing }) => {
        const component = elementWith(model, elementWith(model, gap.element)?.handledBy)!;
        const its = thingOf(component);
        return [
            {
                en: say`${en(thing)} results in the domain event ${replace(`${its.name} Changed`)}.`,
                de: say`${de(thing)} führt zum Domain Event ${replace(`${its.name} geändert`)}.`,
            },
            // The Storage Style is dictated at the original.
            ...(component.reference
                ? []
                : [{ en: say`${en(its)} is state-based.`, de: say`${de(its)} ist state-based.` }]),
        ];
    },

    "original in another Bounded Context": withoutOriginal,

    "Component described twice": (model, gap) => {
        const component = elementWith(model, gap.element)!;
        const [other] = component.alsoDescribedIn!;
        const its = thingOf(component);
        const there = oneLine(modelName(other!.model, other!.title));
        return [
            {
                en: say`${en(its)} is the one from the Model “${there}”.`,
                de: say`${de(its)} ist die aus dem Model „${there}“.`,
            },
            {
                en: say`rename ${en(its)} to ${replace(`Other ${its.name}`)}.`,
                de: say`benenne ${de(its)} in ${replace(`Andere ${its.name}`)} um.`,
            },
        ];
    },

    "Command described twice": (model, gap, { thing }) => {
        const [other] = elementWith(model, gap.element)!.alsoDescribedIn!;
        const there = oneLine(modelName(other!.model, other!.title));
        return [
            {
                en: say`${en(thing)} is the one from the Model “${there}”.`,
                de: say`${de(thing)} ist das aus dem Model „${there}“.`,
            },
            {
                en: say`rename ${en(thing)} to ${replace(`Other ${thing.name}`)}.`,
                de: say`benenne ${de(thing)} in ${replace(`${thing.name} 2`)} um.`,
            },
        ];
    },

    "two different types": (model, gap, place) => {
        const field = fieldWords(place);
        const other = knownFields(model, elementWith(model, gap.element)!).find(
            ({ saidIn, field: { name } }) => saidIn && sameWord(name, place.field?.name ?? ""),
        )!.saidIn!;
        const there = oneLine(modelName(other.model, other.title));
        return [
            {
                en: say`${field.en} has the same type as in the Model “${there}”.`,
                de: say`${field.de} hat denselben Typ wie im Model „${there}“.`,
            },
            { en: say`remove ${field.en}.`, de: say`entferne ${field.de}.` },
        ];
    },

    // `explainGap` has the sentences for what an Actor supplies.
    "required, but left out": () => [],

    "original not named": (_model, _gap, { thing }) => [
        {
            en: say`${en(thing)} is the one from the ${replace("Stocktaking")} Model.`,
            de: say`${de(thing)} ist das aus dem Model ${replace("Inventur")}.`,
        },
    ],
};

/** What Dictastorm asks about a field of a Command that an Actor issues, or an input of a Read Model that they see. */
function questionAbout({ actor, of, supplied }: AskedSupply): string {
    const [by, name] = [`the ${oneLine(actor.label)}`, `the ${oneLine(suppliedName(supplied))}`];
    const { field, question } = supplied;
    const { theirs, why } = question;
    const isTheirs =
        theirs && !sameWord(theirs.name, field.name) ? `the ${oneLine(theirs.name)} of ${by}` : `that of ${by}`;
    const isIt = `is ${name} ${isTheirs}, or does ${by} enter it?`;
    const asked = {
        own_id: isIt,
        other_id: isIt,
        other_name: isIt,
        in_group: isIt,
        said_elsewhere: isIt,
        not_known: `does ${by} enter ${name}, or leave it out?`,
        said_nowhere: `${name} comes from ${by}, but no Model on a Wall says any more that ${by} is known by it. Does ${by} enter it, or leave it out?`,
        required: `${by} leaves out ${name}, but the ${of.kind === "read_model" ? "Lookup" : "Command"} requires it. Is it optional, or does ${by} enter it?`,
    }[why];
    return `${oneLine(of.label)}: ${asked}`;
}

/** The two answers to that question. What the original of the Element says can't be changed here. */
function decisionsOn({ actor, of: element, supplied: { field, inside = [], question } }: AskedSupply): Both[] {
    const [by, of] = [thingOf(actor), thingOf(element)];
    // The Read Model itself may show a field of the same name.
    const isInLookup = element.kind === "read_model";
    const inIt = isInLookup
        ? { en: `in the lookup of ${en(of)}`, de: `im Lookup ${de(of, "genitive")}` }
        : { en: `in ${en(of)}`, de: `im ${of.noun.de} ${of.name}` };
    const name = oneLine(field.name);
    const around = insideGroups(inside.map((f) => oneLine(f.name)));
    const its = { en: `the field “${name}”${around.en}`, de: `das Feld „${name}“${around.de}` };
    const enters: Both = {
        en: say`${inIt.en}, ${en(by)} enters ${its.en}.`,
        de: say`${inIt.de} gibt ${de(by)} ${its.de} ein.`,
    };
    const { theirs, why } = question;
    if (theirs) {
        const other = sameWord(theirs.name, name) ? undefined : oneLine(theirs.name);
        const isTheirs: Both = {
            en: say`${inIt.en}, ${its.en} is ${other ? `the field “${other}”` : "that"} of ${en(by)}.`,
            de: say`${inIt.de} ist ${its.de} das ${other ? `Feld „${other}“ ` : ""}${de(by, "genitive")}.`,
        };
        return [isTheirs, enters];
    }
    const mayBecomeOptional = !field.optional && !element.original;
    if (why === "required") {
        const isOptional: Both = isInLookup
            ? {
                  en: say`${inIt.en}, ${its.en} is optional.`,
                  de: say`${inIt.de} ist ${its.de} optional.`,
              }
            : {
                  en: say`${its.en} of ${en(of)} is optional.`,
                  de: say`${its.de} ${de(of, "genitive")} ist optional.`,
              };
        return [...(mayBecomeOptional ? [isOptional] : []), enters];
    }
    const leavesOut: Both = mayBecomeOptional
        ? {
              en: say`${inIt.en}, ${its.en} is optional, and ${en(by)} leaves it out.`,
              de: say`${inIt.de} ist ${its.de} optional, und ${de(by)} lässt es weg.`,
          }
        : {
              en: say`${inIt.en}, ${en(by)} leaves out ${its.en}.`,
              de: say`${inIt.de} lässt ${de(by)} ${its.de} weg.`,
          };
    return [enters, leavesOut];
}

/** For an Element that can't use its original. */
function withoutOriginal(model: Model, { element }: Gap): Both[] {
    const thing = thingOf(elementWith(model, element)!);
    return [
        { en: say`${en(thing)} now belongs to this Model.`, de: say`${de(thing)} gehört jetzt zu diesem Model.` },
        // The accusative of these four nouns is the nominative.
        { en: say`remove ${en(thing)}.`, de: say`entferne ${de(thing)}.` },
    ];
}

/** A group with example fields. */
const groupOf = (field: Record<SentenceLanguage, string>): Both => ({
    en: say`${field.en} consists of ${replace("a street, a postal code and a city")}.`,
    de: say`${field.de} besteht aus ${replace("Straße, Postleitzahl und Ort")}.`,
});

/** For a group without fields, or a field that holds an Entity or Value Object without fields. */
function contentOf(model: Model, place: Place): Both[] {
    const holds = model.ddd?.fields?.find((f) => f.field === place.field?.id)?.holds;
    return holds === undefined ? [groupOf(fieldWords(place))] : [hasFields(findThing(model, holds))];
}

const hasFields = (thing: Thing): Both => ({
    en: say`${en(thing)} has ${replace("a quantity and a date")}.`,
    de: say`${de(thing)} hat ${replace("eine Menge und ein Datum")}.`,
});

/** For something of which nobody described the data. */
function dataOf(model: Model, { element: id }: Gap, { thing }: Place): Both[] {
    const element = elementWith(model, id);
    if (element) {
        return [
            {
                en: say`${en(thing)} carries ${replace("a quantity and a date")}.`,
                de: say`${de(thing)} enthält ${replace("eine Menge und ein Datum")}.`,
            },
            { en: say`${en(thing)} carries no data.`, de: say`${de(thing)} enthält keine Daten.` },
        ];
    }
    if (dictatedOperations(model).some((o) => o.id === id) || thing.noun === DDD_NOUNS.factory) {
        return [
            {
                en: say`${en(thing)} takes ${replace("a quantity and a date")}.`,
                de: say`${de(thing)} bekommt ${replace("eine Menge und ein Datum")}.`,
            },
            { en: say`${en(thing)} takes nothing.`, de: say`${de(thing)} bekommt nichts.` },
        ];
    }
    const component = elementWith(model, withoutAggregate(id));
    return [
        hasFields(thing),
        ...(component && mayKeepNoData(model, component.id)
            ? [
                  {
                      en: say`${en(thingOf(component))} keeps no data.`,
                      de: say`${de(thingOf(component))} speichert keine Daten.`,
                  },
              ]
            : []),
    ];
}

/** Whether nothing says yet that the Component has an aggregate; otherwise a Hot Spot would ask which is right. */
export const mayKeepNoData = (model: Model, component: string): boolean =>
    !aggregateDetails(model, component)?.onlyOne &&
    !aggregateDetails(model, component)?.storageStyle &&
    !dddElementsOf(model, component).some((d) => d.kind === "entity") &&
    !dddElements(model).some((d) => d.creates === component) &&
    !model.ddd?.rules?.some((r) => r.of === component) &&
    operationsOf(model, component).length + findersOf(model, component).length === 0;

const RULE_WORDS = 8;

/** The Business Rule in its first words, or in full if another one starts the same way. */
function shortRule(model: Model, id: string | undefined): string {
    const start = (text: string) => oneLine(text).split(" ").slice(0, RULE_WORDS).join(" ");
    const rules = model.ddd?.rules ?? [];
    const text = oneLine(rules.find((r) => r.id === id)?.text ?? "");
    const isShortened =
        text.split(" ").length > RULE_WORDS && !rules.some((r) => r.id !== id && start(r.text) === start(text));
    return isShortened ? `${start(text)}…` : text.replace(/\.$/, "");
}

/** Something that another Read Model shows, if this Model has one: without it, Claude could only ask which. */
const otherReadModel = (model: Model, not?: Element): Thing | undefined => {
    const found = model.elements.find((e) => e.kind === "read_model" && e.id !== not?.id && !e.original?.removed);
    return found && thingOf(found);
};

/** For a field of the aggregate that a Command creates. */
function originsInAggregate(model: Model, command: Element, place: Place): Both[] {
    const field = fieldWords(place);
    const component = elementWith(model, command.handledBy);
    // A Command returns only what its operation has just generated, so any other origin would be refused.
    if (component && originsOf(model, command)?.alsoReturns.some((f) => f.id === place.field?.id)) {
        return [workedOutBy(aggregateOf(model, component), field)];
    }
    const start = startingValue(place.field);
    return [
        {
            en: say`with ${en(thingOf(command))}, ${field.en} starts at ${replace(start.en)}.`,
            de: say`mit ${de(thingOf(command), "dative")} beginnt ${field.de} bei ${replace(start.de)}.`,
        },
        ...takenBy(thingOf(command), field, otherReadModel(model)),
    ];
}

/** For a field of a Domain Event that one of our Components produces. */
function originsInEvent(model: Model, event: Element | undefined, place: Place): Both[] {
    const field = fieldWords(place);
    const command = elementWith(model, event?.resultsFrom);
    const component = elementWith(model, command?.handledBy);
    if (!command || !component) return [];
    return [
        workedOutBy(aggregateOf(model, component), field),
        ...takenBy(thingOf(command), field, otherReadModel(model)),
    ];
}

/** For a field of a Command that a Policy issues. */
function originsInPolicy(model: Model, policy: Element, place: Place): Both[] {
    const field = fieldWords(place);
    return [workedOutBy(thingOf(policy), field), ...takenBy(thingOf(policy), field, otherReadModel(model))];
}

/**
 * The name of the ID by which a Read Model can be found, because every Domain Event that updates it carries it: its own
 * ID, or else the only one there is.
 */
function idToFind(model: Model, readModel: string): string | undefined {
    const [first = [], ...others] = eventsAt(model, readModel).map((id) =>
        (elementWith(model, id)?.fields ?? []).filter((f) => f.type === "id" && !f.list && !f.optional),
    );
    const ids = first.filter((f) => others.every((fields) => fields.some((o) => sameWord(o.name, f.name))));
    const label = elementWith(model, readModel)?.label ?? "";
    const own = ids.find((f) => sameWord(f.identifies ?? "", label));
    return (own ?? (ids.length === 1 ? ids[0] : undefined))?.name;
}

/** For an input that a Command or Domain Event doesn't carry, though something has to find a Read Model by it. */
function carriedToFind({ carrier, readModel, inputs }: MissingInputs, gap: Gap): Both[] {
    const name = oneLine(inputs.find((f) => f.id === gap.field)?.name ?? "");
    const thing = thingOf(carrier);
    return [
        {
            en: say`${en(thing)} also carries the field “${name}”.`,
            de: say`${de(thing)} enthält auch das Feld „${name}“.`,
        },
        // How an original is found can be said in its own Model only.
        ...(readModel.original ? [] : [onlyOne(thingOf(readModel))]),
    ];
}

const onlyOne = ({ noun, name }: Thing): Both => ({
    en: say`there is only one ${noun.en} ${name}.`,
    de: say`es gibt nur ein einziges ${noun.de} ${name}.`,
});

const workedOutBy = (thing: Thing, field: Record<SentenceLanguage, string>): Both => ({
    en: say`${en(thing)} works out ${field.en}.`,
    de: say`${de(thing)} berechnet ${field.de}.`,
});

const takenBy = (by: Thing, field: Record<SentenceLanguage, string>, from: Thing | undefined): Both[] =>
    from
        ? [
              {
                  en: say`${en(by)} takes ${field.en} from ${replace(en(from))}.`,
                  de: say`${de(by)} nimmt ${field.de} aus ${replace(de(from, "dative"))}.`,
              },
          ]
        : [];

/** For a field of a Read Model: what one of its Domain Events does to it, or the first one of the Model if it has none. */
function originsInReadModel(model: Model, readModel: Element, { thing, field }: Place): Both[] {
    const name = oneLine(field?.name ?? "");
    const events = model.elements.filter((e) => e.kind === "domain_event");
    const updating = events.find((e) => eventsAt(model, readModel.id).includes(e.id));
    const some = updating ?? events[0];
    const event = {
        en: some ? `${en(thingOf(some))} happens` : "an order is placed",
        de: some ? `${de(thingOf(some))} passiert` : "eine Bestellung aufgegeben wird",
    };
    const when = updating ? event : { en: replace(event.en), de: replace(event.de) };
    const from = otherReadModel(model, readModel);
    return [
        {
            en: say`when ${when.en}, ${en(thing)} works out “${name}” from ${replace("its other fields")}.`,
            de: say`wenn ${when.de}, berechnet ${de(thing)} „${name}“ aus ${replace("seinen anderen Feldern")}.`,
        },
        ...(from
            ? [
                  {
                      en: say`when ${when.en}, ${en(thing)} takes “${name}” from ${replace(en(from))}.`,
                      de: say`wenn ${when.de}, nimmt ${de(thing)} „${name}“ aus ${replace(de(from, "dative"))}.`,
                  },
              ]
            : []),
    ];
}

/** The Domain Event of the Component that most likely says something about the field, or the name of a new one. */
function eventToReplay(model: Model, owner: string, field: Field | undefined): Thing {
    const component = dddElements(model).find((d) => d.id === owner)?.belongsTo ?? withoutAggregate(owner);
    const events = eventsOf(model, component);
    const named = events.find((e) => field && e.label.toLowerCase().includes(field.name.toLowerCase()));
    const event = named ?? events[0];
    if (event) return thingOf(event);
    return { noun: ELEMENT_NOUNS.domain_event, name: `${oneLine(elementWith(model, component)?.label ?? "")} Changed` };
}

/** What a field may become when a Domain Event is replayed: never anything that differs from one replay to the next. */
function replayedValue(field: Field | undefined): Record<SentenceLanguage, string> {
    if (!field?.list) {
        if (field?.type === "yes_no") return { en: "yes", de: "ja" };
        if (field?.type === "whole_number" || field?.type === "decimal_number") return { en: "0", de: "0" };
    }
    return { en: "empty", de: "leer" };
}

/** What a new aggregate may start with, by the type of the field; the German one follows "bei". */
function startingValue(field: Field | undefined): Record<SentenceLanguage, string> {
    if (field?.list) return { en: "an empty list", de: "einer leeren Liste" };
    switch (field?.type) {
        case "whole_number":
        case "decimal_number":
        case "amount_of_money":
            return { en: "0", de: "0" };
        case "yes_no":
            return { en: "no", de: "nein" };
        case "date":
        case "time_of_day":
        case "date_and_time":
            return { en: "the current time", de: "der aktuellen Zeit" };
        case "choice": {
            const [first = ""] = field.allowedValues ?? [];
            return { en: first, de: first };
        }
        default:
            return { en: "a new value", de: "einem neuen Wert" };
    }
}
