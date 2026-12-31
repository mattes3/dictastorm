// The example sentences for what is optional and never a Gap, so that no red text leads to them (#76): what a Modeler
// can say about the open diagram, about one box inside a Component or Policy, and about one Command, Domain Event,
// Read Model or Actor. They are made like those in `sentences.ts`.
//
// Only what `applyChanges` allows at that place is offered. `offer-examples.ts` says for each sentence which changes it
// means, and the tests apply them.

import { type BusinessRule, type Dictated, dictatedOn, eventsAt } from "./business-rules";
import { aggregateDetails, dddElementsOf, isEventSourced, unstoredBy } from "./ddd";
import { eventOriginOf } from "./event-origins";
import type { Field } from "./fields";
import { oneLine } from "./generator";
import { insideBoxes } from "./inside";
import { type ApplicationService, type Inside, insideOfElement, type OwnOperation } from "./insides";
import type { Element, Model } from "./model";
import { serviceWith } from "./operations";
import { originsOf } from "./origins";
import { isWithheld } from "./references";
import {
    type Both,
    de,
    elementWith,
    en,
    findThing,
    mayKeepNoData,
    replace,
    type Sentence,
    say,
    sentenceLanguage,
    type Thing,
    thingOf,
} from "./sentences";

/** A sentence that says something optional. */
export interface OfferedSentence {
    /** What it adds, in English like the rest of the page, e.g. "Invariant". */
    what: string;
    sentence: Sentence;
}

/** What can be said about one place. */
export interface Offered {
    /** The place in English, e.g. "the aggregate Order"; left out for a View, which is about the whole Model. */
    about?: string;
    sentences: OfferedSentence[];
}

interface Offer {
    what: string;
    both: Both;
}
const offer = (what: string, both: Both): Offer => ({ what, both });

const inLanguage = (model: Model, offers: Offer[]): OfferedSentence[] => {
    const language = sentenceLanguage(model);
    return offers.map(({ what, both }) => ({ what, sentence: both[language] }));
};

// ---------- The three places ----------

/** What concerns the open diagram as a whole: the Model in a View, or the Element whose inside is open. */
export function offeredInDiagram(model: Model, inside: Element | null): Offered {
    if (!inside) return { sentences: inLanguage(model, inView(model)) };
    const offers =
        inside.kind === "component"
            ? inComponent(model, inside)
            : inside.kind === "policy"
              ? inPolicy(model, inside)
              : inSystem(model, inside);
    return { about: en(thingOf(inside)), sentences: inLanguage(model, offers) };
}

/** What concerns one box inside the Element, by the ID of the box; undefined if there is no such box or nothing to say. */
export function offeredInBox(model: Model, inside: Element, box: string): Offered | undefined {
    const parts = insideOfElement(model, inside);
    const found = parts && boxesOf(model, parts).find((b) => b.id === box);
    if (!found || found.offers.length === 0) return undefined;
    return { about: found.about, sentences: inLanguage(model, found.offers) };
}

/** The ID of the box behind each alias inside the Element, for the boxes about which something can be said. */
export function boxesWithOffers(model: Model, inside: Element): Record<string, string> {
    const parts = insideOfElement(model, inside);
    if (!parts) return {};
    const ids = new Set(boxesOf(model, parts).flatMap((b) => (b.offers.length > 0 ? [b.id] : [])));
    return Object.fromEntries(insideBoxes(model, inside).flatMap((b) => (ids.has(b.id) ? [[b.alias, b.id]] : [])));
}

/** What else can be said about a Command, Domain Event, Read Model or Actor, as its field panel offers it. */
export const offeredInPanel = (model: Model, element: Element): OfferedSentence[] =>
    inLanguage(model, element.kind === "actor" ? aboutActor(element) : aboutElement(model, element));

// ---------- The open diagram ----------

function inView(model: Model): Offer[] {
    const actor = model.elements.find((e) => e.kind === "actor");
    const event = model.elements.find(mayTrigger);
    // A Command that another System or Component handles would have to move.
    const waiting = model.elements.find(
        (e) => e.kind === "command" && !e.reference && elementWith(model, e.handledBy)?.systemUnderDesign,
    );
    const command = waiting
        ? naming(thingOf(waiting))
        : unused("Assign Driver", "Fahrer zuweisen", labelsOf(model, "command"));
    // The status of the order is there already in most Models that have a Read Model.
    const seen: Words = model.elements.some((e) => e.kind === "read_model")
        ? { en: "a list of past orders", de: "eine Liste früherer Bestellungen" }
        : { en: "the status of the order", de: "den Status der Bestellung" };
    return [
        whenever(
            event
                ? { en: `${en(thingOf(event))} happens`, de: `${de(thingOf(event))} passiert` }
                : { en: "an order is placed", de: "eine Bestellung aufgegeben wird" },
            replace,
        ),
        offer("Read Model", {
            en: say`${actor ? en(thingOf(actor)) : replace("the customer")} sees ${replace(seen.en)}.`,
            de: say`${actor ? de(thingOf(actor)) : replace("der Kunde")} sieht ${replace(seen.de)}.`,
        }),
        offer("Component", {
            en: say`the component ${replace("Delivery")} handles ${replace(command.en)}.`,
            de: say`die Komponente ${replace("Lieferung")} behandelt ${replace(command.de)}.`,
        }),
        offer("Hot Spot", {
            en: say`Hot Spot: ${replace("what happens when the oven breaks down")}?`,
            de: say`Hot Spot: ${replace("was passiert, wenn der Ofen ausfällt")}?`,
        }),
    ];
}

/** A private Domain Event triggers no Policy, here or in another Model. */
const mayTrigger = (e: Element) => e.kind === "domain_event" && !e.private && !e.original?.private;

const whenever = (happens: Words, part: (text: string) => Sentence[number]): Offer =>
    offer("Policy", {
        en: say`whenever ${part(happens.en)}, ${replace("the kitchen bakes the pizza")}.`,
        de: say`immer wenn ${part(happens.de)}, ${replace("backt die Küche die Pizza")}.`,
    });

function inComponent(model: Model, component: Element): Offer[] {
    const { id, label } = component;
    const its = thingOf(component);
    // Everything about its state is dictated at the original.
    if (component.reference) return belongsHere(component);
    const keepsData = !aggregateDetails(model, id)?.keepsNoData;
    const unassigned = model.elements.find(
        (e) => e.kind === "command" && e.handledBy === id && serviceWith(model, e.id) === undefined,
    );
    const taken = namesIn(model, id);
    const entity = unused("Order Line", "Bestellzeile", taken);
    const service = unused("Checkout", "Kasse", taken);
    return [
        ...(keepsData
            ? [
                  offer("Entity", {
                      en: say`${en(its)} has an entity ${replace(entity.en)}.`,
                      de: say`${de(its)} hat eine Entity ${replace(entity.de)}.`,
                  }),
              ]
            : []),
        valueObject(model, component),
        domainService(model, component),
        ...(unassigned
            ? [
                  offer("Application Service", {
                      en: say`the application service ${replace(service.en)} has ${en(thingOf(unassigned))}.`,
                      de: say`der Application Service ${replace(service.de)} hat ${de(thingOf(unassigned))}.`,
                  }),
              ]
            : []),
        ...(keepsData
            ? [factory(model, component, findThing(model, id), label)]
            : factoryOfValueObject(model, component)),
        ...(keepsData && !aggregateDetails(model, id)?.fields && mayKeepNoData(model, id)
            ? [offer("No data", { en: say`${en(its)} keeps no data.`, de: say`${de(its)} speichert keine Daten.` })]
            : []),
    ];
}

/** A Policy keeps no data, so it has no Entity. */
const inPolicy = (model: Model, policy: Element): Offer[] => [
    valueObject(model, policy),
    domainService(model, policy),
    ...factoryOfValueObject(model, policy),
];

function valueObject(model: Model, owner: Element): Offer {
    const name = unused("Line Item", "Position", namesIn(model, owner.id));
    return offer("Value Object", {
        en: say`${en(thingOf(owner))} has a value object ${replace(name.en)} with ${replace("a quantity and a price")}.`,
        de: say`${de(thingOf(owner))} hat ein Value Object ${replace(name.de)} mit ${replace("einer Menge und einem Preis")}.`,
    });
}

function domainService(model: Model, owner: Element): Offer {
    const name = unused("Pricing", "Preisberechnung", namesIn(model, owner.id));
    return offer("Domain Service", {
        en: say`${en(thingOf(owner))} has a domain service ${replace(name.en)}.`,
        de: say`${de(thingOf(owner))} hat einen Domain Service ${replace(name.de)}.`,
    });
}

/** `created` is neuter or feminine: an aggregate, a Value Object or an Entity. */
function factory(model: Model, owner: Element, created: Thing, name: string): Offer {
    const own = unused(`${oneLine(name)} Factory`, `${oneLine(name)} Factory`, namesIn(model, owner.id));
    return offer("Factory", {
        en: say`${en(thingOf(owner))} has a factory ${replace(own.en)} that creates ${en(created)}.`,
        de: say`${de(thingOf(owner))} hat eine Factory ${replace(own.de)}, die ${de(created)} erzeugt.`,
    });
}

/** Without an aggregate, a factory can only create a Value Object that is there. */
function factoryOfValueObject(model: Model, owner: Element): Offer[] {
    const created = dddElementsOf(model, owner.id).find((d) => d.kind === "value_object");
    return created ? [factory(model, owner, findThing(model, created.id), created.name)] : [];
}

/** Nobody designs the inside of a System here, so there is only what goes into it and what comes out. */
function inSystem(model: Model, system: Element): Offer[] {
    const its = thingOf(system);
    const name = unused("Clean Oven", "Ofen reinigen", labelsOf(model, "command"));
    const event = unused("Oven Broken", "Ofen ausgefallen", labelsOf(model, "domain_event"));
    // From an Outcome, nothing comes back.
    const handled = model.elements.find((e) => e.handledBy === system.id && e.role !== "outcome");
    return [
        offer("Command", {
            en: say`${en(its)} handles the command ${replace(name.en)}.`,
            de: say`${de(its)} behandelt das Command ${replace(name.de)}.`,
        }),
        ...(handled
            ? [
                  offer("Domain Event", {
                      en: say`${en(thingOf(handled))} results in the domain event ${replace(event.en)}.`,
                      de: say`${de(thingOf(handled))} führt zum Domain Event ${replace(event.de)}.`,
                  }),
              ]
            : []),
        offer("Hot Spot", {
            en: say`Hot Spot for ${en(its)}: ${replace("what happens when it breaks down")}?`,
            de: say`Hot Spot für ${de(its)}: ${replace("was passiert, wenn es ausfällt")}?`,
        }),
    ];
}

// ---------- A box inside a Component or Policy ----------

interface Box {
    /** As in `insideBoxes`. */
    id: string;
    about: string;
    offers: Offer[];
}

function boxesOf(model: Model, { application, undecidedServices, domain, from }: Inside): Box[] {
    const { aggregate, repository } = domain;
    const box = (id: string, offers: Offer[], about = en(findThing(model, id))): Box => ({ id, about, offers });
    return [
        ...application.services.map((service) =>
            service.from
                ? box(service.id, aboutOperations(called(service)), `the application service ${oneLine(service.name)}`)
                : box(service.id, [
                      ownOperation(model, service.id, service.ownOperations, "Print Receipt", "Beleg drucken"),
                      ...aboutOperations([...called(service), ...owned(model, service.ownOperations)]),
                  ]),
        ),
        ...[...undecidedServices, ...domain.services].map((service) =>
            box(service.id, [
                ownOperation(model, service.id, service.ownOperations, "Calculate Discount", "Rabatt berechnen"),
                ...aboutOperations(owned(model, service.ownOperations)),
            ]),
        ),
        ...(aggregate
            ? [
                  {
                      ...box(from.id, from.reference ? [] : aboutAggregate(model, from, aggregate)),
                      id: aggregate.id,
                  },
              ]
            : []),
        ...[...domain.entities, ...domain.valueObjects].map((d) =>
            box(d.id, [
                ...another(d.fields, findThing(model, d.id), HAS),
                invariant(findThing(model, d.id), d.kind === "entity", d.rules),
                ownOperation(model, d.id, d.ownOperations, "Increase Quantity", "Menge erhöhen"),
                ...aboutOperations(owned(model, d.ownOperations)),
            ]),
        ),
        ...domain.factories.map((f) => {
            const its = findThing(model, f.id);
            return box(f.id, [
                ...another(f.inputs, its, TAKES),
                ...aboutOperations([{ words: { en: en(its), de: de(its) }, dictated: f.dictated, isFactory: true }]),
            ]);
        }),
        ...(repository
            ? [
                  box(
                      repository.id,
                      aboutRepository(model, from, repository.finders),
                      `the repository of ${en(thingOf(from))}`,
                  ),
              ]
            : []),
    ];
}

function aboutAggregate(
    model: Model,
    component: Element,
    { fields, rules, onlyOne, ownOperations }: NonNullable<Inside["domain"]["aggregate"]>,
): Offer[] {
    const its = findThing(model, component.id);
    return [
        ...another(fields, its, HAS),
        invariant(its, true, rules),
        ownOperation(model, component.id, ownOperations, "Change Quantity", "Menge ändern"),
        ...aboutOperations(owned(model, ownOperations)),
        ...(onlyOne
            ? []
            : [
                  offer("Only one", {
                      en: say`there is only one ${its.noun.en} ${its.name}.`,
                      de: say`es gibt nur ein einziges ${its.noun.de} ${its.name}.`,
                  }),
              ]),
    ];
}

function aboutRepository(model: Model, component: Element, finders: OwnOperation[]): Offer[] {
    const its = thingOf(component);
    const [finder] = finders;
    // A Read Model takes the place of a Finder there.
    if (component.reference || isEventSourced(model, component.id)) return [];
    return [
        offer("Finder", {
            en: say`the repository of ${en(its)} can find ${replace("all that are older than a day")}.`,
            de: say`das Repository ${de(its, "genitive")} kann ${replace("alle finden, die älter als ein Tag sind")}.`,
        }),
        ...(finder
            ? [
                  offer("Business Rule", {
                      en: say`the finder ${oneLine(finder.name)} finds only ${replace("those that are paid")}.`,
                      de: say`der Finder ${oneLine(finder.name)} findet nur ${replace("bezahlte")}.`,
                  }),
              ]
            : [
                  offer("Storage Style", {
                      en: say`${en(its)} is event-sourced.`,
                      de: say`${de(its)} ist event-sourced.`,
                  }),
              ]),
    ];
}

/** An Invariant of a Value Object needs no Rejection. */
function invariant(its: Thing, isRejected: boolean, rules: BusinessRule[] = []): Offer {
    if (!isRejected) {
        // The first one may be there already.
        const limit =
            rules.length > 0 ? { en: "at most 10", de: "höchstens 10" } : { en: "at least 1", de: "mindestens 1" };
        return offer("Invariant", {
            en: say`${en(its)} always has ${replace(`a quantity of ${limit.en}`)}.`,
            de: say`${de(its)} hat immer ${replace(`eine Menge von ${limit.de}`)}.`,
        });
    }
    const rejections = rules.flatMap((r) => r.rejection ?? []);
    const name = unused("Too Many Lines", "Zu viele Zeilen", rejections);
    return offer("Invariant", {
        en: say`${en(its)} always has ${replace("at most 20 lines")}, otherwise reject with ${replace(name.en)}.`,
        de: say`${de(its)} hat immer ${replace("höchstens 20 Zeilen")}, sonst lehne mit ${replace(name.de)} ab.`,
    });
}

/** A new operation of a service, an aggregate, an Entity or a Value Object. */
function ownOperation(model: Model, owner: string, own: OwnOperation[], english: string, german: string): Offer {
    const commands = model.elements.filter((e) => e.kind === "command" && e.handledBy === owner);
    // An aggregate has a computed operation with the name of each Command.
    const name = unused(english, german, [...own.map((o) => o.name), ...commands.map((c) => c.label)]);
    const its = findThing(model, owner);
    return offer("Operation", {
        en: say`${en(its)} has an operation ${replace(name.en)}.`,
        de: say`${de(its)} hat eine Operation ${replace(name.de)}.`,
    });
}

// ---------- An operation, whoever has it ----------

/** An operation on which steps, Business Rules and Rejections can be dictated. */
interface Operation {
    /** What a sentence starts with. */
    words: Words;
    dictated: Dictated;
    /** For what a Policy does: when. */
    on?: Words;
    /** Dictated, and nothing says what it returns: for a Value Object it is known. */
    returnsNothing?: boolean;
    /** A factory is an operation itself, so it refuses, and nobody else refuses it. */
    isFactory?: true;
}
type Words = { en: string; de: string };

const naming = (thing: Thing): Words => ({ en: en(thing), de: de(thing) });

/** The operations of a service that are computed from its Commands, or from the Domain Events of a Policy. */
const called = ({ operations }: ApplicationService): Operation[] =>
    operations.map(({ from, input, dictated }) => ({
        words: naming(thingOf(from)),
        dictated,
        ...(input.kind === "domain_event" && {
            on: { en: `for ${en(thingOf(input))}`, de: `beim ${thingOf(input).noun.de} ${thingOf(input).name}` },
        }),
    }));

const owned = (model: Model, own: OwnOperation[]): Operation[] =>
    own.map(({ id, dictated, result }) => ({
        words: naming(findThing(model, id)),
        dictated,
        returnsNothing: result === undefined,
    }));

/**
 * What can be said about one of the operations: the first on which nothing is dictated yet. If there are several, the
 * name of it is a part to replace.
 */
function aboutOperations(operations: Operation[]): Offer[] {
    const operation = operations.find((o) => Object.keys(o.dictated).length === 0) ?? operations[0];
    if (!operation) return [];
    const { words, on, dictated, returnsNothing, isFactory } = operation;
    const part = (text: string) => (operations.length > 1 ? replace(text) : text);
    // A Policy has one operation for each Domain Event, so that is what differs.
    const its = on ? words : { en: part(words.en), de: part(words.de) };
    const when = on && { en: part(on.en), de: part(on.de) };
    const steps = offer("Steps", {
        en: when
            ? say`${its.en} works like this ${when.en}: first ${replace("check the order")}, then ${replace("continue")}.`
            : say`${its.en} works like this: first ${replace("check the quantity")}, then ${replace("save it")}.`,
        de: when
            ? say`${its.de} läuft ${when.de} so ab: zuerst ${replace("die Bestellung prüfen")}, dann ${replace("weitermachen")}.`
            : say`${its.de} läuft so ab: zuerst ${replace("die Menge prüfen")}, dann ${replace("speichern")}.`,
    });
    if (when) {
        return [
            steps,
            offer("Business Rule", {
                en: say`${its.en} applies ${when.en} only if ${replace("the order is paid")}.`,
                de: say`${its.de} gilt ${when.de} nur, wenn ${replace("die Bestellung bezahlt ist")}.`,
            }),
        ];
    }
    const taken = [...(dictated.rejections ?? []), ...(dictated.rules ?? []).flatMap((r) => r.rejection ?? [])];
    const rejection = unused("Shop Closed", "Laden geschlossen", taken);
    return [
        steps,
        offer("Business Rule", {
            en: say`${its.en} is allowed only ${replace("during opening hours")}.`,
            de: say`${its.de} ist nur ${replace("während der Öffnungszeiten")} erlaubt.`,
        }),
        offer("Rejection", {
            en: say`${its.en} ${isFactory ? "refuses" : "is rejected"} with ${replace(rejection.en)}.`,
            de: isFactory
                ? say`${its.de} lehnt mit ${replace(rejection.de)} ab.`
                : say`${its.de} wird mit ${replace(rejection.de)} abgelehnt.`,
        }),
        ...(returnsNothing
            ? [
                  offer("Result", {
                      en: say`${its.en} returns ${replace("an amount of money")}.`,
                      de: say`${its.de} liefert ${replace("einen Geldbetrag")}.`,
                  }),
              ]
            : []),
    ];
}

// ---------- A Command, Domain Event or Read Model ----------

function aboutElement(model: Model, element: Element): Offer[] {
    const its = thingOf(element);
    const reacts = mayTrigger(element)
        ? [whenever({ en: `${en(its)} happens`, de: `${de(its)} passiert` }, (text) => text)]
        : [];
    if (element.reference) return [...reacts, ...belongsHere(element)];
    const what =
        element.kind === "command"
            ? aboutCommand(model, element)
            : element.kind === "read_model"
              ? aboutReadModel(model, element)
              : [...sameFields(model, element), ...reacts];
    return [
        ...another(element.fields, its, element.kind === "read_model" ? SHOWS : CARRIES),
        ...what,
        ...(isDescribedHere(model, element) ? [] : [fromAnotherModel(its)]),
    ];
}

/** What the application knows about an Actor: first their ID, and under a name that is free. */
function aboutActor(actor: Element): Offer[] {
    const its = thingOf(actor);
    const names = namesOf(actor.fields);
    const field = [
        {
            en: `the ${its.name} ID`,
            de: `die ${its.name}-ID`,
            names: [`${its.name} ID`, `${its.name}-ID`].map((name) => name.toLowerCase()),
        },
        {
            en: "an email address (text)",
            de: "eine E-Mail-Adresse (Text)",
            names: ["email address", "e-mail-adresse"],
        },
    ].find((f) => !f.names.some((name) => names.includes(name)));
    if (!field) return [];
    return [
        offer("Field", {
            en: say`${en(its)} is known by ${replace(field.en)}.`,
            de: say`${de(its)} ist über ${replace(field.de)} bekannt.`,
        }),
    ];
}

/** What is dictated on a Command is shown only once a Component handles it. */
function aboutCommand(model: Model, command: Element): Offer[] {
    if (elementWith(model, command.handledBy)?.kind !== "component") return [];
    const place = { of: command.id };
    const read = new Set(originsOf(model, command)?.reads);
    return [
        ...aboutOperations([{ words: naming(thingOf(command)), dictated: dictatedOn(model, place) }]),
        ...alsoReturns(model, command),
        ...alsoReturnsUnstored(model, command),
        ...alsoUses(model, command, read),
    ];
}

/** Only the aggregate can generate something, so there has to be one. */
function alsoReturns(model: Model, command: Element): Offer[] {
    const { keepsNoData, fields } = aggregateDetails(model, command.handledBy!) ?? {};
    // The field would have to be added at the original.
    if (keepsNoData || elementWith(model, command.handledBy)?.reference) return [];
    const code = unused(
        "confirmation code",
        "Bestätigungscode",
        namesAt(command, fields, unstoredBy(model, command.id)),
    );
    const its = thingOf(command);
    return [
        offer("Returned Value", {
            en: say`${en(its)} also returns ${replace(`a newly generated ${code.en} (text)`)}.`,
            de: say`${de(its)} liefert auch ${replace(`einen neu erzeugten ${code.de} (Text)`)} zurück.`,
        }),
    ];
}

/** The names that a value which the Command returns can't have. */
const namesAt = (command: Element, stored: Field[] = [], unstored: Field[] = []): string[] =>
    [...stored, ...(command.fields ?? []), ...unstored].map((f) => f.name);

/** A value that nobody stores. A Component that keeps no data has no other ones, so nobody has to say it there. */
function alsoReturnsUnstored(model: Model, command: Element): Offer[] {
    const { keepsNoData, fields } = aggregateDetails(model, command.handledBy!) ?? {};
    const names = namesAt(command, fields, unstoredBy(model, command.id));
    const its = thingOf(command);
    const what = "Returned Value, not stored";
    if (keepsNoData) {
        const total = unused("total", "Gesamtbetrag", names);
        return [
            offer(what, {
                en: say`${en(its)} also returns ${replace(`a newly calculated ${total.en} (amount of money)`)}.`,
                de: say`${de(its)} liefert auch ${replace(`einen neu berechneten ${total.de} (Geldbetrag)`)} zurück.`,
            }),
        ];
    }
    const code = unused("access code", "Zugangscode", names);
    return [
        offer(what, {
            en: say`${en(its)} also returns ${replace(`a newly generated ${code.en} (text)`)}, which is not stored.`,
            de: say`${de(its)} liefert auch ${replace(`einen neu erzeugten ${code.de} (Text)`)} zurück, der nicht gespeichert wird.`,
        }),
    ];
}

function alsoUses(model: Model, command: Element, read: ReadonlySet<Element>): Offer[] {
    const other = model.elements.find((e) => e.kind === "read_model" && !e.original?.removed && !read.has(e));
    if (!other) return [];
    const words = naming(thingOf(other));
    return [
        offer("Read Model", {
            en: say`${en(thingOf(command))} also checks ${replace(words.en)}.`,
            de: say`${de(thingOf(command))} prüft auch ${replace(words.de)}.`,
        }),
    ];
}

/** Each Domain Event that updates a Read Model does it in steps. */
function aboutReadModel(model: Model, readModel: Element): Offer[] {
    const events = eventsAt(model, readModel.id);
    const isOpen = (on: string) => !dictatedOn(model, { of: readModel.id, on }).steps;
    const event = elementWith(model, events.find(isOpen) ?? events[0]);
    if (!event) return [];
    const part = (text: string) => (events.length > 1 ? replace(text) : text);
    const its = thingOf(readModel);
    return [
        offer("Steps", {
            en: say`when ${part(`${en(thingOf(event))} happens`)}, ${en(its)} ${replace("gets a new line")}.`,
            de: say`wenn ${part(`${de(thingOf(event))} passiert`)}, bekommt ${de(its)} ${replace("eine neue Zeile")}.`,
        }),
    ];
}

/** A Domain Event can take over the fields of its Command, unless it has them all. */
function sameFields(model: Model, event: Element): Offer[] {
    const command = elementWith(model, event.resultsFrom);
    const names = namesOf(event.fields);
    if (!command?.fields?.some((f) => !names.includes(f.name.toLowerCase()))) return [];
    const words = naming(thingOf(command));
    return [
        offer("Same fields", {
            en: say`${en(thingOf(event))} carries the same fields as ${replace(words.en)}.`,
            de: say`${de(thingOf(event))} enthält dieselben Felder wie ${replace(words.de)}.`,
        }),
    ];
}

/** Whether this Model says how the Element is produced, handled or updated, which a reference would take away. */
function isDescribedHere(model: Model, { id, kind, handledBy, resultsFrom }: Element): boolean {
    switch (kind) {
        case "command":
            return (
                !elementWith(model, handledBy)?.systemUnderDesign || model.elements.some((e) => e.resultsFrom === id)
            );
        case "domain_event":
            return !!resultsFrom || eventOriginOf(model, id) !== undefined;
        default:
            return eventsAt(model, id).length > 0;
    }
}

/** The page doesn't know the other Models of the Room, so their Titles aren't offered. */
const fromAnotherModel = (its: Thing): Offer =>
    offer("Reference to another Model", {
        en: say`${en(its)} is the one from the Model ${replace("Order a Pizza")}.`,
        de: say`${de(its)} ist das aus dem Model ${replace("Order a Pizza")}.`,
    });

/** If the original is gone or private, the red text says it already. An Outcome that belongs here would no longer leave the process. */
const belongsHere = (element: Element): Offer[] => {
    const its = thingOf(element);
    if (isWithheld(element.original) || (element.kind === "command" && element.role === "outcome")) return [];
    return [
        offer("End of the reference", {
            en: say`${en(its)} now belongs to this Model.`,
            de: say`${de(its)} gehört jetzt zu diesem Model.`,
        }),
    ];
};

// ---------- One more field ----------

/** Said with their type, so that no field is left undecided. The German ones are accusatives. */
const FIELDS = [
    { en: "a comment", de: "einen Kommentar", names: ["comment", "kommentar"] },
    { en: "a note", de: "eine Notiz", names: ["note", "notiz"] },
    { en: "a reason", de: "einen Grund", names: ["reason", "grund"] },
];

type FieldSentence = (its: Thing, field: Words) => Offer;
const CARRIES: FieldSentence = (its, field) =>
    offer("Optional field", {
        en: say`${en(its)} may also carry ${replace(field.en)}.`,
        de: say`${de(its)} kann auch ${replace(field.de)} enthalten.`,
    });
const SHOWS: FieldSentence = (its, field) =>
    offer("Field", {
        en: say`${en(its)} also shows ${replace(field.en)}.`,
        de: say`${de(its)} zeigt auch ${replace(field.de)}.`,
    });
const HAS: FieldSentence = (its, field) =>
    offer("Field", {
        en: say`${en(its)} also has ${replace(field.en)}.`,
        de: say`${de(its)} hat auch ${replace(field.de)}.`,
    });
const TAKES: FieldSentence = (its, field) =>
    offer("Input", {
        en: say`${en(its)} also takes ${replace(field.en)}.`,
        de: say`${de(its)} bekommt auch ${replace(field.de)}.`,
    });

const namesOf = (fields: Field[] = []) => fields.map((f) => f.name.toLowerCase());

/** One more field, under a name that is free; none if all of them are taken. */
function another(fields: Field[] | undefined, its: Thing, sentence: FieldSentence): Offer[] {
    const names = namesOf(fields);
    const field = FIELDS.find((f) => !f.names.some((name) => names.includes(name)));
    return field ? [sentence(its, { en: `${field.en} (text)`, de: `${field.de} (Text)` })] : [];
}

// ---------- Names that are free ----------

/**
 * The name in each language, with a number behind it if it is taken: the same name twice is not allowed. It is taken in
 * both languages if it is in one, because to Claude "Menge erhöhen" is the "Increase Quantity" that the Model has.
 */
function unused(english: string, german: string, taken: string[]): Words {
    const isTaken = (name: string) => taken.some((t) => t.toLowerCase() === name.toLowerCase());
    let free: Words = { en: english, de: german };
    for (let n = 2; isTaken(free.en) || isTaken(free.de); n++) free = { en: `${english} ${n}`, de: `${german} ${n}` };
    return free;
}

const labelsOf = (model: Model, kind: Element["kind"]) =>
    model.elements.filter((e) => e.kind === kind).map((e) => e.label);

const namesIn = (model: Model, owner: string) => dddElementsOf(model, owner).map((d) => d.name);
