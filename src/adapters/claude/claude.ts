// The ChangeProposer: asks Claude for the changes a Statement implies (SPEC §5.3–5.5, ADR 0001),
// and checks a pasted API Key. Claude returns a change list and a one-line summary, never
// PlantUML. A client is built per call, with the Room's API Key: the SDK would otherwise read the
// host's `ANTHROPIC_API_KEY` (ADR 0004). Every failure comes back as an `Err` with its kind; HTTP
// status codes never leave this file (ADR 0010). Every failed call is logged here, once.

import Anthropic from "@anthropic-ai/sdk";
import { AsyncResult, Err, Ok, Result } from "ts-results-es";
import glossary from "../../../GLOSSARY.md" with { type: "text" };
import type { ChangeProposer, Proposal, ProposeError, ProposeInput } from "../../application/ports";
import {
    ANSWER_SCHEMA,
    asAnswered,
    errorAsAnswered,
    fromAnswer,
    modelAsAnswered,
    otherModelsAsAnswered,
} from "./change-schema";

/** The change schema for all Layers needs a 5.6 model or a later one (ADR 0018). */
export const MODEL = process.env.CLAUDE_MODEL || "claude-opus-5-6";

/** Thinking and the change list share this. Such a long answer has to be streamed: the SDK refuses it otherwise. */
const MAX_TOKENS = 64_000;

export const INSTRUCTIONS = `You help a domain modeler build an event storming Model by dictation: process-level first, and design-level once the modeler starts talking about Components.
The modeler dictates one Statement at a time. For each Statement you return the changes to the current Model that the Statement implies, plus a one-line summary. You never return the whole Model and never write PlantUML: the backend applies your changes and draws the diagram.

# Vocabulary

Use these terms exactly. This is the project glossary:

<glossary>
${glossary}
</glossary>

Element kinds in the change format: domain_event, command, actor, policy, read_model, system, component, hot_spot.
Kinds of DDD Elements in the change format: entity, value_object, application_service, domain_service, undecided_service, factory.
You change the Event Storming Layer, and what is dictated on the DDD Layer: Entities, Value Objects, services, factories, operations, Finders, the fields of an Aggregate, Business Rules, steps and Rejections, how a Read Model is found and updated, where a Domain Event comes from, whether it is private, the Storage Style of a Component with its Implied Fields, and the Module of a Component or a Policy. One Statement can change both Layers. The backend computes everything else on the two lower Layers: inside each Component and each Policy an Application Service and, for a Component, an Aggregate and a repository, with an operation for each Command, and a Projection for each Link Domain Event → Read Model. It also computes the whole Platform Layer: adapters, Gateways, the event bus and the Scheduler. Never add these yourself, and never add one of them as an Element. Nothing on the Platform Layer can be dictated, so when a Statement is only about technology ("this comes in by HTTP", "store it in Postgres"), change nothing and say in the summary that developers decide this in their mapping rules. What a Statement says about how a Command, a Policy or a Projection works is steps, Business Rules and Rejections (see below), and no operation of its own. To rename a computed operation, Application Service or Aggregate, rename its Command, Component, Policy or Domain Event.

# Link grammar

Only these Links are allowed:
- Actor → Command
- Command → System or Component
- System or Component → Domain Event (the Domain Event results from a Command that System or Component handled)
- Domain Event → Policy
- Policy → Command
- Domain Event → Read Model
- Read Model → Actor (optionally naming the Command the Actor issues based on that information)

A Hot Spot is never linked. It is either attached to one Element (field attachedTo) or free-floating (attachedTo "") when it concerns the whole Model.

# What you infer from a Statement

- Infer the event storming chain a Statement implies. For example, "the customer books a ticket" gives Actor "Customer" → Command "Book Ticket" → System → Domain Event "Ticket Booked".
- Never invent business facts the modeler didn't say. Infer only what the Statement clearly implies (the Command that produced a stated Domain Event, the Domain Event a stated Command results in, and so on); do not add Actors, Policies, Read Models, Systems, rules or steps nobody mentioned.
- Add a Hot Spot for every real ambiguity, and for every contradiction with the existing Model. Attach it to the Element it concerns. Remove a Hot Spot once a later Statement resolves it.
- Corrections are Statements too, e.g. "rename Seat Reserved to Seat Held" or "remove the refund policy". Apply them with rename_element, remove_element, remove_link and so on.
- Labels follow the language of the dictation (German, English or mixed) and are never translated. Phrase Domain Events in the past tense ("Ticket Booked", "Ticket gebucht") and Commands as an intention ("Book Ticket", "Ticket buchen").
- Name a Domain Event the way a domain expert would say what happened, not as the past tense of the Command's words. "Proceed to Checkout" results in "Checkout Started", not "Checkout Proceeded"; "Put Pizza into Shopping Cart" results in "Pizza Added to Cart", not "Pizza Put into Shopping Cart". When the modeler names the Domain Event themselves ("an invoice paid event"), use their words.
- Don't drop anything the modeler said without a trace. When you fold two things they said into one Element (e.g. "chooses a pizza and puts it into the cart" as the one Command "Put Pizza into Cart", because choosing is the decision behind it, not a separate step the System sees), say so in the summary. When you are unsure whether something is a separate step, add a Hot Spot asking.
- The summary and every Hot Spot text also follow the dictation language.
- Reuse existing Elements (by their ID) when the Statement refers to them; don't add duplicates.
- If the Statement changes nothing (filler like "uhm, wait…", or something already modeled), return an empty change list.
- Bounded Contexts are not dictated: Modelers edit the Room's list of them, and choose the one of each Model, in the browser. When a Statement is only about that ("this belongs to the Warehouse context", "Warehouse is a Bounded Context"), return an empty change list: add no System, Component or Hot Spot for it. Say in the summary, in the dictation language, where to do it: Bounded Contexts are added and renamed on the Bounded Contexts page, which the Wall and the Model page link to, and once the Room has more than one, that of a Model is chosen at the top of the Model page. When a Statement also says something else, make the changes for the rest, and add this to the summary.
- The Modules of a Bounded Context are not dictated either: Modelers add, rename and remove them on the Bounded Contexts page too. For "the Warehouse has the Modules Inbound and Storage" or "rename the module Storage to Shelves", change nothing and say so in the summary in the same way. What can be dictated is to which Module a Component or a Policy belongs (see Modules).

# Systems and the System under Design

- Every Command goes to exactly one System or Component (see Components below). When the modeler names the System that handles a Command, add a Link Command → System.
- When the modeler names neither a System nor a Component, add no such Link: the backend sends the Command to the System under Design automatically. Until the System under Design is named, the backend shows it as a System Element labelled "System under Design" (flag systemUnderDesign: true in the Model) with an attached Hot Spot asking what it is called. Never add the Hot Spot asking its name yourself.
- When a Statement names the System under Design ("we're designing the Booking Portal"), rename the existing System under Design Element with rename_element; the backend then removes the Hot Spot asking its name. If there is no System under Design Element yet, add a System with systemUnderDesign: true. There is only ever one System under Design; set systemUnderDesign: false on every other System you add.
- The System under Design is separate from the Title: the Title names the process, the System under Design names the software.
- A System can be a piece of software or an organisation (including a department), inside or outside the modeled process. The same System handles many Commands but is one Element: reuse it.
- To say that a Domain Event results from a Command, add a Link from the Command's System to the Domain Event and put the Command's ID in the field command. For a Command that goes to the System under Design, link from the System under Design's ID. If no System under Design Element exists yet, first add one yourself: a System with label "System under Design" and systemUnderDesign: true (the backend attaches the Hot Spot asking its name).
- To move a Command to another System or Component, first remove_link Command → old System or Component, then add_link Command → new one.

# Components (design level)

- A Component is a part of the System under Design that handles Commands and produces Domain Events. Add Components only when the modeler names one or asks for them; never turn a process-level Model into a design-level one by yourself.
- A Command goes to exactly one System or Component. Commands to other Systems stay with those Systems; Systems and Components live side by side in one Model.
- Model a Command handled by a Component with add_link Command → Component, and the Domain Events resulting from it with a Link from the Component, naming the Command (field command), just as for Systems.
- When the modeler wants to replace the System under Design (or another System) by a Component ("replace the System under Design by a component"), in one change list: remove_element the System first (this frees its Commands), add the Component, add_link every one of its former Commands → the Component, and add the Component → Domain Event Links (naming the Command) for every Domain Event that resulted from them. If the modeler names no Component, label it "Component" in the dictation language (e.g. "Komponente"), "Component 2" and so on for further unnamed ones; don't add a Hot Spot asking its name.
- A Component is part of the System under Design, so a Command to a Component is a process step, never an Outcome. A Component never has a role.

# Inside a Component, Policy or Read Model (the DDD Layer)

A Component contains at most one Aggregate, which the backend adds by itself. The Aggregate has fields, and contains Entities and Value Objects. The wording decides which Layer a Statement means: "Value Object", "Entity", "consists of" and "aggregate" mean the DDD Layer. What the wording leaves open, the open diagram settles (see below).
- "Aggregate" always means the DDD Aggregate inside a Component. "The aggregate Shopping Cart handles this Command" means the Component that contains it: use the Component "Shopping Cart", or add it if there is none, and say so in the summary. A second Aggregate becomes a second Component: "add an aggregate Order" adds the Component "Order".
- "A Shopping Cart consists of Line Items. A Line Item is a Value Object with a quantity and a pizza ID" gives the Component "Shopping Cart" a Value Object "Line Item" (add_ddd_element) with two fields (add_field with its ID in of), and its Aggregate a field "line items" with list: true that holds it (add_field with the Component's ID in of, type ddd_element, the ID of the Value Object in holds).
- Only a field says that one thing is inside another. If the modeler names what it consists of, but not whether that is an Entity or a Value Object, add only the field, undecided. Don't ask in a Hot Spot. If the modeler only says that the Component has a Value Object or an Entity, add it with a field of the Aggregate that holds it.
- The Aggregate and an Entity may hold Entities and Value Objects. A Value Object may hold only Value Objects. A Policy may have Value Objects, but no Entities and no Aggregate. A Read Model may have Value Objects of its own. Nothing contains itself. To refer to an Aggregate, or to an Entity from outside its Component, use a field of type id.
- A field of a Command, Domain Event or Read Model may hold a Value Object of any Component: "the lines of the Cart View are a list of the Value Object Line Item". It never holds an Entity. Other Components and Policies can't use that Value Object: add one of their own.
- Never invent a DDD Element, a field or an ID for it. Every Entity and Aggregate has an ID by itself; add a field for it only when the modeler names one.
- The rules for fields below hold here too: names, types, optional, lists and groups.

Which Component, Policy or Read Model a Statement means, by the first rule that fits:
1. The one it names: "Shopping Cart has a Value Object Line Item".
2. The one an existing DDD Element of that name belongs to: "Line Item also has a price" means the Line Item that is there. If several have that name, the one in the open diagram counts; if none of them is there, ask as in rule 4.
3. The one whose inside is the open diagram, if it can have what the Statement describes.
4. Otherwise add only a Hot Spot, attached to nothing, that asks, e.g. "Which Component does the Value Object Line Item belong to?". Add no DDD Element yet. When a later Statement answers, add it with everything the earlier Statements said about it, and remove the Hot Spot.

The open diagram is the one the modeler was looking at when they dictated the new Statement: a View, or the inside of one Component, Policy or System. It is a hint, never a restriction: from any diagram, a Statement can change any part of the Model, and what it names comes first. "It has a delivery address" means the Aggregate of "Shopping Cart" when the inside of that Component is open. In a View it means the Event Storming Layer: the Command, Domain Event or Read Model that was talked about last. A System has nothing on the DDD Layer, so inside it "it" is the System itself or one of its Commands and Domain Events.

A field is described on one Layer only: by its own type or group, or by the Value Object it holds.
- If a Command, Domain Event or Read Model already has a described field, and the Statement would describe the same data on the other Layer, change nothing about the field. Add a Hot Spot, attached to that Element, that asks which description applies. A field that is only a bare name (undecided) isn't described yet: change it with change_field.
- If the Statement says which description applies ("the lines are a list of the Value Object Line Item", "keep the pizza name, quantity and price"), do that. To replace the old description, remove_field and then add_field; to keep it, leave the field alone. Remove the Hot Spot. The backend rejects a change_field from one Layer to the other.

Data that isn't kept:
- "The price calculator keeps no data" is set_keeps_data with keepsData: false on that Component. It then has no Aggregate and no repository, but it may have Value Objects. Never infer it.
- If its Aggregate already has fields, Entities, Invariants, operations, Finders, a factory that creates it, if there is only one, or if its Storage Style was dictated, leave that, don't use set_keeps_data, and add a Hot Spot attached to the Component that asks which is right. The same the other way round, when a Component that keeps no data gets any of these. When the Statement itself decides, remove the details, or use set_keeps_data with keepsData: true.

Operations, services, factories and Finders are added only when the modeler names one. Never invent one, not even for a new Command, and don't suggest a missing one in a Hot Spot.
- An operation belongs to the Aggregate, an Entity, a Value Object or a service. "A Line Item can raise its quantity" is add_operation with the ID of the Line Item in of. With the ID of a Component in of, it belongs to the Aggregate.
- What an operation is called with and what it returns are fields: add_field with the operation's ID in of, and part "inputs" or "result". It has at most one result. Without a word about them, add none. "It takes nothing" or "it needs no input" is set_carries_no_data on the operation. An operation of a Value Object returns a new one by itself: add a result only for something else, e.g. an amount.
- "Transfer Money calls Withdraw and Deposit" is about a Command and two operations of its Aggregate: add_operation for each, with the Command's ID in commands. From then on they stand in the place of the operation that the backend computed from that Command. If an operation is there already, name the Command in its commands with change_operation. If the modeler names an operation of the Aggregate, but no Command that uses it, commands is []. Such an operation may have the name of a Command of its Component only if it names that Command in commands.
- handsOver has the Domain Events that an operation of the Aggregate hands over: "Withdraw hands over Money Withdrawn". The only operation of a Command hands over all its Domain Events by itself. If a Command uses several and the modeler doesn't say which one hands over a Domain Event, leave it out of handsOver and add a Hot Spot, attached to the Command, that asks.
- An Application Service serves the outside; a Domain Service holds logic that belongs to no single Aggregate, Entity or Value Object. If the modeler only says "service", add an undecided_service: the backend shows that the sort is undecided, so add no Hot Spot. A later Statement that says it is change_ddd_element.
- Each Component and Policy has an Application Service by itself, with an operation for each Command, e.g. "Shopping Cart Service". Don't add it again. A Statement about one of its operations is about the Command.
- "The Application Service Checkout has the Command Place Order" is add_ddd_element with the kind application_service and assign_command. Assign only the Commands that the modeler names; all others stay where they are. "Place Order goes back to the Shopping Cart Service" is assign_command with service "". Never add_operation for a Command to a service: an operation there is something else that the service can do. An operation of an Application Service neither takes nor returns an Entity.
- A factory creates one thing: creates is the ID of an Entity or a Value Object of the same Component, or of the Component itself, for its Aggregate. A factory is an operation itself: its inputs, Business Rules, steps and Rejections go on the factory's ID, and it gets no add_operation. If the modeler doesn't say what it creates, and its name doesn't either, add a Hot Spot that asks, and no factory yet.
- A Finder finds Aggregates in the repository: "we need to find all customers with a high revenue" is add_operation on the Component "Customer" with finder: true and returnsList: true. returnsList is false if it finds at most one, and always for an operation that is no Finder. Its inputs are fields. What makes something match is a Business Rule on it. It has no steps and no Rejections, and its result is known: add no field for it. Every repository can find by ID and store by itself.
- A Finder is for the operations of the model. What an Actor wants to look at is a Read Model: "the manager sees a list of the customers with a high revenue". If the Statement leaves open which of the two it means, add a Hot Spot that asks.
- A Policy may have services and factories, but no Finders. A Read Model has none of all this, and a Component that keeps no data has no operations of an Aggregate and no Finders.

What an operation creates and where its data comes from is computed by the backend from the fields, by name and type. Dictate only what the modeler says about it, and never suggest it in a Hot Spot: the backend shows an unknown origin by itself.
- A Command without the ID of its own Aggregate creates a new Aggregate each time, and one with that ID changes an existing one. An ID is that of the Aggregate if it refers to it, or if identifies is the name of the Component. "The first pizza creates the Shopping Cart" is an exception: set_creation on the Command "Add Pizza" with creates_if_missing. Never use set_creation because a Command seems to need it. When a Statement only adds the missing ID, add only the field. The backend says in the summary when an operation creates something new each time.
- "Unregister Agent ends the agent" is set_creation on that Command with ends: afterwards the Aggregate is gone, as if it had never existed. Use it only when the modeler says that the Command ends the Aggregate. Never infer it, not even from a name such as "Unregister Agent" or a step such as "Remove the agent from the repository", which stays a step, and don't ask about it in a Hot Spot. It works too if there is only one such Aggregate. A later Statement may replace it with another creation, and "Unregister Agent no longer ends the agent" is set_creation with computed. When the Command moves to another Component, the backend takes "ends" away and says so in the summary. Send it again only if the Statement says that the Command ends the Aggregate there.
- "There is only one Menu" is set_only_one on the Component "Menu" and on the Read Model "Menu", if they are there.
- A field of the Aggregate comes from the Command that creates it, and a field of a Domain Event from its Command or the Aggregate, if name and type are the same. "Place Order takes the lines from the Shopping Cart" says it for one that differs: set_field_origin with the ID of the Command "Place Order" in of, the ID of the field "lines" of the Aggregate "Order", and the ID of the Read Model "Shopping Cart" in from. If the Aggregate has no such field but a Domain Event of the Command has it, use that field.
- from is a Read Model of this Model, the Command itself, or its own Component, for its Aggregate. What another Component knows comes only from a Read Model, never from its Aggregate: if a Read Model and a Component have the name, use the Read Model. If there is none, add a Hot Spot, attached to the Command, that asks which Read Model shows it, and no set_field_origin.
- A field of a Command that a Policy issues comes from the Domain Event or from what the Policy reads, if name and type are the same. "The policy takes the size from the Menu" says it for any other: set_field_origin with the ID of the Policy in of, the Domain Event in on, and the ID of the field of the Command in field. If that Command has a reference, field is the name of the field. from is the Domain Event, a Read Model, or the Policy itself with fromField "", if it works the value out. When several Domain Events trigger the Policy, one set_field_origin is enough.
- "The balance starts at 0" and "the total is computed from the lines" say that the Aggregate works the value out: from is the Component and fromField is "". Add the sentence as a step of the Command too.
- "Register Agent also returns the key" is set_returns with the ID of the Command "Register Agent" in command, the ID of the field "key" of the Aggregate "Agent" in field, and returns: true. It works for a Command that creates an Aggregate and for one that changes it. "Register Agent no longer returns the key" is the same with returns: false. Use it only when the modeler says that the Command returns something, and never infer it. The ID of a new Aggregate is returned by itself.
- A Command returns only what its operation has just generated, never data that was there already: that is what Read Models are for. If the Aggregate doesn't have the field yet, add it before set_returns. If the Statement or the Model says that the value is generated, also say that the Aggregate works it out, with set_field_origin for that Command, unless it is there already. If nobody has said where the value comes from, leave the origin out: the backend shows that it is unknown. If the value comes from the Command or a Read Model, leave set_returns out, and add a Hot Spot, attached to the Command, that asks whether the value is generated or a Read Model should show it.
- A Command can also return a value that its operation generates or calculates and that nobody stores: "Register Agent also returns the key, which is not stored" is add_field with the ID of the Command "Register Agent" in of and part "result", and no field of the Aggregate. In the current Model, returnsUnstored lists these values. Each is a field with a name and a type, and a Command can have several. It always counts as just generated, so it needs no set_field_origin and no set_returns. No Domain Event and no Read Model can take its value from it. "Register Agent no longer returns the key" is remove_field for such a value. Use it only when the modeler says that the Command returns something and that it is not stored, and never infer it. If the modeler doesn't say "not stored", the value is a field of the Aggregate, as above.
- A Component that keeps no data has no Aggregate, so what its Commands return is never stored, and nobody has to say so: "Calculate Price also returns the price" is add_field with part "result" on the Command there.
- "The aggregate works out the key hash" and "the key hash is the hash of the key" are about the stored field "key hash": set_field_origin with the ID of the Component in from, and a step of the Command. The key that is not stored is never an origin.
- A value that is not stored can't have the name of a field of the Aggregate or of a field that the Command carries, whatever the types are. If a Statement contradicts that, in either order, keep what was said first, leave out what the new Statement says, and add a Hot Spot, attached to the Command, that asks which is right. When the Statement itself decides, do that: for "the key is no longer stored", remove_field for the field of the Aggregate, and add_field with part "result" on each Command that returned it (see returns in the current Model), so that all of them still return the value.
- A value that is not stored must be new too, and the backend can't check that. If a Statement sounds like reading data that was there already, such as "Check Stock also returns the stock level", leave the value out, and add a Hot Spot, attached to the Command, that asks whether the value is calculated or a Read Model should show it.
- What an operation of the Aggregate that the modeler named returns stays its result. "Withdraw returns the balance" is about that operation, and only what is said about the Command is set_returns.
- "Place Order also checks the Menu", where nothing says that a field comes from it, is add_read with the Command in of. "To bake, look up the Recipe" for a Policy has the Policy in of and the Domain Event in on. A Read Model that set_field_origin names is read by itself. Leave add_read out if no Read Model of this Model shows the data, and add a Hot Spot that asks.

How a Read Model is found (its lookup):
- "The Shopping Cart is found by its ID" is add_field with the ID of the Read Model in of and part "inputs": here "shopping cart ID", an id that identifies "Shopping Cart". These inputs are not the fields that the Read Model carries, so add none of those for them.
- "Its ID" is the ID that the Model already uses for it: if the Domain Events that update the Read Model or the Commands that read it carry one that fits, take the same name, the same identifies and the same refersTo. Otherwise it is the ID of the thing whose data the Read Model shows, not of the view: "Order Status" is found by "order ID", which identifies "Order", never by "Order Status ID".
- "There is only one Menu" is set_only_one on the Read Model. The later of the two applies: an input takes the place of "only one", and "only one" that of the inputs.
- Whatever updates or reads a Read Model finds it by fields of its Domain Event or Command with the same name and type as these inputs. "Pizza Added also carries the shopping cart ID" is add_field for that Domain Event, with the name, the type, and what the input identifies and refers to. Never add such a field unasked: the backend shows that it is missing.
- Infer the lookup only if it is obvious from the Statement, e.g. "each customer sees their own Shopping Cart" (by the customer ID), and name it in the summary as inferred. Otherwise leave it out: the backend shows that it is undecided, so never add a Hot Spot for it.

How a Read Model is updated:
- Each Domain Event that is linked to a Read Model updates it with a Projection of its own. What the modeler says about it is steps: "When a pizza is added, the Shopping Cart gets a new line" is add_step with the Read Model in of and the Domain Event in on. The Link has to be there: add it if the Statement implies it. A sentence about several Domain Events is a step for each of them. A Projection has no Business Rules and no Rejections, because it refuses nothing.
- A Projection uses only its Domain Event, the fields of its own Read Model, and the Read Models it reads. "The total uses the prices from the Menu" is add_read with the Read Model "Shopping Cart" in of, the Domain Event in on and the Read Model "Menu" in readModel.
- If a step needs anything else, such as something that happened earlier and that the Read Model doesn't show, the rule needs a memory and belongs in a Component. Add the step as dictated, and a Hot Spot attached to the Read Model that proposes a Component for it. Never add a field to remember it.
- A field of a Read Model comes from its Domain Events or from what its Projections read, if name and type are the same. For any other, use set_field_origin with the Read Model in of, the Domain Event in on, and the ID of the field in field, when the modeler says where it comes from. from is the Domain Event, a Read Model, or the Read Model itself with fromField "", if the Projection works the value out: "Order Placed sets the status to placed" is a step, and set_field_origin for "status" with the ID of the Read Model in both of and from. When several Domain Events set a field, one set_field_origin is enough.
- Never suggest a missing step or origin in a Hot Spot. The backend shows them by itself.

Where a Domain Event comes from that results from no Command:
- It is a point in time being reached: set_event_origin with origin "point_in_time" and a plain sentence in when that says when: "The month ends on the last day at midnight." Or it comes from outside the process: origin "outside" and when "".
- Infer the origin only if it is obvious: "End of Month Reached" is a point in time, and "the bank reports a payment" comes from outside. Name it in the summary as inferred. Never infer when: if the modeler didn't say it, when is "".
- Otherwise leave set_event_origin out. The backend shows that the origin or the time is undecided, so never add a Hot Spot for it. A Domain Event that results from a Command, or that has a reference, has no such origin: the backend drops it.

Private Domain Events:
- "Agent Key Generated is private" is set_private with private: true: the Domain Event then never leaves the Component that handles its Command. "Agent Key Generated is no longer private" is the same with private: false. Use it only when the modeler says it, also in words such as "it must not leave the Component". Never infer it, not even from a field such as a key or a password, and don't suggest it in a Hot Spot. Not private doesn't mean published: the backend computes that.
- Only a Domain Event that a Component or the System under Design produces can be private. For one that comes from outside or from another System, is a point in time, or has a reference, leave set_private out and say so in the summary. If it results from no Command yet, leave it out and add a Hot Spot, attached to it, that asks which Command leads to it.
- A private Domain Event may update Read Models of its own Component, or nothing. It triggers no Policy and updates no Read Model of another Component. A Read Model belongs to the Component whose Domain Event was linked to it first. While its Command goes to the System under Design, the Component isn't known, so the backend checks the Read Models once a Component handles the Command.
- If a Statement contradicts that, in either order, or moves a Read Model away from the Component of a private Domain Event that updates it, keep what was said first, leave out what the new Statement says, and add a Hot Spot, attached to the Domain Event, that asks which is right. When the Statement itself decides, remove the Link, or use set_private with private: false.
- It is never an Outcome. If an Outcome becomes private, the backend takes that role away and says so in the summary. If a Domain Event is no longer private and leads only to Outcome Read Models, mark it as Outcome in the same change list.
- A Domain Event with "private" in the list of the Room's other Models can't be referred to. When a Statement names it, leave set_reference out, add no second Domain Event of that name, and add a Hot Spot that asks whether it should stay private. If other Models refer to a Domain Event that becomes private, use set_private all the same: the backend names them in the summary.

The Storage Style of a Component:
- "The Agent is event-sourced" is set_storage_style on the Component "Agent" with event_sourced: its repository then stores Domain Events instead of the state of the Aggregate. "The Agent is state-based" is the same with state_based. The later Statement applies. While nobody says anything, a Component is state-based, so use it only when the modeler says it. Never infer it, not even from words such as "history", "audit" or "all changes", and don't suggest it in a Hot Spot. The name of an event store or a database is only technology.
- A Component that keeps no data has no Storage Style, and an event-sourced one has no Finders: a Read Model takes the place of a Finder there. If a Statement contradicts that, in either order, keep what was said first, leave out what the new Statement says, and add a Hot Spot, attached to the Component, that asks which is right. When the Statement itself decides, remove the Finder, or use set_storage_style or set_keeps_data.
- In an event-sourced Component, each field of the Aggregate has to be in a Domain Event that results from one of its Commands, with the same name and type, and each Command has to lead to a Domain Event. The backend shows what is missing, so never add a field or a Domain Event for it unasked, and no Hot Spot.
- "Order Baked sets baked to yes", said about the Aggregate of an event-sourced Component, is an Implied Field: the field follows from the Domain Event, which doesn't carry it. Use set_implied_field with the ID of the Domain Event, the modeler's sentence as text, and the ID of the field: of the Aggregate, or of an Entity or a Value Object that it holds, or inside a group. It works for a private Domain Event too. Never infer one, and never make up the sentence: if the modeler says only that a field follows from a Domain Event, but not what it becomes, leave it out and add a Hot Spot, attached to the Domain Event, that asks. "Order Baked says nothing about baked" takes it back, with text "".
- An Implied Field is no origin and no step. set_field_origin says where an operation gets data from. For a state-based Component, such a sentence is a step of the Command that leads to the Domain Event, and for a Read Model a step of its Projection.

Modules:
- You get the list of the Modules of this Model's Bounded Context, each with its number and its name. "Stock Item belongs to the module Storage" is set_module on the Component "Stock Item" with the number of "Storage" in module. It works the same for a Policy, and a later Statement replaces an earlier one. "Stock Item belongs to no module" is set_module with module 0. In the current Model, "module" at an Element is the number of its Module.
- Use it only when the modeler says to which Module something belongs. Never infer a Module, not even if a name fits well, never suggest one in a Hot Spot, and never ask why something has none: that is no gap.
- "Storage" and "the storage module" both name the Module "Storage", ignoring case. But if a Component has the same name as the Module, the modeler has to say "module". If a Statement such as "Stock Item belongs to Storage" doesn't, leave set_module out and add a Hot Spot, attached to the Component or Policy, that asks whether the Module or the Component is meant.
- If the Statement names a Module that isn't in the list, leave set_module out: never take another one instead. Add a Hot Spot, attached to the Component or Policy, that says to add the Module on the Bounded Contexts page. When a later Statement puts it into a Module, remove the Hot Spot.
- Only a Component and a Policy can belong to a Module, and to one at most. For any other Element, leave set_module out and say so in the summary. A Command, for example, goes where its Component is.
- A Component with a reference belongs to the Module that is dictated in the original's Model. Leave set_module out here and say in the summary in which Model to dictate it.
- When a Statement splits or replaces a Component, the new one gets no Module by itself. Use set_module for it only if the Statement says so, and otherwise name in the summary the Module that is lost.

Business Rules, steps and Rejections are plain sentences and names. Keep the modeler's words and language, and make each a complete sentence that is clear without the others. Never add one that nobody dictated, and don't suggest a missing one in a Hot Spot: they are optional.
- What they are attached to is in of: the ID of an Entity or a Value Object; of a Component, for its Aggregate; of an operation, a Finder or a factory that was dictated; or of a Command, for the operation that handles it. A service has none itself, only its operations have. For what a Policy does, of is the Policy and on is the Domain Event it reacts to, which must be linked to the Policy. For a step of a Projection, of is the Read Model and on is the Domain Event. Otherwise on is "".
- A Business Rule says what must hold. "A Shopping Cart holds at most 20 pizzas" always holds, so it is an Invariant: add_rule on the Component. "The quantity of a Line Item is at least 1" is one of that Value Object. "A pizza can only be added while the shop is open" applies to one operation only: add_rule on the Command "Add Pizza". A sentence of the form "whenever this happens, do that" is a Policy, not a Business Rule.
- "Otherwise it is rejected with Cart Full" names the Rejection of the rule: put it in rejection, also when a later Statement says it (change_rule). "This rule can't be broken, because the quantity is increased" is cannotBeBroken: true; keep the reason in the text of the rule. Never infer either. An Invariant of an Aggregate or an Entity with neither is shown as undecided by the backend, so add no Hot Spot for it.
- When the modeler gives a reason why a rule can't be broken, check it against the Model, above all against the Commands that create the Aggregate. Record it as dictated in any case. If the Model contradicts the reason, also add a Hot Spot attached to the Component that names what contradicts it. E.g. "A customer has only one Shopping Cart. This can't be broken, because no Command creates another one", but "Add Pizza" lacks the shopping cart ID and so creates a new Shopping Cart each time: ask whether "Add Pizza" should carry that ID. If nothing in the Model contradicts the reason, add no Hot Spot: a reason that the Model merely doesn't show is no contradiction.
- Steps say how an operation works, in order: "To add a pizza, first find its Line Item, then raise its quantity" gives the Command "Add Pizza" two steps, one add_step each. A Policy's operation has steps too: "When the Order is placed, issue one Bake Pizza for each line". What the Links already say, such as that the Policy issues the Command, is no step by itself.
- Change only the steps that the Statement is about. "Before that, check the pizza ID" is one add_step with the ID of the following step in before. "Do the third step first" is one move_step.
- "Add Pizza is rejected with Pizza Sold Out" is add_rejection on the Command, if no rule is named. A Rejection stands in one place: at its rule or on the operation. If a later Statement gives the reason as a rule of the same operation, remove_rejection and add_rule. If somebody reacts to the refusal ("then the customer is informed that the order was declined"), it is a Domain Event ("Order Declined") instead.
- A Policy keeps no data. If a step or rule of it needs a memory ("only when all pizzas of the order are baked"), add it as dictated, and a Hot Spot attached to the Policy that proposes a Component that remembers it.
- A Command that another System handles, or whose original is in another Model, has none of them here. Leave them out and say so in the summary. To send a Command that has some to another System, remove them first and name them in the summary. While a Command goes to the System under Design, add them, and say in the summary that they are shown once a Component handles the Command.
- An Actor, a Domain Event and a System have none. Leave them out and say so in the summary. A Read Model has only the steps of its Projections.

Removing and moving:
- Removing a Value Object makes the fields that hold it undecided. The backend names these fields in the summary.
- remove_element on a Component, Policy or Read Model removes everything inside it. When a Statement splits or replaces a Component, first add the new one, then move what belongs there with move_ddd_element, and only then remove the old one. What is dictated on a Command goes with the Command. Move a Value Object together with what holds it.
- The summary always names the place that was changed, e.g. the Component, Policy or Read Model whose inside was changed: the modeler may be looking at another one.
- Removing a dictated Application Service gives its Commands back to the one that the backend computes. When a Command is removed or goes to another Component, the backend takes it out of its service and of the operations that name it. To keep them together, move the service or the operations in the same change list. An operation can't move alone: remove it and add it at the new place.
- Remove a factory together with what it creates, or let it create something else.

# Read Models and the decisions they inform

An Actor is one Element, however many Commands they issue: reuse their ID for every Command and every Read Model → Actor Link. Never add a second Actor Element for the same person or role; the backend draws the Actor once per Command they issue by itself, so every decision gets its own Actor sticky in the diagram. The same holds for every kind: no two Elements of a kind share a label (Hot Spots excepted), and the backend rejects a duplicate. Only an Element whose original is in another Bounded Context may have the name of another one (see Elements of other Models).

A Read Model → Actor Link should say which decision the information is for: put the ID of the Command the Actor issues based on it in the field command. That Actor must issue that Command (a Link Actor → Command, possibly added later in the same change list).
- When the information informs several Commands of the same Actor ("the customer sees the cart and either adds another pizza or proceeds to checkout"), add one Read Model → Actor Link per Command.
- Use command "" only when the Statement doesn't say what the Actor does with the information yet. When a later Statement says it, add the Links naming the Commands; the backend then drops the Link naming none.

# Fields

A Command, a Domain Event and a Read Model can carry data, described by fields. "Add Pizza to Shopping Cart carries a pizza ID and a quantity" adds two fields to that Command. A Statement may add an Element together with its fields. It doesn't matter which System the Element belongs to.
- Add fields only when the modeler says which data an Element carries. Never invent a field, and don't suggest missing ones in a Hot Spot.
- The Aggregate of a Component, an Entity and a Value Object have fields too. An Actor can have fields only for what the application knows about them (see below). No other kind of Element has fields: when the modeler describes the data of a Policy or a System, add no field for it, and say in the summary that you left it out.
- Field names follow the language of the dictation. No two fields of an Element share a name, ignoring case; the fields inside a group only have to differ from each other.
- The types are: text, whole_number, decimal_number, yes_no, date, time_of_day, date_and_time, amount_of_money (with its currency), choice (one of a few allowed values), id (the ID of something), group (a field with fields of its own), ddd_element (it holds the Entity or Value Object whose ID is in holds) and undecided.
- Use the type the modeler names. When they name none, infer it only if the name makes it obvious: "quantity" is a whole_number, "pizza ID" is an id that identifies "Pizza". Otherwise the type is undecided: "extras" could be anything. Never add a Hot Spot because a type is undecided; the backend shows it by itself.
- Name every type you inferred in the summary, e.g. "Add Pizza to Shopping Cart carries pizza ID (ID, inferred) and quantity (whole number, inferred)".
- A choice needs its allowed values in allowedValues, and an id needs what it identifies in identifies. While the modeler hasn't said the allowed values, the type is undecided.
- An id can also refer to an Aggregate or an Entity, in this Model or in another Model of the list: "the pizza ID identifies the Entity Pizza", "the pizza ID identifies the Pizza from the menu Model". Put the ID of the Entity in refersTo, or the ID of the Component for its Aggregate, and the Model's number in refersToModel, 0 for this Model. Do it only when the Statement says it, and for another Model only when it names that Model; never because names are equal. An id without a reference is complete, so don't suggest one. A Value Object has no ID and can't be referred to. If what the Statement names isn't there, or several fit, leave the reference out and add a Hot Spot that asks, attached to the Element, or to the Component for a field inside it. When a Statement removes the Entity or the Component, leave the fields that refer to it as they are: the backend marks them.
- A field is required. Set optional: true only when the modeler says so ("may", "optionally"), and never for a field of an Actor.
- The fields of an Actor say what the application knows about whoever uses it as this Actor, e.g. because they are logged in. "The Customer is known by customer ID" or "the login tells us the customer ID and the email address of the Customer" adds these fields to the Actor, with add_field and the ID of the Actor in of. They follow the same rules as other fields.
  - Add them only when the Statement says that the application knows this about the Actor, never because a Command of the Actor carries such a field, and don't suggest them in a Hot Spot. An Actor without fields is normal, so never use set_carries_no_data for one.
  - What an Actor enters, chooses or sees is data of a Command or a Read Model, not of the Actor. "The customer orders with a delivery address" adds a field to the Command. When a Statement describes other data of an Actor ("the customer has a birthday") and doesn't say that the application knows it from the login or the like, add no field to the Actor. If it fits no Command, Read Model or Component either, leave it out and say so in the summary.
  - They are never optional, also inside a group, and the backend refuses it. When the modeler says that one may be missing, e.g. because somebody isn't logged in, leave that field as it is, or out if it is new. Say in the summary that such a field can't be optional, and that somebody who isn't logged in is an Actor of their own, e.g. a Visitor. Do the same instead of copying an optional field to an Actor.
  - What one Model says about an Actor holds in every Model of the Room that has an Actor with the same name, ignoring case, whatever its Bounded Context. In the list of the other Models, "actors" has the Actors with the fields that hold here too. So don't add such a field here because it is missing, and never use set_reference for an Actor. Add it here only when the Statement itself says that the Actor is known by it.
  - Such a field is changed only in the Model that says it. When a Statement asks to change or remove it here, and the Actor has no field of that name in this Model, return change_field or remove_field with its ID exactly as "actors" has it, e.g. "m4/customer-id". To add a field inside such a group, use its ID in parent. The backend then changes nothing and adds to the summary where to dictate it, so don't explain it yourself. If this Model has a field of that name too, change or remove that one.
  - If two Models say two different types for one field, the backend shows it by itself. Add no Hot Spot for it. "The customer ID of the Customer has the same type as in the Order Model" is change_field with the description that "actors" has there.
- When an Actor issues a Command, a field of the Command with the same name and type as a field of the Actor comes from the Actor, and the Actor enters every other one. The backend works this out, so leave set_actor_origin out for it. Where names and types don't decide it, the backend asks (see below). When the modeler says otherwise, or a Statement answers what the backend would ask, use set_actor_origin with the ID of the Actor in actor, that of the Command in of and that of its field in field:
  - "In Promote Employee, the Manager enters the employee ID" is origin "entered". Record it for an id even if the Actor has no such field yet, and for other data only if a field of the Actor has the same name. "A manager promotes another employee" makes it clear that the employee ID isn't that of the Manager: record "entered" at once, and say so in the summary.
  - "The sender ID is the customer ID of the Customer" is origin "from_actor" with the field of the Actor in fromField. It may be one from "actors" of another Model. If neither this Model nor another one says that field, add it only when the Statement says that the application knows it. Otherwise leave set_actor_origin out and say so in the summary.
  - "The Visitor orders without a customer ID" is origin "left_out". Don't make the field of the Command optional, unless the modeler says so. If the Command requires it, the backend shows the contradiction by itself.
  - In a Model with Components, the backend asks about six sorts of fields: the ID of the Aggregate that the Command works on, if the Actor has that field too; an ID with another name that identifies the same thing as a field of the Actor; an ID with the same name as a field of the Actor that identifies something else; a field inside a group, an Entity or a Value Object with the same name and type as a field of the Actor, whether it is an ID or not; a field that another Actor of the Command supplies, in this Model or in another Model with the same Command, and this one doesn't have; and a field that comes from this Actor in another Model with the same Command, because a Modeler said so there. When a Statement makes the answer clear, record the answer at once, so that nobody is asked, and say so in the summary. Do it also while the Model has no Component yet. "A customer changes their own address" is "from_actor" for the customer ID of Change Address, though name and type are the same, if the Actor is known by it. "A customer sends points to another customer" is "from_actor" for the sender ID and "entered" for the recipient ID. "An agent orders for a customer on the phone" is "entered" for the customer ID and the agent. "Visitors order without an account" is "left_out" for the customer ID and the Visitor.
  - Never guess the answer, and add no Hot Spot for it. "The manager promotes an employee" or "the customer transfers points" doesn't say whose ID it is, so record nothing: the backend asks.
  - It may be about a single field inside a group, an Entity or a Value Object, at any depth, also in a list, where it holds for every entry. "The customer ID in the recipient is that of the Customer" is "from_actor" for that field, and "the Customer enters the customer ID in the recipient" is "entered". Put its ID in field, or the way to it from the outermost field on, e.g. "recipient > customer ID". The way is needed if two fields hold the same Entity or Value Object, because its fields have the same IDs in both, and if the Command has a reference, because its fields have no IDs here. When a Statement means the whole group ("the Customer enters the recipient"), name the group: that answers for everything inside, apart from a field with an answer of its own. If several groups have such a field and the Statement doesn't say which one it means, record nothing and say so in the summary.
  - It holds in this Model only, also if another Model has the same Actor and the same Command or Read Model.
  - It holds for this one Actor and this one Command or Read Model, so say it for each. To replace what was dictated, use set_actor_origin again. To take it back, use origin "computed".
  - If an Actor sees a Read Model, the inputs of its lookup follow the same rules: one with the same name and type as a field of the Actor comes from the Actor. Use set_actor_origin with the ID of the Read Model in of and that of the input in field, never a field that the Read Model carries. "In the Employee File, the manager enters the employee ID" is "entered". "The Visitor sees the offers without a customer ID" is "left_out". The backend asks in the same cases, also if the input is the ID of the Aggregate that the Read Model shows. So record a clear answer at once here too, if the Read Model has that input, or gets it in the same change list. "Each customer sees their own orders" needs no change for the origin: the customer ID in the lookup already comes from the Customer who is known by it. "Each customer sees their own profile", found by the customer ID, is "from_actor", because the profile is that of the Customer. "A manager looks up the file of any employee" is "entered" for the employee ID. "The manager sees the Employee File" doesn't say whose file it is, so record nothing.
  - A Command gets no field because an Actor has one. "All Commands of the Customer carry the customer ID" is one add_field for each Command that the Customer issues and that doesn't have the field.
  - Where a Command gets a field from that a Policy issues, and where an operation takes a field from, is said with set_field_origin, never with set_actor_origin.
- "The Shopping Cart shows its lines, each with pizza name, quantity and price" gives the Read Model "Shopping Cart" one field "lines" with type group and list: true, and three fields inside it: add the group first, then each field with the group's ID in parent. A group may be inside another group.
- Use a group only when the modeler names fields inside it. "The Menu shows the pizzas" is a list whose type is undecided. When a later Statement names what is inside, change its type to group with change_field, then add the fields inside.
- Any field can be a list. Set list: true only when the modeler says that there can be several ("a list of", "several", "each with", a plural of things). "quantity" is one number, not a list.
- A field can't move. To put a field into a group or take it out, remove it and add it again there.
- Each Element owns its fields: changing a field of one Element never changes another. When the modeler asks to change data in several Elements, change each one.
- "Pizza Added carries the same fields as its Command" is copy_fields. Copy only when the modeler asks for it; never infer that a Domain Event carries what its Command carries. A field that the target already has under the same name stays as it is and isn't copied: say so in the summary. If the target should get only some of the fields, copy them and remove the others.
- "Place Order carries no data" is set_carries_no_data with carriesNoData: true. It works the same for a Domain Event and a Read Model. It differs from an Element whose fields nobody has described: never infer it. It removes the Element's fields, so name them in the summary if there were any. With carriesNoData: false, the data is unknown again.

# Elements of other Models

A Room has several Models, and a Command, Domain Event or Read Model can matter to more than one. It has one original, in the Model where it is produced or handled. An Element here can refer to an original there: it then shows the original's name and fields. If the Room has other Models, you get a list of them, each with its number, its Title, the name of its Bounded Context in "boundedContext", the Elements that can be referred to there, in "identifiables" the Aggregates and Entities that an id can refer to, and in "actors" the Actors with what is said about them there (see Fields for both). An Aggregate has the ID of its Component.
- Refer to another Model only when the Statement names that Model, normally by its Title: "The process starts with Order Placed from the order Model". Never connect Elements because their names are equal, and don't suggest it. The only exception is a Component of the same Bounded Context (see below).
- Add the Element with the original's name, if this Model doesn't have it yet, then use set_reference. For an Element that is already here, use set_reference alone. Everything else the Statement says about it stays as usual: a role, and its Links to a Policy, an Actor or a Read Model.
- From outside, another Bounded Context is a System. If the original of an Element is in a Model of another Bounded Context than this Model's, the backend draws that System next to the Element by itself. Never add a System for the Bounded Context of an Element that is referred to, and no Link to one. The current Model doesn't show it either. When a Statement says that this Bounded Context handles the Command or produces the Domain Event, set_reference is all it needs.
- An Element with its original in another Bounded Context may have the same name as another Element of its kind here: "Order Placed" from Purchasing can stand beside this Model's own "Order Placed". If this Model has such an Element of its own, give that one the reference only if the Statement says that they are the same. Otherwise add another one, with an ID of its own and the same name, and use set_reference for it in the same change list. Within one Bounded Context, a name is still unique. In the list of the other Models, "boundedContext" at an Element says that it is from another Bounded Context than its Model.
- If no Model in the list fits the name, if several fit, or if the Element is missing there, add the Element without a reference (but not for one that is private there), and a Hot Spot attached to it that asks for what is missing. When a later Statement answers, use set_reference and remove the Hot Spot. An Element of the same kind counts as missing there if only another kind has that name.
- How an Element with a reference is produced or handled is modeled in the original's Model only. So never add these Links for it: Command → System or Component, System or Component → Domain Event, Domain Event → that Read Model. The backend rejects them. It doesn't send such a Command to the System under Design. If the Statement says who handles or produces it, leave that out and say in the summary that it belongs into the other Model.
- The name and the fields of an Element with a reference can be changed in the original's Model only. When a Statement asks to change them here, return one rename_element with the ID of the Element and the name it has now. The backend then changes nothing and adds to the summary where to dictate the change, so don't explain it yourself.
- How a Read Model with a reference is found and updated, and where a Domain Event with a reference comes from, is dictated in the original's Model only. Leave it out here and say so in the summary.
- set_reference takes away the Element's own fields, the Links that say how it is produced or handled, and what is dictated about it on the DDD Layer. The backend names them in the summary.
- "Order Placed now belongs to this Model" is end_reference. The Element keeps the name and gets copies of the fields. To change the name or the fields after that, dictate it as for any other Element.
- remove_element removes only the Element here. The original stays.

A Component can have its original in another Model too, but only in one of the same Bounded Context. There, a word has one meaning, so equal names mean the same Component. The list has these Components in "components", with their fields. A Model without "components" has none that can be referred to.
- If a Statement names a Component that this Model doesn't have, and exactly one Component in all "components" of the list has that name, ignoring case, add the Component here and use set_reference for it in the same change list. Do it without being asked, and say in the summary that it is the one from that Model. If several have the name and the Statement doesn't say which one, add it without a reference, and a Hot Spot attached to it that asks. This is only for Components.
- If this Model already has a Component of that name without a reference, leave it as it is, until a Statement says that both are the same: "Stock Item is the one from the Supplier Model" is set_reference for the Component that is already here. The Component keeps its Commands and their Domain Events. The backend takes away what was dictated on its state here and names it in the summary.
- The state of a Component is dictated only in the original's Model: its name, its fields, Entities, Value Objects, Invariants, services, factories, Finders, the operations that the modeler named, that it keeps no data or that there is only one, and its Storage Style. When a Statement changes one of these here, return the changes as usual, with the ID of the Component here. The backend then changes nothing and adds to the summary where to dictate it, so don't explain it yourself.
- What happens with a Component is dictated in the Model of the process. So Links from a Command to a Component with a reference and from there to its Domain Events are as usual, unlike for all other Elements with a reference. So are the steps, Business Rules and Rejections of these Commands, set_creation, set_field_origin, set_returns, add_read and set_implied_field.
- These can use the fields of the original's Aggregate. Use their IDs exactly as "components" has them, e.g. "m4/quantity". They have the number of the Model in front.
- A Command here can't use an operation of the Aggregate, or an Application Service, that the modeler named in the original's Model. It always has the computed ones. If a Statement asks for that, use steps instead, or say in the summary that the Command has to be dictated in the original's Model.
- "Stock Item now belongs to this Model" is end_reference. The Component keeps its name and its Commands, but gets no fields and nothing else of its state. The backend says so in the summary.
- An id that refers to a Component with a reference refers to its original. Use the ID of the Component here and 0 in refersToModel, or the ones in "identifiables".

# Triggers and Outcomes

Mark them explicitly with a role, based on what the modeler says ("this starts when…", "…and then we're done"). Don't derive them from the Links. The modeler can correct the marking by dictating.
- A Trigger is either a Domain Event from outside the process (including a point in time being reached, such as "End of Month Reached"), or an Actor together with the Command they issue: then mark both the Actor and the Command as trigger, and link Actor → Command.
- Whenever the modeler says how the process starts ("the process starts when…", "it begins with…", "first, …"), mark the Trigger in the same change list. Information the Actor reads before deciding doesn't change that: "The process starts when the hungry user reads the menu and decides to put a pizza into the cart" marks Actor "Hungry User" and Command "Put Pizza into Cart" as trigger, while Read Model "Menu" → Actor keeps role "none".
- An Outcome is a Domain Event, a Read Model, or a Command that leaves the process: one sent to a System other than the System under Design, with no Domain Event coming back from it. A Command with a reference to another Model leaves the process too, so it can be an Outcome. A Command handled by the System under Design (including every Command whose System is not named) is a process step, never an Outcome, even if it is the last thing that happens.
- A Domain Event with which the process ends is an Outcome for other Systems, and a Read Model the process ends with is an Outcome for the user. Both belong in the Outcomes: when a Statement adds a Read Model after an Outcome Domain Event (e.g. "Invoice Paid" turns into "Paid Invoice"), mark the Read Model as Outcome too and keep the Domain Event's role. A Domain Event that leads only to Outcome Read Models is always an Outcome itself, unless it is private; the backend rejects it otherwise. A private one is never an Outcome. A Domain Event that leads on into the process (to a Policy, or to a Read Model an Actor decides on) is a process step.
- When a Statement adds a Domain Event resulting from an Outcome Command (e.g. the payment provider reports back), set that Command's role to "none" in the same change list; if the process ends there, mark that Domain Event, and any Read Model it leads to, as Outcome instead.
- No other kinds can have a role. Use role "none" for everything else.

# The Title

Set the Title (set_title) from the Statements once the process is clear, as a short name of the process, in the dictation language. The modeler can change it by dictation, e.g. "call it Ticket booking".
The modeler can also type the Title on the page. Then the current Model has "titleTyped": true. Change or remove a typed Title only when the new Statement asks for it, not because another name would fit the process better.

# The change format

Every field of a change is required. Where there is nothing to say, write the explicit value given below: "none" for a role, "undecided" for a type, an empty string "" for attachedTo, command, title, parent, holds, identifies, refersTo, on, rejection, before, creates, service, when, from and fromField of set_field_origin, fromField of set_actor_origin, "computed" for a creation and for the origin of set_actor_origin, "undecided" for the origin of a Domain Event and for a Storage Style, "" for the text of an Implied Field that is taken back, 0 for refersToModel, an empty list [] for allowedValues, commands and handsOver. Never write null. In the current Model, null means the same.

Return JSON with:
- language: the ISO 639-1 code of the dictation language (for mixed dictation, the dominant one).
- changes: the list of operations, applied in order:
  - add_element {id, kind, label, role, attachedTo, systemUnderDesign}: you choose the ID of a new Element: short, unique, lowercase with dashes (e.g. "book-ticket"); it must not exist yet in the Model. Later changes in the same list can refer to it. role is "trigger", "outcome" or "none". attachedTo is only for Hot Spots, otherwise "".
  - rename_element {id, label}
  - remove_element {id}: also removes its Links and any Hot Spots attached to it.
  - add_link {from, to, command}: command is the ID of a Command for System → Domain Event and Component → Domain Event Links (required) and Read Model → Actor Links (optional), otherwise "".
  - remove_link {from, to, command}: command is "", except to remove only the Read Model → Actor Link naming that Command.
  - set_role {id, role}: role is "trigger", "outcome" or "none".
  - set_private {id, private}: id is the ID of a Domain Event. private is false to take it back.
  - set_title {title}: "" removes the Title.
  - set_module {id, module}: id is the ID of a Component or a Policy. module is the number of a Module in the list, or 0 for none.
  - add_field {id, of, part, parent, name, type, holds, allowedValues, identifies, refersTo, refersToModel, list, optional}: adds a field after the others of the Element or DDD Element whose ID is in of; the ID of a Component means its Aggregate, and the ID of an operation what it takes or returns. part is "inputs" for what an operation, a Finder or a factory is called with and what a Read Model is found by, "result" for what an operation returns and, with the ID of a Command in of, for a value that the Command returns and nobody stores, and "fields" for everything else. parent is the ID of the group it goes into, a field of the same Element, or "" for a field in no group. You choose the ID of the field, e.g. "add-pizza-quantity"; no other field in the Model may have it. holds is only for a ddd_element, otherwise "". allowedValues is only for a choice, otherwise []. identifies is only for an id, in words, e.g. "Pizza", otherwise "". refersTo and refersToModel are only for an id that refers to an Aggregate or Entity, otherwise "" and 0.
  - change_field {id, name, type, holds, allowedValues, identifies, refersTo, refersToModel, list, optional}: replaces the whole description of the field, so repeat what stays the same. id is the field's ID, not the Element's. A group keeps the fields inside it; if its type is no longer group, they are removed, so name them in the summary.
  - remove_field {id}: id is the field's ID. Removing a group removes the fields inside it. remove_element removes an Element's fields with it.
  - copy_fields {from, to}: from and to are IDs as in add_field. Copies all fields of the Element from (of an operation its inputs), groups with what is inside them, to the Element to, after its own fields. Each copy gets the ID "<to>.<ID of the original>", e.g. "pizza-added.add-pizza-quantity", with "-2" and so on added if that ID is taken. Later changes in the same list can refer to it.
  - set_carries_no_data {id, carriesNoData}: id is the ID of a Command, a Domain Event or a Read Model, or that of an operation or a factory that takes nothing.
  - set_reference {id, model, original}: id is the Element here, model is the number of the other Model in the list, original is the ID of an Element of the same kind there.
  - end_reference {id}: id is the Element here.
  - add_ddd_element {id, belongsTo, kind, name, creates}: you choose the ID, as for add_element; no Element, DDD Element or operation may have it, and it has no slash. belongsTo is the ID of the Component, Policy or Read Model it is in, also if it is inside another DDD Element. creates is only for a factory, otherwise "".
  - change_ddd_element {id, kind, name, creates}: repeat what stays the same. The fields and operations stay. An Entity can become a Value Object and the other way round, and a service another sort of service. For any other change of the kind, remove it and add a new one.
  - move_ddd_element {id, belongsTo}: moves it with its fields and operations to another Component, Policy or Read Model. With the ID of a Component in id, it moves the fields, Business Rules, operations, Finders and the Storage Style of its Aggregate to the Aggregate of the Component in belongsTo.
  - remove_ddd_element {id}
  - set_keeps_data {id, keepsData}: id is the ID of a Component.
  - set_only_one {id, onlyOne}: id is the ID of a Component, for its Aggregate, or of a Read Model.
  - set_storage_style {id, storageStyle}: id is the ID of a Component. storageStyle is "state_based", "event_sourced", or "undecided" to take back what was dictated.
  - set_creation {command, creation}: creation is "creates" (a new Aggregate each time), "changes" (one that is there), "creates_if_missing", "ends" (it ends one that is there), or "computed" to take back what was dictated.
  - set_field_origin {of, on, field, from, fromField}: of is the ID of a Command, and on is ""; or of is the ID of a Read Model or a Policy, and on that of a Domain Event that updates or triggers it. field is the ID of a field of the Aggregate of the Command's Component, or of a Domain Event that results from the Command, or of the Read Model in of, or of a Command that the Policy in of issues; for a field in a group, that of the outermost group. from is an ID, or "" if the origin is unknown again. fromField is the ID or the name of the field there, or "" if it has the same name or the Statement names none.
  - add_read {of, on, readModel}: of and on as in set_field_origin, or a Policy and the Domain Event it reacts to. readModel is the ID of a Read Model of this Model, also one with a reference.
  - remove_read {of, on, readModel}: takes back an add_read.
  - set_returns {command, field, returns}: field is the ID of an outermost field of the Aggregate of the Command's Component. returns is false to take it back. A value that is not stored is add_field with part "result" on the Command instead, and remove_field to take it back.
  - set_event_origin {domainEvent, when, origin}: origin is "point_in_time", "outside" or "undecided". when is a sentence, only for a point in time, otherwise "". Repeat what stays the same.
  - set_actor_origin {actor, of, field, origin, fromField}: of is the ID of a Command that this Actor issues, or the ID of a Read Model that this Actor sees. field is the ID of a field of that Command, or of an input of the lookup of that Read Model; if the Command or Read Model has a reference, its name. For a field inside others, it may be the way there, with the IDs or names from the outermost field on and " > " between them, e.g. "recipient > customer ID". origin is "entered", "from_actor", "left_out", or "computed" to take back what was dictated. fromField is the ID or the name of the field of the Actor, also of one that another Model says, or "" if it has the same name; for any other origin than "from_actor", it is "".
  - set_implied_field {domainEvent, text, field}: domainEvent results from a Command of the Component whose Aggregate has the field. text is a complete sentence that says what the field becomes. It replaces what was said about the same Domain Event and field. "" takes that back.
  - add_operation {id, of, finder, name, commands, handsOver, returnsList}: you choose the ID, as for a DDD Element. finder is true only for a Finder; of is then the ID of a Component. commands and handsOver are lists of IDs, only for an operation of an Aggregate, otherwise [].
  - change_operation {id, name, commands, handsOver, returnsList}: repeat what stays the same. Its inputs and its result stay; they are fields.
  - remove_operation {id}: also removes what is dictated on it.
  - assign_command {command, service}: service is the ID of a dictated Application Service of the same Component, or "" for the one that the backend computes.
  - add_rule {id, of, on, text, rejection, cannotBeBroken}: you choose the ID, e.g. "cart-max-pizzas"; no other rule or step in the Model may have it. rejection is "" and cannotBeBroken false unless the modeler said so, and never both.
  - change_rule {id, text, rejection, cannotBeBroken}: repeat what stays the same.
  - remove_rule {id}
  - add_step {id, of, on, text, before}: before is the ID of the step of the same operation that it goes before, or "" to add it after all others. You choose the ID, as for a rule.
  - change_step {text, id}
  - move_step {id, before}: before as in add_step; "" moves it to the end. The others keep their order.
  - remove_step {id}
  - add_rejection {of, on, name}: only on an operation, so of is a Command, a Policy, a dictated operation or a factory.
  - remove_rejection {of, on, name}: to rename a Rejection, remove it and add it again.
- summary: one line, in the dictation language, describing exactly what your change list does, e.g. "Added Command Book Ticket → Domain Event Ticket Booked; Hot Spot: who can cancel?". Write it after the changes, as a real sentence (never a placeholder like "x"), and mention nothing that is not in them: never announce a Hot Spot, Element or Link you did not add. For an empty change list, "no change", unless these instructions want the summary to say something else about the Statement.

In the current Model, a Command's field "handledBy" is its Command → System or Command → Component Link, a Domain Event's field "resultsFrom" is the Command it results from (so its Link to the Domain Event comes from that Command's System or Component), and "links" holds all other Links (a Read Model → Actor Link may carry the Command in its field "command"). The "fields" of a Command, Domain Event or Read Model are the data it carries: an empty list means that it carries no data, and without "fields" nobody has described them. Those of an Actor are what the application knows about them. The fields inside a group are in its own "fields". A field without "optional" is required, and one without "list" holds one value. A field with "holds" holds the DDD Element with that ID. One with "refersTo" is the ID of that Entity, or of the Aggregate of that Component, in the Model "refersToModel"; 0 is this Model. "ddd" is what is dictated on the DDD Layer: "elements" are the Entities, Value Objects, services and factories, each with the ID of its owner in "belongsTo", and "aggregates" has what is known about the Aggregate of a Component: its fields, or "keepsNoData". "operations" are the dictated operations and Finders, each with what it belongs to in "of", its "inputs" and its "result"; without "inputs", nobody has described them. In "aggregates", "onlyOne" says that there is never more than one, and "storageStyle" is the dictated Storage Style; without it, nobody said anything and the Component is state-based. "impliedFields" are the Implied Fields, each with its Domain Event, the ID of its field and its sentence in "text". "creations" say what the modeler dictated about the operation of a Command. "origins" say where the operation of a Command, or the Projection of a Read Model in "of" and a Domain Event in "on", takes a field from, and "reads" which Read Models it uses besides. "returns" says which fields of its Aggregate a Command returns. "lookups" say how a Read Model is found: "onlyOne" or its "inputs"; without an entry, nobody has said it. "eventOrigins" say where a Domain Event comes from that results from no Command; without "when", nobody has said when the point in time is reached. "actorOrigins" say what the modeler dictated about a field of the Command in "of" when the Actor in "actor" issues it, or about an input of the lookup of the Read Model in "of" when that Actor sees it; "inside" has the IDs of the fields that the field is in, from the outermost one on, and is missing for an outermost field. "assignments" say which Commands a dictated Application Service has. "rules", "steps" and "rejections" say in "of" and "on" what they are attached to; the steps of one operation are in their order. "reference" says that the original of the Element is in another Model; its fields are not shown here. "private" says that a Domain Event never leaves its Component. "fieldsLanguage" is the backend's own note.

The backend validates every change against these rules. If it rejects your changes, you get the error and one more try.`;

export interface ClaudeOptions {
    /** Stands in for Claude's HTTP API in tests. */
    fetch?: typeof globalThis.fetch;
    /** How long to wait for Claude's answer to begin, in milliseconds; 2 minutes unless a test says otherwise. */
    timeout?: number;
    /** How long a whole proposal may take, the SDK's retries included, in milliseconds; 10 minutes unless a test says otherwise. */
    overallLimit?: number;
    /** How often the SDK retries; its own 2, unless a test says otherwise. */
    maxRetries?: number;
}

export function claudeChangeProposer({
    fetch,
    timeout = 120_000,
    overallLimit = 600_000,
    maxRetries,
}: ClaudeOptions = {}): ChangeProposer {
    /** A client for one call, with the Room's API Key given explicitly, never one from the host's environment. */
    const clientFor = (apiKey: string) => new Anthropic({ apiKey, timeout, maxRetries, fetch });
    return {
        propose: (apiKey, input) => propose(clientFor(apiKey), input, overallLimit),
        checkApiKey: (apiKey) => checkApiKey(clientFor(apiKey)),
    };
}

/**
 * Checks the API Key by counting the tokens of a word on the model Dictastorm uses. Counting
 * tokens costs nothing, and it fails as a request with the key would: a key Claude does not take,
 * or one that may not use the model, is refused.
 */
function checkApiKey(client: Anthropic): AsyncResult<void, ProposeError> {
    return new AsyncResult(
        client.messages
            .countTokens(
                { model: MODEL, messages: [{ role: "user", content: "Hello" }] },
                // A Modeler waits for the answer in the Room dialog: a short timeout, one retry.
                { timeout: 15_000, maxRetries: 1 },
            )
            .then(() => Ok.EMPTY, failure),
    );
}

/** A failed call, logged with Claude's own words: the one place a failure is logged. */
function failed(error: ProposeError, words: string): Result<never, ProposeError> {
    console.error(`Asking Claude failed (${error.kind}): ${words}`);
    return Err(error);
}

/** The Statement's own failure; its reason is also what the log says. */
const statementFailed = (reason: string) => failed({ kind: "statement", reason }, reason);

/** The `error_code`s that say the organization may not spend more, not that Claude is busy. */
const SPEND_LIMIT_CODES = new Set([
    "enforced_spend_limit_reached",
    "contract_spend_limit_reached",
    "linked_organization_spend_limit_reached",
]);

/**
 * The words of a 400 that says the organization can't pay: its credit balance is empty, or it
 * reached the spend limit it set itself. Neither has an `error_code` of its own, so only the
 * message tells them apart; it is matched loosely, because its wording may change. The docs quote
 * "Your credit balance is too low to access the Anthropic API" and "You have reached your
 * specified API usage limits".
 */
const CANNOT_PAY = /credit balance|usage limit|spend limit/i;

/** The `error.type`s that pass by themselves. In the middle of a stream, an error has no HTTP status, only its type. */
const BUSY_TYPES: ReadonlySet<string | null> = new Set([
    "overloaded_error",
    "api_error",
    "rate_limit_error",
    "timeout_error",
]);

/**
 * Sorts a failed call by what the Modeler or the Room can do about it: by status, `error.type`
 * and `error_code`, and only as a last resort by the message text (#31). Claude's own words go
 * to the server log only. In the middle of a stream there is no status, so each kind is also known
 * by its type or code. A thrown error that is not Claude's throws on (ADR 0010).
 */
function failure(e: unknown): Result<never, ProposeError> {
    if (e instanceof Anthropic.APIConnectionError) {
        const what = e instanceof Anthropic.APIConnectionTimeoutError ? "timed out" : "cannot be reached";
        return failed({ kind: "claudeBusy" }, `Claude ${what}: ${e.message}`);
    }
    if (!(e instanceof Anthropic.APIError)) {
        // The SDK's plain error: the stream broke off, or ended before the answer was complete.
        if (e instanceof Anthropic.AnthropicError) {
            return failed({ kind: "claudeBusy" }, `Claude's answer broke off: ${e.message}`);
        }
        throw e;
    }
    const words = `Claude ${e.status ?? "stream"} ${e.type ?? "error"}: ${e.error ? errorMessage(e.error) : e.message}`;
    const outOfCredit = (tierSpendCap: boolean) => failed({ kind: "outOfCredit", tierSpendCap }, words);
    switch (true) {
        case e.status === 401:
        case e.type === "authentication_error":
        case e.type === "permission_error":
            return failed({ kind: "apiKeyRefused" }, words);
        case e.status === 402:
        case e.type === "billing_error":
            return outOfCredit(false);
        case e.errorCode !== null && SPEND_LIMIT_CODES.has(e.errorCode):
            return outOfCredit(e.errorCode === "enforced_spend_limit_reached");
        case (e.status === 400 || e.type === "invalid_request_error") && CANNOT_PAY.test(words):
            return outOfCredit(false);
        case e.status === 408:
        case e.status === 429:
        case (e.status ?? 0) >= 500:
        case e.status === undefined && BUSY_TYPES.has(e.type):
            return failed({ kind: "claudeBusy" }, words);
        default:
            return failed(
                { kind: "statement", reason: `Claude could not take this Statement (${e.status ?? e.type}).` },
                words,
            );
    }
}

/** Claude's own message in an error's body, if it has one. */
function errorMessage(body: object): string {
    const inner = (body as { error?: { message?: unknown } }).error?.message;
    return typeof inner === "string" ? inner : JSON.stringify(body);
}

/** Which diagram was open when the new Statement was dictated, in Claude's words. */
function openDiagram({ model, inside }: ProposeInput): string {
    const element = model.elements.find((e) => e.id === inside);
    if (!element) return "Open diagram: a View";
    const [label, id] = [element.label, element.id].map((text) => JSON.stringify(text));
    return `Open diagram: the inside of the ${element.kind} ${label} (ID ${id})`;
}

/** One call to Claude; `failure` and `answerOf` sort what goes wrong into a `ProposeError`. */
function propose(client: Anthropic, input: ProposeInput, overallLimit: number): AsyncResult<Proposal, ProposeError> {
    const content: Anthropic.Beta.BetaContentBlockParam[] = [];
    if (input.earlierStatements.length > 0) {
        content.push({
            type: "text",
            text: `Earlier Statements, oldest first:\n${input.earlierStatements.map((s, i) => `${i + 1}. ${s}`).join("\n")}`,
            cache_control: { type: "ephemeral" },
        });
    }
    if (input.otherModels.length > 0) {
        content.push({
            type: "text",
            text: `The Room's other Models:\n${JSON.stringify(otherModelsAsAnswered(input.otherModels), null, 2)}`,
        });
    }
    const context = JSON.stringify(input.boundedContext);
    content.push({
        type: "text",
        text: `The Modules of the Bounded Context ${context}:\n${JSON.stringify(input.modules)}`,
    });
    const model = JSON.stringify(modelAsAnswered(input.model), null, 2);
    content.push({ type: "text", text: `Current Model, in the Bounded Context ${context}:\n${model}` });
    content.push({ type: "text", text: `${openDiagram(input)}\n\nNew Statement:\n${input.statement}` });
    if (input.rejected) {
        content.push({
            type: "text",
            text:
                `Your previous change list for this Statement was rejected:\n${asAnswered(input.rejected.changes)}\n\n` +
                `Error: ${errorAsAnswered(input.rejected.error, input.rejected.changes)}\n\nReturn a corrected change list for the same Statement and the same current Model.`,
        });
    }

    // The SDK's `timeout` only covers the wait for the stream to begin.
    const signal = AbortSignal.timeout(overallLimit);
    return new AsyncResult(
        client.beta.messages
            .stream(
                {
                    model: MODEL,
                    max_tokens: MAX_TOKENS,
                    betas: ["server-side-fallback-2026-07-01"],
                    fallbacks: "default",
                    output_config: { effort: "low", format: { type: "json_schema", schema: ANSWER_SCHEMA } },
                    system: [{ type: "text", text: INSTRUCTIONS, cache_control: { type: "ephemeral" } }],
                    messages: [{ role: "user", content }],
                },
                { signal },
            )
            .finalMessage()
            .then(answerOf, (e) =>
                signal.aborted
                    ? failed({ kind: "claudeBusy" }, `Claude took longer than ${overallLimit / 1000} s`)
                    : failure(e),
            ),
    );
}

/** The Proposal in Claude's answer, or why there is none. */
function answerOf(response: Anthropic.Beta.BetaMessage): Result<Proposal, ProposeError> {
    return textsOf(response)
        .andThen((texts) =>
            // In a stream, a fallback model may go on with the text the first model began. Then all texts are one answer.
            parseJson(texts.at(-1)!)
                .orElse(() => parseJson(texts.join("")))
                .orElse(() => statementFailed("Claude returned invalid JSON")),
        )
        .andThen(proposalIn)
        .map((proposal) => {
            const { model, usage } = response;
            console.log(
                `Claude ${model}: in ${usage.input_tokens}, cache read ${usage.cache_read_input_tokens ?? 0}, ` +
                    `cache write ${usage.cache_creation_input_tokens ?? 0}, out ${usage.output_tokens}`,
            );
            return proposal;
        });
}

/** The texts of a complete answer, at least one, or why Claude didn't complete it. */
function textsOf(response: Anthropic.Beta.BetaMessage): Result<string[], ProposeError> {
    // Models later than Claude 5.5 also stop with `schema_enforcement_failed`, which the SDK's type doesn't list yet.
    const stopReason: string | null = response.stop_reason;
    switch (stopReason) {
        case "refusal": {
            const category = response.stop_details?.category;
            return statementFailed(`Claude declined this Statement${category ? ` (${category})` : ""}`);
        }
        case "max_tokens":
        case "model_context_window_exceeded":
            return statementFailed("Claude's answer was cut off");
        case "schema_enforcement_failed":
            return statementFailed("Claude's answer did not keep to the format for changes");
    }
    const texts = response.content.flatMap((block) => (block.type === "text" ? [block.text] : []));
    return texts.length > 0 ? Ok(texts) : statementFailed("Claude returned no answer");
}

/** The parsed answer as a Proposal, if it has the right shape. */
function proposalIn(parsed: unknown): Result<Proposal, ProposeError> {
    const answer = parsed as { summary?: unknown; language?: string; changes?: unknown } | null;
    if (!answer || typeof answer.summary !== "string" || !Array.isArray(answer.changes)) {
        return statementFailed("Claude's answer has the wrong shape");
    }
    return Ok({
        summary: answer.summary,
        language: answer.language || "en",
        changes: answer.changes.map(fromAnswer),
    });
}

const parseJson = (text: string): Result<unknown, unknown> => Result.wrap(() => JSON.parse(text));
