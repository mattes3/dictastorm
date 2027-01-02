# Dictastorm

Turns dictated sentences, one at a time, into a growing event storming model, process-level first and then design-level, that can be downloaded as PlantUML source or as a PDF, or exported as a Blueprint.

Dictastorm has two models, and this file has a part for each. **Dictastorm** is the language its own code is built from: Rooms, Walls, Bounded Contexts, Models, Statements. **The notation** is what a Model consists of: Elements and Links, on three Layers. The two are separate, so the same word may mean different things in each. Dictastorm's own design uses the DDD archetypes (event, command, entity, aggregate, repository) in their usual sense. Where a sentence could mean either, name the Element kind in full: "a Command Element", "a Domain Event". The _Avoid_ lists of the notation apply to its Elements, not to Dictastorm's design ([ADR 0008](docs/adr/0008-dictastorm-and-the-notation-it-edits-are-two-models.md)).

## Dictastorm

**Statement**:
One dictated line the modeler submits; it either adds to the Model or corrects it.
_Avoid_: Prompt, input, command (Command is an Element kind)

**Model**:
The event storming model of one process, built up from all Statements so far. Agents may add Hot Spots to it with Agent Questions. It is process-level until it has a Component, and design-level from then on. It is shown as diagrams, can be downloaded as PlantUML source or as a PDF with both Views, its processed Statements and its Agent Questions, and can be exported as a Blueprint. It belongs to exactly one Bounded Context of its Room.
_Avoid_: Diagram, board

**Agent Question**:
A question that an Agent asks about a Model, about one of its Elements or the whole Model. It adds a Hot Spot with the same text, without being dictated. It is not a Statement, but stands among the Statements with the agent's name. It is open while its Hot Spot is in a Model that isn't taken off. It stays in the list when the Hot Spot is gone.
_Avoid_: Question Statement, comment, agent Statement, prompt

**Room**:
A shared place where a group of Modelers keep several Models on its Walls and choose one to work on. Whoever has a link into it may enter, unless it is restricted. Whoever has only its read-only link may read it, but not change it. It has a name, which any Modeler may change.
_Avoid_: Modeling room, workspace, project, board, space

**Wall**:
A named place in a Room where some of its Models hang side by side, like paintings in a museum. Each Model there shows its Title, how many Statements it has, how many Components, Gaps and Hot Spots, and both Views in small. Modelers choose a Model to work on there. A Room has one or more Walls, and the first is named "default" until a Modeler renames it. Each Model hangs on exactly one of them. Each Wall has an order, the same for everyone in the Room. It is alphabetic by Title (the default), oldest first or newest first.
_Avoid_: Dashboard, gallery, overview, lobby; sorting, sort order (for a Wall's order)

**Bounded Context**:
A part of the application in which each word has one meaning, e.g. Warehouse. It belongs to a Room and has several Models, which together describe its domain model. Each Model belongs to exactly one. A Room starts with the "Default context".
_Avoid_: Subdomain, area, namespace, Module

**Taken off**:
A Model no longer hanging on its Wall, but kept. Its link keeps working. Its Wall lists it at the foot, in the "Taken off" list, newest first. Modelers never erase a Model; only the Admin can.
_Avoid_: Deleted, removed, archived, hidden, trashed; fold (for the "Taken off" list)

**Hang back**:
Puts a Model that was taken off back on its Wall, where it hung before. The "Taken off" list offers it for each Model, and Undo after Take off does the same.
_Avoid_: Restore, undelete, unarchive, put back

**Restricted**:
Said of a Room that only invited Modelers may enter and change. Whoever has its read-only link may still read it. Any logged-in Modeler may restrict an open Room, and any invited one may lift the restriction; so may the Admin. Has nothing to do with who may do what in the application that is modeled.
_Avoid_: Private, locked, protected, members-only, closed (that is the Admin's)

**Invited**:
Said of a Modeler who may enter a Room also while it is restricted. They are invited by opening its invite link while logged in, by starting the Room while logged in, or by restricting it. In a restricted Room, any invited Modeler can remove another one. A visit alone invites nobody.
_Avoid_: Member, participant, owner, authorized, joined

**Invite link**:
The link that invites a Modeler to a Room. It has a secret of its own, apart from the Room's other links, and a new one replaces it, also when the Room is restricted. In an open Room it also leads in without a login, but then nobody is invited.
_Avoid_: Share link, join link, token, magic link

**Read-only link**:
The link by which a reader gets into a Room. A reader sees all its Walls and Models, but can't change anything, and is no Modeler there. It needs no login and invites nobody, and it also works while the Room is restricted. It has a secret of its own, apart from the Room's other links. A Room has none until a Modeler creates one. Whoever may enter the Room may create, replace and remove it. Restricting an open Room and removing an invited Modeler remove it too.
_Avoid_: View link (a View is a diagram), share link, public link, guest link; viewer, guest (for a reader)

**Closed**:
Said of a Room that the Admin has shut. Nobody can enter it, and its API Key is gone. The Admin can reopen it for 30 days; after that, it is erased within a day. Its link says so.
_Avoid_: Deleted, archived, locked, suspended

**Erase**:
Removes a Room, or a Model that was taken off, for good. Only the Admin can do it. A Modeler can erase only what belongs to their own Login, by deleting it.
_Avoid_: Delete, purge, destroy

**Reopen**:
Lets Modelers enter a closed Room again, with every Wall and Model as it was. A Modeler then pastes an API Key again. Only the Admin can do it, and only for 30 days after the Room was closed.
_Avoid_: Restore, unlock, reactivate, recover

**Agent**:
A coding agent, such as Claude Code, that a logged-in Modeler added to a Room. It belongs to that Modeler and to that Room, and has a name that no other agent in the Room has. It works with the Room once it is connected: it opens Dictastorm in the browser, and the Modeler who added it allows it. Then it can read the Blueprint and ask Agent Questions, and nothing else. It stays connected until it is removed, and it may enter only as long as its Modeler may. Whoever may enter the Room may remove it. Has nothing to do with an Actor, or with a System, in the application that is modeled.
_Avoid_: Bot, assistant, client, integration, app, AI

**Agent address**:
The address at which one Agent reaches its Room. The Modeler who added the Agent copies it into their coding agent. It is no secret, and no link into the Room: it only says which Agent is meant, and it works only once the Modeler who added the Agent has allowed it.
_Avoid_: Agent link, MCP URL, endpoint, token

**API Key**:
The Anthropic key a Room pays for Claude with; a Modeler pastes it, and every Model on the Room's Walls uses it. Pages show only its hint, as the Claude Console does. Unused for 30 days, it is deleted.
_Avoid_: Token, credential, secret, host key

**Failure**:
Why a Statement failed: the Room has no API Key, Claude refused the API Key, the organization behind the API Key can't pay, Claude is busy, the Admin closed the Room while Claude was working on the Statement, or the Statement's own reason. A failed Statement stops its Model's queue until a Modeler retries or removes it. Pasting an API Key retries the first three by itself.
_Avoid_: Problem, issue, crash

**Stuck**:
Said of a Statement that has been waiting or processing for more than 10 minutes although nothing in its Model's queue failed. Only the Admin sees which Statements are stuck.
_Avoid_: Hanging, blocked, stalled

**Modeler**:
A person who dictates Statements into a Model; several Modelers may work on the same Model, and each goes by a name they choose. A Modeler may have a Login, but doesn't need one.
_Avoid_: User, participant, member (Actor is an Element kind)

**Login**:
What lets Dictastorm recognise a Modeler on every device: their email address and their name. The first time a Modeler logs in creates it, and only they can delete it. Then the email address, the name, the list of the Rooms they visited, their invitations and their Agents are erased, and their Statements stay. The Admin logs in with a secret instead, and has no Login. Has nothing to do with an Actor who is logged in to the application that is modeled.
_Avoid_: Account, user, profile, registration, sign-in, session

**Visited**:
Said of a Room that a Modeler entered, or read by its read-only link, while they were logged in. The start page lists these Rooms for them, as "Rooms you visited", the one visited last first, each once and with the name it had at that visit. One that they can only read is marked "read-only" there and leads to the read-only link that they used. A visit never gives access: it says where a Modeler was, not where they may go. A Modeler can take a Room off their own list, which changes nothing else. Has nothing to do with a Model that is taken off its Wall.
_Avoid_: Your Rooms, my Rooms, recent Rooms, history, favorites, joined, member of

**Login code**:
Eight digits that Dictastorm mails to a Modeler who wants to log in. It works once, for a short time and for a few tries.
_Avoid_: OTP, password, PIN, token, magic link

**Admin**:
The person who runs an installation of Dictastorm. They see all its Rooms by name and numbers, but not what is in the Models, and may close, reopen and erase Rooms, erase Models that are taken off, lift restrictions, and remove API Keys. An Admin is not a Modeler, though one person may be both.
_Avoid_: Host, operator, owner, superuser

**Title**:
The Model's name, set by Claude from the Statements, and changeable by dictation or by typing it on the Model page. A typed Title is not a Statement: Undo keeps it, and only a Statement that asks for another Title replaces it.
_Avoid_: Name, heading

**Drawing**:
One View of a Model, or the inside of one Component, Policy or System, as PlantUML last drew it. It is kept, so that every page shows it without waiting for PlantUML; while there is none yet, the page says "Drawing…".
_Avoid_: Rendering, image, cached SVG

**Blueprint**:
One or more Bounded Contexts of a Room, each as a whole with its Models, in all three Layers, as one JSON file from which a coding agent builds one application. It contains the Hot Spots, but neither the Statements nor the Agent Questions. A Modeler exports it, and an Agent can read it as it is now.
_Avoid_: Export (for the file), Download (that is the `.puml`), dump, spec

**Strict**:
Said of a Blueprint that is only made when it has no Gap and no Hot Spot. A Blueprint that is not strict marks them.
_Avoid_: Complete, valid, final

**Script**:
One or more Models of a Room as a text to read: every name that ever occurred in them, then the processed Statements of each Model with their Modelers and summaries, and among them its Agent Questions. It helps whoever transcribes a video of the modeling to spell the names, and tells others how the Models came about. A Modeler exports it.
_Avoid_: Session script, transcript, history, story, log, protocol

**Gap**:
A place in a Model where the structure is still undecided, such as a field without a type. It is computed, never dictated. A Hot Spot, in contrast, is a question that somebody put there: Modelers, Claude or an Agent.
_Avoid_: Error, hole, todo, missing part

## The notation

**Layer**:
One of the three levels of detail in a Model: the Event Storming Layer, the DDD Layer and the Platform Layer. What an upper Layer implies on a lower one is computed.
_Avoid_: Level, tier, Domain Layer (that is a layer of software architecture)

**Element**:
One thing on a Layer. On the Event Storming Layer it is one sticky note, of exactly one kind: Domain Event, Command, Actor, Policy, Read Model, System, Component or Hot Spot. Where the Layer isn't clear, say Event Storming Element, DDD Element or Platform Element.
_Avoid_: Sticky, node, shape

### Event Storming Layer

**Link**:
A directed connection between two Elements that follows the event storming grammar (Actor → Command → System or Component → Domain Event → Policy → Command; Domain Event → Read Model → Actor).
_Avoid_: Arrow, edge, relation

**Trigger**:
An Element that starts the process: a Domain Event from outside it (including a point in time being reached, such as "End of Month Reached"), or a Command issued by an Actor.
_Avoid_: Start, input, entry point

**Outcome**:
An Element with which the process ends: a Domain Event (the Outcome for other Systems), a Read Model (the Outcome for the user), or a Command that leaves the process, i.e. one sent to a System other than the System under Design, with no Domain Event coming back from it, or one whose Original is in another Model.
_Avoid_: Result, end state, output

**Time-based View**:
The tab that shows the whole Model along the time line, from the Triggers on the left to the Outcomes on the right; Components are added to the Model here, by dictation.
_Avoid_: Process view, whole view

**Responsibility-based View**:
The tab that shows each Component once, with the Commands it handles on the left and the Domain Events resulting from them on the right, drawn as PlantUML.
_Avoid_: Design view, component view, aggregate view

**Field**:
One piece of data that a Command, Domain Event or Read Model carries, such as "quantity". On the DDD Layer, Aggregates, Entities and Value Objects have fields too, and so do the inputs and the result of an operation. A Returned Value that is not stored is a field of its Command. An Actor can have fields too: what the application knows about whoever uses it as this Actor, e.g. the customer ID of a Customer. They are never optional, and an Actor without fields is normal. What one Model says about an Actor holds in every Model of the Room that has an Actor of the same name, and it is changed where it was said. A field has a name and a type, belongs to one Element and is required unless a Modeler says that it is optional. Instead of a simple type, it can be a group with fields of its own, and any field can be a list, e.g. the "lines" of a Shopping Cart. A field whose type nobody has said, and whose name doesn't make it obvious, is undecided.
_Avoid_: Attribute, property, parameter, column

**Original**:
The one place where a Command, Domain Event, Read Model or Component is described. A Command, Domain Event or Read Model has it in the Model where it is produced or handled. Other Models of the same Room refer to it and show its name and fields, e.g. the kitchen Model starts with "Order Placed" from the order Model. A Component has it in the Model where its data and rules are dictated, and only Models of the same Bounded Context refer to it.
_Avoid_: Source, master, copy, import, shared Element

#### Element kinds

**Domain Event**:
Something that happened in the domain that a domain expert cares about, phrased in the past tense (orange). Points in time are Domain Events too, not a separate kind.
_Avoid_: Event (alone, for this Element kind), fact, timer, time trigger

**Command**:
A decision or intention to do something, always addressed to one System or Component, if necessary in the Model of its Original (blue).
_Avoid_: Action, request

**Actor**:
A person or role who issues a Command (small yellow).
_Avoid_: User, persona

**Policy**:
A reaction rule of the form "whenever this Domain Event, then this Command" (lilac).
_Avoid_: Rule, process manager

**Read Model**:
The information an Actor needs to make a decision (green).
_Avoid_: View, query, projection (for this Element kind only; a Projection updates a Read Model)

**System**:
What handles a Command and produces Domain Events: a piece of software or an organisation (including a department), inside or outside the modeled process (large, light pink). Another Bounded Context is drawn as a System next to an Element that has its Original there, e.g. "Warehouse" after "Reserve Stock". Such a System is computed, never dictated, and it is no Element of the Model.
_Avoid_: External System, third party, Aggregate (for this Element kind)

**System under Design**:
The one System the Model is about; every Command whose System is not named goes to it.
_Avoid_: Our system, main system, the app

**Component**:
A part of the System under Design that accepts or rejects a Command and produces Domain Events (wide, yellow); it makes a Model design-level. A Component may be unnamed at first, e.g. when it replaces the System under Design. On the Event Storming Layer it is one box that handles Commands. Inside, on the DDD Layer, it has an Application Service and usually an Aggregate. Several Models of one Bounded Context may show the same Component. Its state, i.e. its name, data and rules, is dictated at its Original. Its Commands are dictated in the Model of the process in which they happen.
_Avoid_: Aggregate, entity, object, module (all for this Element kind)

**Hot Spot**:
An open question, conflict or problem attached to the Model (red/magenta). It comes from a Statement or from an Agent Question.
_Avoid_: Issue, problem, todo

### DDD Layer

**Module**:
A chapter of the story that a Bounded Context tells, e.g. Storage in the Warehouse. It is a name with the Components and Policies that belong together. Modelers choose it, and Dictastorm never guesses one.
_Avoid_: Package, folder, layer, Component, Bounded Context

**Application Service**:
The DDD Element through which a Component or a Policy is called. Others reach the inside only through it. It has one operation per Command, or per Domain Event for a Policy. In a Component, it finds the aggregates, calls them, stores them and updates the Read Models of the Component. It publishes only the Domain Events that others need: a Read Model of another Component or of none, a Policy, or something outside the application. Each Component and each Policy has a computed one, and Modelers may dictate more; each Command belongs to exactly one.
_Avoid_: Controller, handler, use case

**Private**:
What a Modeler says of a Domain Event that must never leave the Component producing it. It may update Read Models of that Component, or nothing: it triggers no Policy, is no Outcome, is never published, and other Models can't refer to it. A Domain Event that isn't private is still published only if others need it. "Private" protects the Domain Event and not its data, which a Read Model may show to others.
_Avoid_: internal, hidden, secret, confidential

**Domain Service**:
A DDD Element for logic that belongs to no single Aggregate, Entity or Value Object.
_Avoid_: Helper, manager

**Aggregate**:
The DDD Element inside a Component that holds its data and keeps its Business Rules. A Component has at most one, and none if it keeps no data. A Modeler who says that an Aggregate handles a Command means the Component that contains it.
_Avoid_: Component (for this DDD Element)

**Entity**:
A DDD Element inside an Aggregate that has an ID and may change over time, e.g. a Pizza on the Menu. Other Components refer to it only by its ID.
_Avoid_: Object, record, Component

**Value Object**:
A DDD Element without an ID that is described only by its fields and never changes; a new value replaces the old one, e.g. a Line Item. It may contain other Value Objects, but no Entities.
_Avoid_: Data type, struct, DTO

**Factory**:
A dictated DDD Element that creates an Aggregate, an Entity or a Value Object when that needs more than the operation of a Command, e.g. "Order Factory".
_Avoid_: Builder, constructor

**Repository**:
The computed DDD Element that stores the Aggregates of one Component and finds them by their ID or with a Finder. The Storage Style of the Component says what it stores. It no longer finds an Aggregate that has ended.
_Avoid_: DAO, store, table

**Storage Style**:
How the repository of a Component keeps its Aggregate: state-based or event-sourced. State-based means that it stores the current state. Event-sourced means that it stores all Domain Events that result from the Commands of the Component, and replays them to build the Aggregate again. It is always dictated; while nobody has said it, a Component is state-based. An event-sourced Component has no Finders, and one that keeps no data has no Storage Style.
_Avoid_: Persistence, storage type, database

**Implied Field**:
A field of the Aggregate of an event-sourced Component that follows from a Domain Event, although that doesn't carry it, e.g. "Order Baked sets baked to yes". A plain sentence says what the field becomes when the Domain Event is replayed. Dictastorm keeps it and doesn't interpret it. It is always dictated.
_Avoid_: Origin (that says where an operation gets data from), derived field, default, Step

**Creation**:
What the operation of a Command does with its Aggregate: make a new one, change an existing one, make it if it is missing, or end it. An Aggregate that has ended behaves as if it had never existed. That a Command ends its Aggregate is always dictated.
_Avoid_: Constructor, insert

**Origin**:
Where a field gets its value from, e.g. from the Command, or where a Domain Event comes from that no Command produces: from outside, or it is a point in time. A field of a Command can come from the Actor who issues it, and an input of a Lookup from the Actor who sees the Read Model: then the application knows the value, and nobody enters it. What an Actor supplies for a Command or Read Model is the Origin of each of these fields, also of a single field inside a group, an Entity or a Value Object: it comes from the Actor, the Actor enters it, or the Actor leaves it out. A Modeler says it for one Model, but the Actors of every Model that shows the same Command or Read Model are compared. The Origin is unknown while names and types don't decide whether it comes from the Actor and no Modeler has said it, while two Models say two different types for that field of the Actor, or in an export while two Models contradict each other about it.
_Avoid_: Original (that is an Element in another Model), mapping

**Returned Value**:
A value that a Command returns besides the ID of a new Aggregate, because its operation has just generated or calculated it, e.g. an API key or a price. It is a field of the Aggregate, or it is not stored. It is always dictated. A Command never returns data that was already there; a Read Model shows that.
_Avoid_: Result (that is what a dictated operation returns), response, output

**Lookup**:
How a Read Model is found: by its inputs, such as a customer ID, or there is only one. If an Actor sees the Read Model, an input can come from this Actor.
_Avoid_: Key, index, filter, Finder (that returns Aggregates)

**Finder**:
A dictated operation of a repository that returns Aggregates, e.g. "Find Customers with High Revenue".
_Avoid_: Query, search, Read Model (that is what an Actor looks at)

**Projection**:
What updates a Read Model when a Domain Event happens. There is one for each pair of Domain Event and Read Model.
_Avoid_: Policy, sync, listener

**Business Rule**:
A plain sentence that says what must hold, attached to a DDD Element or to one operation. Dictastorm keeps it and doesn't interpret it.
_Avoid_: Policy (that is an Element kind), constraint, validation

**Invariant**:
A Business Rule attached to an Aggregate, Entity or Value Object, so it always holds. A rule attached to an operation applies to that operation only.
_Avoid_: Constraint, check

**Step**:
One plain sentence in the ordered list that says how an operation or a Projection works.
_Avoid_: Logic, pseudocode, instruction

**Rejection**:
The named reason why an operation refuses, e.g. "Cart Full". Nothing is stored or published then. If someone should react to the refusal, it is a Domain Event instead.
_Avoid_: Error, exception, Failure (that is why a Statement failed)

### Platform Layer

**Archetype**:
The sort of application a Blueprint is for: web application or CLI. It names no programming language, framework or database.
_Avoid_: Platform, target, template

**Crossing**:
A place where something enters or leaves a Component or a Policy, such as an Actor issuing a Command. The Archetype decides what it becomes.
_Avoid_: Endpoint, interface, boundary

**Gateway**:
The Platform Element through which the application sends Commands to another System, with one operation per Command. Another Bounded Context in the same Blueprint is a part of the application and needs none.
_Avoid_: Client, connector, proxy

**Inbound Event Adapter**:
The Platform Element that receives a Domain Event from outside the application.
_Avoid_: Webhook, listener

**Outbound Event Adapter**:
The Platform Element that hands a Domain Event to the outside.
_Avoid_: Publisher, webhook
