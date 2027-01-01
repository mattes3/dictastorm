// The Blueprint (ADR 0017): the Models of one or more Bounded Contexts as one JSON file from which a coding agent builds one
// application. It is a format of its own, described by `schemas/blueprint/6.json`. A property added
// here is added and explained there too. The Models are in the order of their numbers, and every
// other list has a fixed order too, so the same Models and archetypes give a byte-identical file.

import { knownFields } from "./actors";
import type { BusinessRule, Dictated } from "./business-rules";
import { type Application, applicationOf, type ChosenModels, idIn, type Referrer } from "./chosen-models";
import {
    aggregateDetails,
    aggregateId,
    commandOperationId,
    isLinked,
    lookupId,
    type StorageStyle,
    shownLookup,
    withHeld,
} from "./ddd";
import { type EventOrigin, eventOriginOf } from "./event-origins";
import type { KnownImpliedField } from "./event-sourcing";
import { type Field, type IdReference, modelFrom, modelId, TYPE_NAMES } from "./fields";
import { fileSlug } from "./file-name";
import { gapId, gapsInEachType, gapsOfActorElsewhere, type Mark } from "./gaps";
import {
    type AggregateOperation,
    type DictatedElement,
    dictatedElementsOf,
    type Factory,
    type Inside,
    insideOfElement,
    insidesOf,
    type OwnAggregateOperation,
    type OwnOperation,
    type ServiceOperation,
} from "./insides";
import { type MissingInputs, missingInputs } from "./lookup-inputs";
import type { Element, ElementKind, Role } from "./model";
import type { Creation, KnownOrigin } from "./origins";
import { ARCHETYPES, type Archetype, crossingsOf, type Platform, platformOf, publishedIn } from "./platform";
import { projectionsOf, readModelsOfNoComponent } from "./read-models";
import { isWithheld, modelName, type Original, type RoomModel } from "./references";
import { undecidedIn } from "./undecided";
import { wholeOf } from "./whole-components";

/**
 * Version 6 is stable, as the versions before it were: a name that is in it never changes. The version rises only when existing readers
 * would break; an addition keeps it (ADR 0017).
 */
const SCHEMA_VERSION = 6;

/** Always the address at dictastorm.de, whichever server made the Blueprint. */
const SCHEMA_ADDRESS = `https://dictastorm.de/app/schemas/blueprint/${SCHEMA_VERSION}.json`;

/** For a coding agent that can't open the schema's address. */
const ABOUT = [
    "This Blueprint describes one application. 'eventStorming' says what happens in it: who issues which Command, what handles it, and which Domain Events result. 'ddd' says which objects inside each Component and each Policy do it. 'platforms' says how calls enter and leave the Components and Policies.",
    "'boundedContexts' is the top level of the application. A Bounded Context is a part of it in which each word has one meaning. It has one or more Models, and each Model says in 'boundedContext' where it belongs. In two Bounded Contexts, the same word may mean different things, so things with the same name there are not the same. All of them are parts of this one application with its one event bus, so there is no network between them. A Command that a Policy sends to a Component of another Bounded Context is still a direct call of that Component's Application Service. Only Commands, Domain Events, Read Models and IDs cross over from one to another, never an aggregate, an Entity or a Value Object. 'Default context' means that nobody has named that one yet: if you need a name for it, ask.",
    "A Bounded Context may have 'modules'. A Module is a chapter of the story that the Bounded Context tells, and groups what belongs together in the domain. A Component or a Policy in 'ddd' says in 'module' to which one it belongs. Without it, it belongs to none, and that is no gap. A Module has no rules of its own: what must hold at every moment stands in the Components.",
    "Each fact stands in one place. Other places refer to it by ID. 'from' names what something was computed from. Names and sentences are in the language of the people who made the Model.",
    "A Link is written at both ends, for example 'issuedBy' and 'issues'. Both always say the same.",
    "Marks say what is unknown. 'gap': the structure is undecided. Ask, don't invent. A call that reaches a gap fails with an error. 'steps not described': the structure is there, the logic isn't. Write the signature and a marked placeholder. 'mapping rule needed': the technology that 'topic' names is open on purpose. Follow the developer's mapping rules. If there is none, ask. For an event-sourced Component, 'database' also means its event store.",
    "A Hot Spot is an open question of the people who made the Model. Ask, don't invent. The code goes on there and is marked.",
    "An empty list means 'deliberately nothing'. A list that is missing without a mark means that nobody has said anything about it. That is no gap: add nothing.",
    "'fields' is the data that a Command, Domain Event or Read Model carries. A field is required unless it says 'optional', and holds several values if it says 'list'. A field with 'fields' of its own is a group. A field with 'holds' holds the Entity or Value Object with that ID.",
    "An Actor may have 'fields': what the application knows about whoever uses it as this Actor, e.g. their customer ID. They are never optional: somebody who isn't logged in is another Actor. Without 'fields', nobody has said that the application knows anything, and that is no gap. Actors with the same name are one Actor, also in several Bounded Contexts, and what one Model says about them holds in all. So each of them has all fields here, also those that a Model outside this Blueprint says. The gap 'two different types' means that the Models say two different types for one field, which then stands once for each type: ask which one is right, and until then take no value from it.",
    "A Component may take part in several processes, so several Models of one Bounded Context may show it. It is one Component. One of them has its original, and in the others it has 'refersTo' and stands only in 'eventStorming'. So 'components' of 'ddd' has it once, in the Model of its original, with its data and with the operations for the Commands of all these Models. The ID of each operation names the Model of its Command. The gap 'Command described twice' means that two of these Models have a Command of the same name for it, and nobody has said whether they are the same: ask.",
    "'refersTo' names the original of an Element: the same Element in another Model of these people. Its name is that of the original. Its fields, and how it is produced or handled, are described there only. The Links to an Element stand in the Model where they were made. So the original doesn't list who issues, sees or reacts to it in another Model: look at the Elements there that refer to it. If the original's Model isn't in this Blueprint, 'outsideThisExport' stands beside 'refersTo', 'model' names the Model, 'boundedContextName' names its Bounded Context, and the fields of the original stand here, and the 'lookup' of a Read Model. Treat such a Model like another System. 'referredToBy' lists the Models outside this Blueprint that use a Domain Event or a Command of it.",
    "At a field of type 'ID', 'refersTo' names the aggregate or Entity whose ID it is, in this Model or in another. Only the ID crosses over. If that is outside this Blueprint, 'refersToName' has its name.",
    "'role' says where the process starts ('trigger') and where it ends ('outcome').",
    "The System with 'systemUnderDesign' is the application to build, and the Components are its parts. Every other System is outside it. The only exception is one with 'boundedContext': it is that Bounded Context of this Blueprint, so it is a part of the application, and a Command to it goes through no Gateway. The gap 'original not named' at such a Command means that nobody has said which Command of that Bounded Context it is: ask. A Command without this gap goes there in two cases: its Model has no Components and gives only an overview, or the System is the Bounded Context of its own Model. Then nobody has said which Component handles it. Look in the Models of that Bounded Context, and ask if none of their Commands is clearly the one.",
    "Keep each Component and each Policy apart.",
    "A Component changes only its own data. Others learn about it through the event bus, and may read its Read Models directly. So an operation, a Policy or a Projection may read the Read Models of another Component or of none, but never updates them.",
    "An operation of an Application Service finds the aggregates and calls their operations. Then, in one transaction, it stores the changed and the ended aggregates in the repository and runs the Projections of their Domain Events that update Read Models of its own Component. For an event-sourced Component, these Projections may run right after the transaction instead. If another call has changed one of these aggregates in between, that change must not be lost. After the transaction it publishes those Domain Events in its 'publishes' that the aggregates handed to it. The others are needed only inside the Component, or nowhere. All this is the same for every such operation. So one that calls the operation of the aggregate that was computed from the same Command has neither 'steps' nor the mark 'steps not described': see that one.",
    "For a Policy, the operation issues the Commands in 'issues' instead. A Command that a Component in this Blueprint handles is then a direct call of that Component's Application Service. Every other one goes through a Gateway. The Command takes the fields with the same name and type from the Domain Event, also from inside a group, or from what the operation reads. 'origins' lists what these names don't tell. What is still open there has the gap 'origin unknown'. It stands once, at the operation for the first Domain Event that triggers the Policy. If only another Domain Event of the Policy has a required field, ask. An optional field without a source is left out.",
    "Something without 'from' was dictated, not computed. Its operations say in 'inputs' what they are called with and in 'result' what they return. An operation of a Value Object never changes it but returns a new one. An operation of an Entity is called only from inside its Component. A factory creates what 'creates' names. A finder of a repository returns the aggregates that its name and its Business Rules describe.",
    "Business Rules on an aggregate, an Entity or a Value Object are Invariants and always hold. Those on an operation apply to that operation only. 'steps' say in order how an operation works. If an operation of an Application Service calls the one of the aggregate that was computed from the same Command, the Business Rules, steps and Rejections stand only at the one it calls. If it calls dictated ones, each has its own.",
    "Rejections: a broken Business Rule leads to the Rejection that is named at the rule. If a rule says 'cannotBeBroken', breaking it is a technical error. If parsing would break an Invariant of a Value Object, that is 'invalid data'. An operation lists only Rejections that stand at no rule. Without such a list, none were dictated. After a Rejection nothing is stored or published. If a Policy issued the Command, a Rejection or 'not found' is only logged.",
    "Creation: 'onAggregate' says whether an operation 'creates' the aggregate, 'changes' an existing one, 'creates if missing', or 'ends' an existing one. An operation that creates one gives it a new ID made by the application, unless the Command has that ID. If it creates an Entity and the Command doesn't have its ID, the application makes that ID too. The operation of the aggregate makes these IDs itself, so its 'inputs' don't list them. 'creates if missing' starts with an aggregate that has only its ID and empty lists, and the Invariants are checked after the operation. 'result' is the ID of the aggregate, for a caller that can't know it before. 'alsoReturns' lists what the operation returns besides: values that this very operation has just generated or calculated, such as an API key or a price. One with the name of a field of the aggregate is that field. One that is no field of the aggregate, or whose Component keeps no data, exists only in this answer: never store or log it, and put it into no Domain Event and no Read Model. If the aggregate keeps something made from it, such as a hash, the steps say so. A Command never returns data that was there already. Read Models are for that. If an operation changes or ends an aggregate that doesn't exist, that is 'not found'. 'onlyOne' means that there is never more than one such aggregate. The application gives it a fixed ID, and nothing outside the Component needs it. If it has ended, the next operation that 'creates if missing' starts afresh, with the same fixed ID.",
    "Origins: 'inputs' of a computed operation of the aggregate name the place each one comes 'from'. An input that no field takes is there for the steps. 'reads' lists the Read Models that an operation of an Application Service takes data from, also those of another Component or of none. The aggregate and the Domain Events take the fields with the same name and type from the inputs, and a Domain Event also from the aggregate. A field that is a group or holds an Entity or a Value Object is put together in the same way from the fields inside it. A Value Object never leaves its Component or Policy as an object: another Component or a Policy that needs such data gets its fields as a group, and makes its own objects of them. 'origins' lists what these names don't tell. If 'from' there is the operation itself, that operation works the value out: it belongs to a Policy, or to a Component that keeps no data, so it has no aggregate. The gap 'origin unknown' means that nobody has said where a field comes from.",
    "Read Models: 'lookup' says how one is found, by its inputs or because there is 'onlyOne'. Whatever reads or updates a Read Model takes these inputs from its Command or Domain Event, by the same name and type, also from inside a group. One that isn't there is listed in its 'origins', with the Read Model in 'of' and the gap 'origin unknown': ask. The inputs are stored with the Read Model, also those that aren't among its fields. One that doesn't exist, or an entry that isn't in it, such as a pizza that isn't on the menu, is 'not found'. If the operation or a Projection in its transaction reads it, nothing is stored. With 'onlyOne' it exists from the start, with empty lists and without other values.",
    "Projections: there is one for each Read Model that a Domain Event updates. It makes the Read Model if there is none for these inputs yet. If the Read Model belongs to the Component that produces the Domain Event, it runs in the same transaction that stores the aggregate. If it fails, the Command fails too. Only for an event-sourced Component it may run right after that transaction. Every other Projection is run by the adapter that names it in 'runs', in a transaction of its own and before that adapter calls anything. If the Domain Event comes from the event bus, the Command has already succeeded then, and the Read Model is up to date only a little later, maybe after a Policy has reacted to the same Domain Event. A Projection uses only its Domain Event, the Read Model's own fields and the Read Models in its 'reads'. Fields with the same name and type come from there; 'origins' lists what these names don't tell. A field that neither these nor the steps mention stays as it is. If a step needs anything else, that is a gap: ask, and store nothing extra. A Read Model that belongs to no Component stands in 'readModels' of 'ddd'.",
    "A Domain Event without 'resultsFrom' says in 'origin' where it comes from: from outside, or it is a point in time, and 'when' says which one. The application then makes the Domain Event itself when that time is reached. One with 'refersTo' says it at its original.",
    "A Domain Event with 'private' never leaves the Component that produces it. It triggers no Policy, updates only Read Models of that Component, and is never published or handed to the outside. It still stands in 'handsOver' and 'resultsFrom'. While the Command it results from has the gap 'not assigned to a Component', nobody knows yet which Component that is, so no adapter runs its Projections. 'private' protects the Domain Event, not its data: a Read Model that it updates can be read by other Components and by Policies, and shown to Actors. If an Element of another Model refers to such a Domain Event, it has the gap 'original is private' and no fields: ask, and don't take the Domain Event from there.",
    "Platform Layer: 'platforms' has one entry per archetype, the sort of application to build. If there are several, all of them call the same Components and Policies. The 'adapters' of an entry refer to everything else by ID. One that receives something takes the raw data, parses it into a validated Value Object, calls the operations in 'calls' with it, and answers. Parsing checks what the fields say (type, required, allowed values) and the Invariants of the Value Objects it creates, but no other Business Rule. 'actor' names who uses the adapter. 'errors' has the code for each kind of error, and the mapping rules may choose others.",
    "What the Actor supplies: an adapter for a Command that an Actor issues, or with 'shows' for a Read Model that an Actor sees, may have 'origins'. It lists the fields of the Command, or the inputs of the 'lookup' of the Read Model, whose value is that of a field of this Actor: 'from' is the Actor, and 'fromField' is the name of their field. An entry with 'inside' is about a single field inside a group, an Entity or a Value Object: 'inside' names the fields around it, from the outermost one on, and in a list it holds for every entry. An entry without 'inside' is about the whole field. The application knows this value. Never take such a value from the request, and refuse the call if the Actor isn't logged in: otherwise somebody could act as somebody else, or see their data. 'leavesOut' lists the fields or inputs that this Actor doesn't give at all: the request has no place for them, and the Command is made, or the Read Model found, without them. 'leavesOutInside' lists single fields inside others in the same way. This Actor enters every other one, also every other one inside a group, so it comes from the request, or on a CLI from stdin, even if a field of the Actor has the same name. The only exceptions are the fields in 'origins' that have a gap and no 'from'. With 'origin unknown', nobody knows yet whether the field comes from the Actor, or two Models contradict each other about it, so ask, and don't take it from the request. With 'required, but left out', the Command or the 'lookup' requires a field that this Actor leaves out: ask whether it is optional or this Actor enters it. It stands in 'leavesOut' or 'leavesOutInside' too, unless it also has 'origin unknown', because another Model says something else. Two adapters for the same Command or Read Model may differ: go by the one for the Actor, and never by the other. How the application knows the Actor, e.g. from a session or a token, is up to the mapping rules.",
    "The answer to a Command contains the 'result' of its operation, if it has one, the values in its 'alsoReturns', and the Read Models in 'answersWith' as they are once the Projections of the Component are done. Only Read Models of the Component that handles the Command are there, because others may not be up to date yet. The Actor sees those on request. To find one of them, go by the adapter with 'shows' for the same Actor and Read Model: an input of the 'lookup' that comes from the Actor there comes from the Actor here too, never from the Command or the request. One in its 'leavesOut' or 'leavesOutInside' is left out here too, and one with a gap is a question here too. The Command or the 'result' has all other inputs. Without any of these, it only says that the Command is done. What a Policy triggers later is never in the answer. The answer to a Domain Event from outside only says that it has arrived. An adapter with 'shows' gives one Read Model on request. The request has the inputs of its 'lookup', apart from those that the Actor supplies or leaves out.",
    "On the archetype 'CLI', everything that something outside starts is a call of its own: a Command, a Read Model on request, a Domain Event from outside, a point in time. A 'stdin adapter' reads the data of a Command from stdin and writes the answer to stdout. An adapter of the kind 'stdout' reads the inputs of the 'lookup' from stdin in the same way, or nothing with 'onlyOne', and writes its Read Model to stdout. Errors go to stderr, with the exit code in 'errors'. Domain Events never appear on stdout.",
    "The whole application has one event bus. 'eventBus' lists what is published on it: only the Domain Events that a Read Model of another Component or of none, a Policy or something outside the application needs. An 'event subscription adapter' takes a Domain Event from there and either calls the operation of a Policy or runs the Projection of a Read Model of another Component or of none. If its Domain Event isn't in 'eventBus', nobody has decided yet which Component handles the Command that leads to it. Once its change is stored, a published Domain Event must not be lost, and a Projection must apply it only once, also if it arrives twice. An 'Inbound Event Adapter' receives a Domain Event from outside the application. A 'Scheduler' makes one when its point in time is reached. On a CLI, a 'call of its own' does that: something outside the program starts it at that time, e.g. cron. 'finishedBeforeProgramEnds' means that the program waits until the operation or the Projection is done. An 'Outbound Event Adapter' hands a Domain Event to the outside after its change is stored. If that Domain Event isn't on the event bus, the adapter that received or made it passes it on.",
    "A 'Gateway' is an interface to another System, or to a Model outside this Blueprint, with one operation per Command that a Policy sends there. A Command that an Actor sends straight to another System passes the application by, so nothing stands here for it. Nothing stands here either for what is still undecided or whose original was removed or is private.",
    "Left to the mapping rules, without a mark: how the code is divided into folders or packages, whether each Bounded Context becomes a package and how these packages avoid importing each other in a circle, whether a Module becomes a folder, the paths of a web application and the names of the calls of a CLI, the names in JSON and in messages, the names in the database, how to erase personal data (also while its aggregate still exists, and in copies elsewhere), the format of an ID, the interfaces for transactions and for storing Read Models, where the code goes that several Components or Policies share (such as the type of an ID, or a Gateway), sign-in and permissions, how to keep a published Domain Event from getting lost, and how a Projection applies each only once. If there is no mapping rule for one of these, ask about sign-in and permissions, how to erase personal data, how to keep a published Domain Event from getting lost, and how a Projection applies each only once. For the others, choose what is usual for the technology and list your choices.",
    "Repository: 'Find by ID' returns the aggregate with this ID, or none. 'Store' keeps what an operation has changed, also that the aggregate has ended. How it does that depends on the Storage Style.",
    "Storage Style: 'storageStyle' of an aggregate says how its repository keeps it. 'state-based': 'Store' keeps the current state in place of the one before, and 'Find by ID' reads it. 'event-sourced': the repository keeps only Domain Events. 'Store' appends all that the aggregate handed over in this operation, in their order, also those that are never published. It refuses if another call has appended some of the same aggregate in between. 'Find by ID' replays them: each one sets the fields with the same name and type, also inside a group or what a field holds, and what 'impliedFields' says for it. That is all that a replay does. It checks no Business Rule, runs no Projection and publishes nothing. 'impliedFields' lists the fields that follow from a Domain Event although it doesn't carry them as such: 'becomes' is a sentence that says what the field becomes. A field that is neither in a Domain Event nor implied is lost. It has the gap 'in no Domain Event': ask. If an operation changes several aggregates, all of them are stored or none. If the event store can't do that, ask. Don't store them one after the other. The Domain Events are kept as long as their aggregate exists, except for personal data that has to be erased. Once it has ended, the storage may delete them.",
    "Projections of an event-sourced Component: this is about those that update its own Read Models. If its Domain Events and these Read Models are in the same database, they run in the transaction that stores the aggregate, as for a state-based Component. If not, they run right after the Domain Events are appended, and the answer to the Command waits for them, so 'answersWith' stays as it is. Only an event-sourced Component may do this. If such a Projection fails, the Command has already succeeded, and its answer must not say that it failed. The Projection is repeated until it is done, also after the program was stopped, and applies each Domain Event only once.",
    "Ending: once an operation that 'ends' its aggregate is stored, the aggregate behaves as if it had never existed. 'Find by ID' and the finders don't return it. For an operation that 'changes' or 'ends' it, that is 'not found'. One that 'creates if missing' makes a new one, also with the same ID. The storage may delete all that it has of the aggregate, or keep the history, as long as the aggregate behaves like this. The Domain Events of the operation that ends it still run their Projections and are published like all others, so deleting must not lose them.",
    "An aggregate never gets a Command, only its fields.",
    "An aggregate and an Entity have an ID, made by the application, also if none of their fields is that ID. A Value Object has none and never changes: a new value replaces the old one.",
    "The fields of an aggregate or Entity say what it contains. Entities and aggregates never leave their Component. Others know only their ID.",
].join("\n");

interface Named {
    id: string;
    name: string;
    /** Left out for an Element that is neither a Trigger nor an Outcome. */
    role?: NonNullable<Role>;
    /** The ID of the original in another Model, for an Element that refers to one. */
    refersTo?: string;
    /** The original's Model isn't in the Blueprint. */
    outsideThisExport?: true;
    /** The name of the original's Model, if that isn't in the Blueprint. */
    model?: string;
    /** The name of that Model's Bounded Context; left out once the Model is erased. */
    boundedContextName?: string;
}

export interface BlueprintField {
    name: string;
    /** Left out for a group, and, with a mark, while it is undecided. */
    type?: string;
    /** The allowed values of a choice. */
    values?: string[];
    identifies?: string;
    /** The ID of the aggregate or Entity that an ID refers to; it may be in another Model. */
    refersTo?: string;
    /** What it refers to is in a Model that isn't in the Blueprint. */
    outsideThisExport?: true;
    /** The name of that aggregate or Entity, if its Model isn't in the Blueprint. */
    refersToName?: string;
    list?: true;
    optional?: true;
    /** The ID of the Entity or Value Object it holds. */
    holds?: string;
    /** The fields inside a group; left out, with a mark, while nobody has described them. */
    fields?: BlueprintField[];
    marks?: Mark[];
}

interface Handler extends Named {
    handles: string[];
    produces: string[];
    /** Component only: that it can't use its original, or is described twice. */
    marks?: Mark[];
}

export interface EventStormingSection {
    /** `fields`: what the application knows about them; left out, without a mark, while nobody has said it. */
    actors: (Named & { issues: string[]; sees: string[]; fields?: BlueprintField[] })[];
    commands: (Named & {
        issuedBy: string[];
        handledBy?: string;
        /** Left out while there are none. */
        referredToBy?: Referrer[];
        fields?: BlueprintField[];
        marks?: Mark[];
    })[];
    domainEvents: (Named & {
        resultsFrom?: string;
        /** Only for one that no Command produces; left out, with a mark, while nobody has said it. */
        origin?: { kind: (typeof EVENT_ORIGIN)[EventOrigin["origin"]]; when?: string };
        /** It never leaves the Component that produces it. */
        private?: true;
        updates: string[];
        triggers: string[];
        /** Left out while there are none. */
        referredToBy?: Referrer[];
        fields?: BlueprintField[];
        marks?: Mark[];
    })[];
    policies: (Named & { triggeredBy: string[]; issues: string[] })[];
    readModels: (Named & {
        /** Left out for one with its original in another Model: only the original has these Links. */
        builtFrom?: string[];
        seenBy: { actor: string; toIssue?: string }[];
        /** Only for one with its original in a Model that isn't in the Blueprint. */
        lookup?: BlueprintLookup;
        fields?: BlueprintField[];
        marks?: Mark[];
    })[];
    components: Handler[];
    /** `boundedContext` is the ID of the Bounded Context that the System is, if that is in the Blueprint. */
    systems: (Handler & { systemUnderDesign?: true; boundedContext?: string })[];
    hotSpots: { id: string; text: string; attachedTo?: string }[];
}

/** What every computed thing has: `from` is the ID of the Element it was computed from. */
interface Computed {
    id: string;
    from: string;
    name: string;
}

const ON_AGGREGATE = {
    creates: "creates",
    changes: "changes",
    creates_if_missing: "creates if missing",
    ends: "ends",
} as const satisfies Record<Creation, string>;

const EVENT_ORIGIN = {
    point_in_time: "point in time",
    outside: "outside",
} as const satisfies Record<EventOrigin["origin"], string>;

const STORAGE_STYLE = {
    state_based: "state-based",
    event_sourced: "event-sourced",
} as const satisfies Record<StorageStyle, string>;

/** What a field of the aggregate becomes when a Domain Event is replayed. */
interface BlueprintImpliedField {
    domainEvent: string;
    /** The name of the field. */
    field: string;
    /** The aggregate, or the Entity or Value Object inside it, that has the field. */
    of: string;
    /** The names of the groups that the field is in, from the outside; left out if it is in none. */
    inGroups?: string[];
    /** The sentence that Modelers dictated. */
    becomes: string;
}

/** Where an operation or a Projection takes a field from. */
interface BlueprintOrigin {
    /** The name of the field. */
    field: string;
    /** The aggregate or the Domain Event that has the field. */
    of: string;
    /** A Read Model, the Command, the aggregate, or the operation itself if there is no aggregate. Left out, with a mark, while nobody has said it. */
    from?: string;
    /** The name of the field there. Left out for the source as a whole; the aggregate then works the value out. */
    fromField?: string;
    marks?: Mark[];
}

/** A Business Rule, as the sentence that Modelers dictated. */
interface BlueprintRule {
    rule: string;
    /** The name of the Rejection that a broken rule leads to. */
    rejection?: string;
    cannotBeBroken?: true;
    marks?: Mark[];
}

/** What Modelers dictated on an operation. Each list is left out while nobody has dictated any. */
interface OperationDetails {
    rules?: BlueprintRule[];
    /** Left out, with a mark, while nobody has described them. */
    steps?: string[];
    /** Those that stand at no Business Rule. */
    rejections?: string[];
}

/** An operation that Modelers dictated. */
interface BlueprintOperation extends OperationDetails {
    id: string;
    name: string;
    /** Empty when it takes nothing. Left out while nobody has described them, with a mark, except at a finder. */
    inputs?: BlueprintField[];
    /** Left out when nobody said that it returns something. */
    result?: BlueprintField;
    /** Of an aggregate only. */
    handsOver?: string[];
    marks?: Mark[];
}

/** A Domain Service, or a service whose sort is undecided. */
interface BlueprintService {
    id: string;
    name: string;
    operations: BlueprintOperation[];
    marks?: Mark[];
}

/** An Entity or a Value Object that Modelers dictated. */
interface BlueprintDddElement {
    id: string;
    name: string;
    /** Left out, with a mark, while nobody has described them. */
    fields?: BlueprintField[];
    /** Its Invariants; left out while nobody has dictated any. */
    rules?: BlueprintRule[];
    /** Left out while nobody has dictated any. */
    operations?: BlueprintOperation[];
    marks?: Mark[];
}

/** How a Read Model is found: exactly one of the three. */
interface BlueprintLookup {
    onlyOne?: true;
    inputs?: BlueprintField[];
    marks?: Mark[];
}

/** What updates a Read Model when a Domain Event happens. */
interface BlueprintProjection {
    id: string;
    domainEvent: string;
    reads: string[];
    /** What Modelers said and the names don't tell; left out while there is none. */
    origins?: (Omit<BlueprintOrigin, "of"> & { of?: string })[];
    /** Left out, with a mark, while nobody has described them. */
    steps?: string[];
    marks?: Mark[];
}

/** `from` is the ID of the Read Model, which has the name and the fields. */
interface BlueprintReadModel {
    from: string;
    lookup: BlueprintLookup;
    projections: BlueprintProjection[];
}

/** What is inside a Component and a Policy alike; a Policy has nothing else. It has no ID, because nothing refers to it. */
interface BlueprintInside extends Omit<Computed, "id"> {
    /** The ID of the Module it belongs to; left out if there is none. */
    module?: string;
    application: {
        /** A dictated one has no `from`. */
        applicationServices: (Omit<Computed, "from"> & {
            from?: string;
            operations: (
                | (Computed &
                      OperationDetails & {
                          input: string;
                          /** For a Command, unless its fields are unknown or its Component keeps no data. */
                          onAggregate?: (typeof ON_AGGREGATE)[Creation];
                          /** The IDs of the Read Models it uses. Left out for a Command while that is unknown, and for a Policy while there are none. */
                          reads?: string[];
                          /** The ID of the aggregate it may have created. */
                          result?: BlueprintField;
                          /** What it returns besides: fields as the aggregate has them, then values that nobody stores. Left out while there is nothing. */
                          alsoReturns?: BlueprintField[];
                          /** What Modelers said and the names don't tell; left out while there is none. */
                          origins?: BlueprintOrigin[];
                          calls?: string[];
                          publishes?: string[];
                          issues?: string[];
                          marks?: Mark[];
                      })
                | BlueprintOperation
            )[];
        })[];
    };
    /** Left out while there are none. */
    undecidedServices?: BlueprintService[];
    domain: {
        valueObjects: BlueprintDddElement[];
        domainServices: BlueprintService[];
        factories: (BlueprintOperation & { creates: string })[];
    };
}

/** The inside of a Component: also its Read Models and the data it keeps. */
interface BlueprintComponent extends Omit<BlueprintInside, "application" | "domain"> {
    application: BlueprintInside["application"] & { readModels: BlueprintReadModel[] };
    domain: BlueprintInside["domain"] & {
        aggregate?: Computed & {
            onlyOne?: true;
            /** Always there, also if nobody has said it. */
            storageStyle: (typeof STORAGE_STYLE)[StorageStyle];
            /** Event-sourced only; left out while there are none. */
            impliedFields?: BlueprintImpliedField[];
            /** Left out, with a mark, while nobody has described them. */
            fields?: BlueprintField[];
            /** Its Invariants; left out while nobody has dictated any. */
            rules?: BlueprintRule[];
            marks?: Mark[];
            operations: (
                | (Computed &
                      OperationDetails & {
                          /** Left out while the Command has the Gap "no fields described". */
                          inputs?: Omit<BlueprintOrigin, "of">[];
                          handsOver: string[];
                          marks?: Mark[];
                      })
                | BlueprintOperation
            )[];
        };
        entities: BlueprintDddElement[];
        repository?: Computed & { operations: readonly string[]; finders: BlueprintOperation[] };
    };
}

export interface DddSection {
    /** One per Component that has its original here, in the order of the Model, with the operations of all Models. */
    components: BlueprintComponent[];
    /** One per Policy, in the order of the Model. */
    policies: BlueprintInside[];
    /** The Value Objects of a Read Model stand here, because a Read Model may belong to no Component. */
    valueObjects: (BlueprintDddElement & { belongsTo: string })[];
    /** The Read Models that belong to no Component. */
    readModels: BlueprintReadModel[];
}

export interface Blueprint {
    $schema: string;
    schemaVersion: number;
    about: string;
    /** In the order of their numbers, each with its Modules and the IDs of its Models. */
    boundedContexts: { id: string; name: string; modules: { id: string; name: string }[]; models: string[] }[];
    models: {
        id: string;
        title: string | null;
        boundedContext: string;
        eventStorming: EventStormingSection;
        ddd: DddSection;
    }[];
    /** The Platform Layer, once per archetype. */
    platforms: Platform[];
}

/**
 * The Blueprint of the chosen Models, as `choose` gives them. `outside` are the Room's other Models. The archetypes
 * decide only `platforms`, and their order doesn't show in it.
 */
export function blueprintOf(models: ChosenModels, archetypes: Archetype[] = ["web application"]): Blueprint {
    const application = applicationOf(models);
    const crossings = crossingsOf(models);
    const published = new Set(publishedIn(crossings));
    return {
        $schema: SCHEMA_ADDRESS,
        schemaVersion: SCHEMA_VERSION,
        about: ABOUT,
        boundedContexts: boundedContextsOf(models.chosen),
        models: models.chosen.map((m) => ({
            id: modelId(m.number),
            title: m.model.title,
            boundedContext: contextId(m.boundedContext),
            eventStorming: eventStorming(m, application),
            ddd: ddd(m, application, published),
        })),
        platforms: ARCHETYPES.filter((a) => archetypes.includes(a)).map((a) => platformOf(crossings, a)),
    };
}

const contextId = ({ number }: { number: number }): string => `b${number}`;
const moduleId = (context: { number: number }, module: number): string => `${contextId(context)}/mod${module}`;

/** The Bounded Contexts of these Models, which are in the order of their numbers. */
function boundedContextsOf(models: RoomModel[]): Blueprint["boundedContexts"] {
    const contexts = new Map(models.map(({ boundedContext }) => [boundedContext.number, boundedContext]));
    return [...contexts.values()]
        .toSorted((a, b) => a.number - b.number)
        .map((b) => ({
            id: contextId(b),
            name: b.name,
            modules: (b.modules ?? []).map((m) => ({ id: moduleId(b, m.number), name: m.name })),
            models: models.filter((m) => m.boundedContext.number === b.number).map((m) => modelId(m.number)),
        }));
}

/** The Blueprint as its file holds it. */
export const blueprintText = (blueprint: Blueprint): string => `${JSON.stringify(blueprint, null, 2)}\n`;

/** The file name of the Blueprint of a Model with this Title. */
export const blueprintFileName = (title: string | null): string => `${fileSlug(title)}.blueprint.json`;

/** Something that has fields and that Gaps name by its ID. */
type Owner = Pick<Element, "id" | "fields" | "original"> & { rules?: BusinessRule[] };

/** How the fields and the marks of the Model are written, on every Layer. */
function dataIn({ number, model }: RoomModel, application: Application) {
    const { gaps } = undecidedIn(model, application.has, application.designLevel);
    // What another Model of the Blueprint says about an Actor counts there, but it is marked here too.
    const shownToo = model.elements
        .filter((e) => e.kind === "actor")
        .flatMap((e) => [...gapsOfActorElsewhere(model, e).flatMap((its) => its.gaps), ...gapsInEachType(model, e)]);
    const toMark = [...new Map([...gaps, ...shownToo].map((gap) => [gapId(gap), gap])).values()];

    /** The marks of an owner, or of one of its fields or rules. */
    const marks = (owner: Owner, { field, rule }: { field?: Field; rule?: BusinessRule } = {}): { marks?: Mark[] } => {
        const found = toMark
            .filter((g) => g.element === owner.id && g.field === field?.id && g.rule === rule?.id)
            .map(({ reason }): Mark => ({ mark: "gap", reason }));
        return found.length > 0 ? { marks: found } : {};
    };

    /** The aggregate or Entity that an ID refers to. */
    const identified = ({ model: its = number, element, target }: IdReference) => ({
        refersTo: idIn(its)(element),
        ...(!application.has(its) && {
            outsideThisExport: true as const,
            ...(target && { refersToName: target.name }),
        }),
    });

    /** What the field holds, if that is in the Blueprint; a Command may return a field of a Component in another Model. */
    const holdsOf = ({ original }: Owner, { held }: Field): string | undefined => {
        if (!held || original) return undefined;
        const from = modelFrom(held.id);
        if (from === undefined) return idIn(number)(held.id);
        return application.has(from) ? held.id : undefined;
    };

    /** A field, with the fields inside it if it is a group. What an original's field holds is in no Component here, so it is written as a group. */
    const fieldIn =
        (owner: Owner) =>
        (f: Field): BlueprintField => ({
            name: f.name,
            ...(f.type && f.type !== "group" && { type: TYPE_NAMES[f.type] }),
            ...(f.allowedValues && { values: f.allowedValues }),
            ...(f.identifies && { identifies: f.identifies }),
            ...(f.refersTo && identified(f.refersTo)),
            ...(holdsOf(owner, f) && { holds: holdsOf(owner, f) }),
            ...(f.list && { list: true as const }),
            ...(f.optional && { optional: true as const }),
            ...(f.fields && { fields: f.fields.map(fieldIn(owner)) }),
            ...marks(owner, { field: f }),
        });

    /** What an operation is called with and what it returns; what is undecided about it as a whole is in its marks. */
    const called = ({ id, inputs, result }: Pick<OwnOperation, "id" | "inputs" | "result">) => {
        const written = (field: Field) => fieldIn({ id })(withHeld(model, [field])[0]!);
        return {
            ...(inputs && { inputs: inputs.map(written) }),
            ...(result && { result: written(result) }),
            ...marks({ id }),
        };
    };

    /**
     * The data of an owner: an empty list for none, and no list, with a mark, while nobody has described it. If its
     * original is in the Blueprint, the data stands only there.
     */
    const data = (owner: Owner): { fields?: BlueprintField[]; rules?: BlueprintRule[]; marks?: Mark[] } => {
        const { original } = owner;
        const isThere = original && !original.removed && application.has(original.model);
        const fields = original ? !isThere && owner.fields : owner.fields && withHeld(model, owner.fields);
        return {
            ...(fields && { fields: fields.map(fieldIn(owner)) }),
            ...(owner.rules && { rules: owner.rules.map((r) => ({ ...ruleIn(r), ...marks(owner, { rule: r }) })) }),
            ...marks(owner),
        };
    };

    /** How a Read Model is found. */
    const lookup = (e: Element): BlueprintLookup => {
        const { onlyOne, inputs } = shownLookup(model, e) ?? {};
        const { fields, marks } = data({ id: lookupId(e.id), fields: inputs, original: e.original });
        return { ...(onlyOne && { onlyOne }), ...(fields && { inputs: fields }), ...(marks && { marks }) };
    };
    return { data, called, fieldIn, lookup };
}

const ruleIn = ({ text, rejection, cannotBeBroken }: BusinessRule): BlueprintRule => ({
    rule: text,
    ...(rejection && { rejection }),
    ...(cannotBeBroken && { cannotBeBroken }),
});

const eventOrigin = (said: EventOrigin | undefined) =>
    said && { origin: { kind: EVENT_ORIGIN[said.origin], ...(said.when && { when: said.when }) } };

function eventStorming(roomModel: RoomModel, application: Application): EventStormingSection {
    const { number, model } = roomModel;
    const { elements, links } = model;
    const idOf = idIn(number);
    const { data, lookup } = dataIn(roomModel, application);
    const ofKind = (kind: ElementKind) => elements.filter((e) => e.kind === kind);
    const idsOf = (wanted: (e: Element) => boolean) => elements.filter(wanted).map((e) => idOf(e.id));

    /** The Elements of a kind that a Link leads to from `e`, or from which one leads to `e`. */
    const to = (e: Element, kind: ElementKind) => idsOf((x) => x.kind === kind && isLinked(model, e.id, x.id));
    const from = (e: Element, ...kinds: ElementKind[]) =>
        idsOf((x) => kinds.includes(x.kind) && isLinked(model, x.id, e.id));

    /** Where an original is that isn't in the Blueprint. */
    const outside = ({ model, title }: Original) => {
        const boundedContextName = application.contextNameOf(model);
        return {
            outsideThisExport: true as const,
            model: modelName(model, title),
            ...(boundedContextName !== undefined && { boundedContextName }),
        };
    };
    const named = (e: Element): Named => ({
        id: idOf(e.id),
        name: e.label,
        ...(e.role && { role: e.role }),
        ...(e.original && {
            refersTo: idIn(e.original.model)(e.original.element),
            ...(!application.has(e.original.model) && outside(e.original)),
        }),
    });
    // Only an original says who refers to it, because every reference leads there.
    const referredTo = (e: Element) => {
        const referredToBy = e.reference ? [] : application.referrersOf(number, e);
        return referredToBy.length > 0 && { referredToBy };
    };

    const handled = (handler: Element) => {
        const commands = new Set(ofKind("command").flatMap((c) => (c.handledBy === handler.id ? [c.id] : [])));
        return {
            handles: idsOf((e) => commands.has(e.id)),
            produces: idsOf((e) => e.kind === "domain_event" && !!e.resultsFrom && commands.has(e.resultsFrom)),
        };
    };

    /** The Actors who see the Read Model, once for each Command they issue based on it. */
    const seenBy = (readModel: Element) =>
        ofKind("actor").flatMap((actor) => {
            const seen = links.filter((l) => l.from === readModel.id && l.to === actor.id);
            const toIssue = elements.filter((e) => seen.some((l) => l.command === e.id));
            return [
                ...(seen.some((l) => !l.command) ? [{ actor: idOf(actor.id) }] : []),
                ...toIssue.map((command) => ({ actor: idOf(actor.id), toIssue: idOf(command.id) })),
            ];
        });

    return {
        actors: ofKind("actor").map((e) => ({
            ...named(e),
            issues: to(e, "command"),
            sees: from(e, "read_model"),
            // With what the Room's other Models say about them, also those outside: the coding agent would miss it.
            ...data({
                ...e,
                fields: e.fields || e.knownElsewhere ? knownFields(model, e).map((k) => k.field) : undefined,
            }),
        })),
        commands: ofKind("command").map((e) => ({
            ...named(e),
            issuedBy: from(e, "actor", "policy"),
            // applyChanges sends every Command to one System or Component, unless its original is in another Model.
            ...(e.handledBy && { handledBy: idOf(e.handledBy) }),
            ...referredTo(e),
            ...data(e),
        })),
        domainEvents: ofKind("domain_event").map((e) => ({
            ...named(e),
            ...(e.resultsFrom && { resultsFrom: idOf(e.resultsFrom) }),
            ...eventOrigin(eventOriginOf(model, e.id)),
            ...(e.private && { private: true as const }),
            updates: to(e, "read_model"),
            triggers: to(e, "policy"),
            ...referredTo(e),
            ...data(e),
        })),
        policies: ofKind("policy").map((e) => ({
            ...named(e),
            triggeredBy: from(e, "domain_event"),
            issues: to(e, "command"),
        })),
        readModels: ofKind("read_model").map((e) => ({
            ...named(e),
            ...(!e.reference && { builtFrom: from(e, "domain_event") }),
            seenBy: seenBy(e),
            ...(e.original && !e.original.removed && !application.has(e.original.model) && { lookup: lookup(e) }),
            ...data(e),
        })),
        components: ofKind("component").map((e) => ({ ...named(e), ...handled(e), ...data({ id: e.id }) })),
        systems: ofKind("system").map((e) => ({
            ...named(e),
            ...(e.systemUnderDesign && { systemUnderDesign: true as const }),
            ...(e.boundedContext &&
                application.hasContext(e.boundedContext) && { boundedContext: contextId(e.boundedContext) }),
            ...handled(e),
        })),
        hotSpots: ofKind("hot_spot").map((e) => ({
            id: idOf(e.id),
            text: e.label,
            ...(e.attachedTo && { attachedTo: idOf(e.attachedTo) }),
        })),
    };
}

/** `published`: the IDs of the Domain Events that Components publish. */
function ddd(roomModel: RoomModel, application: Application, published: ReadonlySet<string>): DddSection {
    const { model } = roomModel;
    const written = insidesIn(roomModel, application, published);
    const insides = insidesOf(model, application.designLevel);
    return {
        components: insides
            .filter((i) => i.from.kind === "component")
            // All of a Component stands at its original.
            .filter(({ from: { original } }) => !original || isWithheld(original) || !application.has(original.model))
            .map((inside) => {
                const whole = wholeOf(model, inside.from);
                if (inside.from.original || whole.model === model) return written.component(inside);
                const its = insidesIn({ ...roomModel, model: whole.model }, application, published);
                return its.component(insideOfElement(whole.model, whole.component)!);
            }),
        policies: insides.filter((i) => i.from.kind === "policy").map(written.policy),
        valueObjects: model.elements
            .filter((e) => e.kind === "read_model")
            .flatMap((e) =>
                dictatedElementsOf(model, e.id).map((d) => ({
                    ...written.dictated(d),
                    belongsTo: idIn(roomModel.number)(e.id),
                })),
            ),
        readModels: readModelsOfNoComponent(model).map(written.readModel),
    };
}

/** How the inside of a Component or a Policy of this Model is written. */
function insidesIn(roomModel: RoomModel, application: Application, published: ReadonlySet<string>) {
    const { number, model } = roomModel;
    const idOf = idIn(number);
    const { data, called, fieldIn, lookup } = dataIn(roomModel, application);
    const idsOf = (elements: Element[]) => elements.map((e) => idOf(e.id));

    const computed = (c: { id: string; from: Element; name: string }): Computed => ({
        id: idOf(c.id),
        from: idOf(c.from.id),
        name: c.name,
    });
    const stepsNotDescribed: { marks: Mark[] } = { marks: [{ mark: "steps not described" }] };
    const details = ({ rules, steps, rejections }: Dictated): OperationDetails & { marks?: Mark[] } => ({
        ...(rules && { rules: rules.map(ruleIn) }),
        ...(steps ? { steps: steps.map((s) => s.text) } : stepsNotDescribed),
        ...(rejections && { rejections }),
    });

    const operation = ({ dictated, ...o }: OwnOperation): BlueprintOperation => {
        const { marks = [], ...described } = called(o);
        const { marks: ofSteps = [], ...said } = details(dictated);
        // How a finder works is up to the repository.
        const all = [...marks, ...(o.finder ? [] : ofSteps)];
        return { id: idOf(o.id), name: o.name, ...described, ...said, ...(all.length > 0 && { marks: all }) };
    };
    const ownAggregateOperation = (o: OwnAggregateOperation) => {
        const { marks, ...described } = operation(o);
        return { ...described, handsOver: idsOf(o.handsOver), ...(marks && { marks }) };
    };
    const service = (s: { id: string; name: string; ownOperations: OwnOperation[] }): BlueprintService => ({
        id: idOf(s.id),
        name: s.name,
        ...data({ id: s.id }),
        operations: s.ownOperations.map(operation),
    });
    const factory = ({ creates, ...f }: Factory) => {
        const { id, name, ...described } = operation(f);
        return { id, name, creates: idOf(creates), ...described };
    };

    /**
     * A source. If its original is in another Model of the Blueprint, it has the ID there, so that everything that
     * reads it names the same one. An original outside stands only at the Element that refers to it.
     */
    const sourceId = ({ id, kind, original }: Element) => {
        if (original && !isWithheld(original) && application.has(original.model))
            return idIn(original.model)(original.element);
        return idOf(kind === "component" ? aggregateId(id) : id);
    };
    const originUnknown: { marks: Mark[] } = { marks: [{ mark: "gap", reason: "origin unknown" }] };
    /** What something needs to find a Read Model and doesn't have. */
    const notThere = ({ readModel, inputs }: MissingInputs): BlueprintOrigin[] =>
        inputs.map(({ name }) => ({ field: name, of: sourceId(readModel), ...originUnknown }));

    /**
     * What the operation creates and where its data comes from. What the inputs of the computed operation of the
     * aggregate say, isn't repeated here.
     */
    const origins = (
        { id, input, origins: known, calls, missing }: ServiceOperation,
        isComputed: (id: string) => boolean,
    ) => {
        if (!known) return {};
        const { creation, reads, result, dictated, inputs, unknown } = known;
        const alsoReturns = [
            ...withHeld(model, known.alsoReturns).map(fieldIn({ id: aggregateId(input.handledBy!) })),
            ...known.returnsUnstored.map(fieldIn({ id: commandOperationId(input.id) })),
        ];
        const hasInputs = inputs !== undefined && !!calls?.some(isComputed);
        const aggregate = idOf(aggregateId(input.handledBy!));
        const listed: BlueprintOrigin[] = [
            ...dictated
                .filter(({ from }) => !hasInputs || from.kind !== "read_model")
                .map(({ field, event, from, fromField }) => ({
                    field: field.name,
                    of: event ? idOf(event.id) : aggregate,
                    // A Component that keeps no data has no aggregate, so the operation itself works the value out.
                    from: aggregateDetails(model, from.id)?.keepsNoData ? idOf(id) : sourceId(from),
                    ...(fromField && { fromField: fromField.name }),
                })),
            ...(hasInputs ? [] : unknown.map(({ name }) => ({ field: name, of: aggregate, ...originUnknown }))),
            ...missing.flatMap(notThere),
        ];
        return {
            ...(creation && { onAggregate: ON_AGGREGATE[creation] }),
            // Without the fields of the Command, nobody knows yet whether it reads nothing.
            ...((inputs || reads.length > 0) && { reads: reads.map(sourceId) }),
            ...(result && { result: fieldIn({ id: result.id })(result) }),
            ...(alsoReturns.length > 0 && { alsoReturns }),
            ...(listed.length > 0 && { origins: listed }),
        };
    };

    /** Where the fields of the Commands come from that a Policy issues, if names and types don't tell it. */
    const issuedWith = ({ id, issuedWith: known, missing }: ServiceOperation) => {
        if (!known) return {};
        const listed: BlueprintOrigin[] = [
            ...known.dictated.map((o) => ({
                ...originIn(o),
                of: sourceId(o.command!),
                ...(o.from.kind === "policy" && { from: idOf(id) }),
            })),
            ...known.unknown.map(({ command, field }) => ({
                field: field.name,
                of: sourceId(command),
                ...originUnknown,
            })),
            ...missing.flatMap(notThere),
        ];
        return listed.length > 0 && { origins: listed };
    };

    /** Where a field comes from, apart from what has the field. */
    const originIn = ({ field, from, fromField }: KnownOrigin) => ({
        field: field.name,
        from: sourceId(from),
        ...(fromField && { fromField: fromField.name }),
    });
    const readModel = (e: Element): BlueprintReadModel => {
        return {
            from: idOf(e.id),
            lookup: lookup(e),
            projections: projectionsOf(model, e).map(({ id, event, reads, origins, steps }) => {
                const missing = missingInputs(model, e).filter((m) => m.carrier.id === event.id);
                const listed = [...origins.map(originIn), ...missing.flatMap(notThere)];
                return {
                    id: idOf(id),
                    domainEvent: idOf(event.id),
                    reads: reads.map(sourceId),
                    ...(listed.length > 0 && { origins: listed }),
                    ...details({ steps }),
                };
            }),
        };
    };

    /** `computedOnes`: the IDs of the operations of the aggregate that were computed, each from a Command. */
    const serviceOperation = (computedOnes: ReadonlySet<string>) => (o: ServiceOperation) => ({
        ...computed(o),
        input: idOf(o.input.id),
        ...origins(o, (id) => computedOnes.has(id)),
        ...(o.reads?.length && { reads: o.reads.map(sourceId) }),
        ...issuedWith(o),
        ...(o.calls && { calls: o.calls.map(idOf) }),
        ...(o.resultingEvents && { publishes: idsOf(o.resultingEvents).filter((id) => published.has(id)) }),
        ...(o.issues && { issues: idsOf(o.issues) }),
        // The one computed from the same Command has the same dictated on it, and each fact stands in one place. What
        // the Application Service does around it is described in `about`, so its steps are never unknown.
        ...(!o.calls?.some((id) => computedOnes.has(id)) && details(o.dictated)),
    });
    const aggregateOperation = (o: AggregateOperation) => ({
        ...computed(o),
        ...(o.inputs && {
            inputs: o.inputs.map(({ field, from, fromField }) => ({
                field: field.name,
                ...(from ? { from: sourceId(from) } : originUnknown),
                ...(fromField && { fromField: fromField.name }),
            })),
        }),
        handsOver: idsOf(o.handsOver),
        ...details(o.dictated),
    });
    const dictated = (d: DictatedElement) => ({
        id: idOf(d.id),
        name: d.name,
        ...data(d),
        ...(d.ownOperations.length > 0 && { operations: d.ownOperations.map(operation) }),
    });
    const implied = ({ event, field, of, groups, text }: KnownImpliedField): BlueprintImpliedField => ({
        domainEvent: idOf(event.id),
        field: field.name,
        of: idOf(of),
        ...(groups.length > 0 && { inGroups: groups }),
        becomes: text,
    });
    /** What a Component and a Policy have alike; a Policy has nothing else. */
    const sharedInside = ({ from, name, application, undecidedServices, domain }: Inside): BlueprintInside => ({
        from: idOf(from.id),
        name,
        ...(from.module !== undefined && { module: moduleId(roomModel.boundedContext, from.module) }),
        application: {
            applicationServices: application.services.map(({ id, from, name, operations, ownOperations }) => ({
                id: idOf(id),
                ...(from && { from: idOf(from.id) }),
                name,
                operations: [
                    ...operations.map(serviceOperation(new Set(domain.aggregate?.operations.map((o) => o.id)))),
                    ...ownOperations.map(operation),
                ],
            })),
        },
        ...(undecidedServices.length > 0 && { undecidedServices: undecidedServices.map(service) }),
        domain: {
            valueObjects: domain.valueObjects.map(dictated),
            domainServices: domain.services.map(service),
            factories: domain.factories.map(factory),
        },
    });
    const insideOfComponent = (inside: Inside): BlueprintComponent => {
        const shared = sharedInside(inside);
        const { aggregate, repository, entities } = inside.domain;
        return {
            ...shared,
            application: { ...shared.application, readModels: inside.application.readModels.map(readModel) },
            domain: {
                ...(aggregate && {
                    aggregate: {
                        ...computed(aggregate),
                        ...(aggregate.onlyOne && { onlyOne: true as const }),
                        storageStyle: STORAGE_STYLE[aggregate.storageStyle],
                        ...(aggregate.impliedFields.length > 0 && {
                            impliedFields: aggregate.impliedFields.map(implied),
                        }),
                        ...data({ ...aggregate, original: inside.from.original }),
                        operations: [
                            ...aggregate.operations.map(aggregateOperation),
                            ...aggregate.ownOperations.map(ownAggregateOperation),
                        ],
                    },
                }),
                entities: entities.map(dictated),
                ...shared.domain,
                ...(repository && {
                    repository: {
                        ...computed(repository),
                        operations: repository.operations,
                        finders: repository.finders.map(operation),
                    },
                }),
            },
        };
    };

    return { component: insideOfComponent, policy: sharedInside, dictated, readModel };
}
