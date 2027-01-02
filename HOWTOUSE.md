# How to use Dictastorm

This page explains how Dictastorm is organised and how to work with it: on your own, or as a small group in a video call. The words in capitals (Room, Wall, Model, Statement, …) mean exactly what [`GLOSSARY.md`](GLOSSARY.md) says.

If you are new, read the first four sections, up to [Working as a small group](#working-as-a-small-group-in-a-video-call). The rest is for looking things up:

- **Get started:** [The mental model](#the-mental-model) · [Getting started](#getting-started) · [Working alone](#working-alone) · [Working as a small group](#working-as-a-small-group-in-a-video-call) · [Logging in](#logging-in)
- **The pages:** [The Model page](#the-model-page) · [The Wall and the Room](#the-wall-and-the-room) · [When a Statement fails](#when-a-statement-fails)
- **What you can dictate:** [The process](#tell-little-stories) · [Data](#the-data-of-a-command-domain-event-or-read-model) · [The inside of a Component](#what-is-inside-a-component) · [Another Model](#an-element-of-another-model)
- **Finish a Model:** [Gaps, and what can I say?](#gaps-and-what-can-i-say) · [Exporting](#exporting)

## The mental model

Think of a building with exhibition rooms.

- A **Room** is the place your group works in. It has a name, one API Key and an invite link. Whoever has a link into it may enter, unless the Room is [restricted](#restrict-a-room). With a [read-only link](#show-a-room-without-letting-anyone-change-it), others can look at it without changing anything. You need not log in, but on some installations [you can](#logging-in).
- A **Wall** is a named place in the Room. Models hang on it side by side, like paintings in a museum. A Room starts with one Wall, called "default". Add more when you want to group Models, e.g. one Wall per workshop day.
- A **Model** is one event storming model of one process. It hangs on exactly one Wall.
- A **Bounded Context** is a part of the application in which each word has one meaning, e.g. Warehouse. Each Model belongs to exactly one, and several Models can share one. A Room starts with one, the "Default context". It has nothing to do with the Walls: Models of one Bounded Context may hang on different Walls.
- A **Statement** is what you dictate into a Model at one time, such as "the customer books a ticket". The AI turns it into changes to the Model, and Dictastorm draws the new diagram. Corrections are Statements too: "rename Seat Reserved to Seat Held".

```
Room ── API Key, invite link
 ├── Wall "default"
 │    ├── Model "Ticket Booking"  ← Statements, one after another
 │    └── Model "Refunds"
 └── Wall "Day 2"
      └── Model …
```

A few rules follow from this:

- **Statements are processed one at a time**, in the order they arrive. If one fails, its Model's queue stops until someone presses Retry or Remove.
- **Everyone sees the same thing.** Pages refresh by themselves within a few seconds, so each Modeler sees what the others dictate.
- **Undo takes back the Model's last Statement**, whoever dictated it. A [Title that somebody typed](#the-title) stays, and so do the Hot Spots from the [questions of coding agents](#questions-of-a-coding-agent).
- **Modelers never erase a Model.** You can take it off its Wall and hang it back. Only the Admin, who runs the installation, can erase a Model for good, and only one that is taken off.
- **The API Key belongs to the Room.** Every Model in the Room uses it, and its owner pays for the AI.

### From a rough process to a Blueprint

A Model grows from rough to fine, and you can stop at any point:

1. **Process level.** You tell what happens, and who or what makes it happen. You get Domain Events, Commands, Actors, Policies, Read Models, Systems and Hot Spots.
2. **Design level.** You split the System under Design into Components that handle its Commands.
3. **The inside.** You say which data there is, and what each Component consists of. Dictastorm computes the services, the aggregate and the repository, and you add only what it can't know.
4. **The Blueprint.** You export one or more Bounded Contexts, with all their Models, as one file, from which a coding agent builds the application.

## Getting started

1. Open [dictastorm.de](https://dictastorm.de), type a Room name and press **Start a Room**.
2. Open **Room…**, paste an [Anthropic API key](https://console.anthropic.com/) and press **Save**.
3. Press **New Model** on the Wall.
4. Click into the field at the top and dictate your first Statement with your OS or keyboard dictation. Press Enter. You can also type it.
5. Dictastorm asks for your name once, keeps the Statement meanwhile, and sends it when you press Enter. Your name is shown with each of your Statements. To change it, click ✎ next to it. Your browser remembers the name, or your [login](#logging-in) does.

Bookmark the Room's page. Without a login, a link is the only way back in. If you are [logged in](#logging-in), the start page also lists the [Rooms you visited](#rooms-you-visited).

Dictate in the language you like. The names in the Model and the summaries follow it. The buttons and dialogs are in English.

## Working alone

Go from rough to fine, just like on a paper wall.

1. **Say how it starts, then tell the story.** Begin with "the process starts when …". Then dictate what happens, in order, as short stories or as single Domain Events in the past tense: "the order was placed", "the pizza was baked", "the pizza was delivered". Don't worry about structure yet.
2. **Add who does what.** "The customer places the order." This brings in Actors and Commands. Name other Systems where they act: "the payment provider charges the card".
3. **Add reactions and information.** Policies: "whenever the order is placed, the kitchen starts baking". Read Models: "the driver sees the delivery address".
4. **Mark what you don't know.** "Hot Spot: what happens when the customer is not at home?" Hot Spots keep open questions visible without stopping you.
5. **Go to design level, if you want.** Bring in Components: "the Order component handles Place Order". Then switch to the Responsibility-based View.
6. **Describe the data and the inside.** "Place Order carries a delivery address." Then step inside a Component and say what it consists of and which rules hold.
7. **Close the Gaps.** Everything red is still undecided. Click it to see what you can say.
8. **Take it with you.** **Export…** opens a menu: a [Blueprint](#exporting-a-blueprint) for a coding agent, the [PlantUML source](#exporting-plantuml) of the open diagram, a [Script](#exporting-a-script) to read, or a [PDF](#exporting-a-pdf) to pass on.

Tips:

- Keep each Statement short. Short Statements give better results and are easier to Undo.
- Read the summary and the diagram after each Statement. Dictastorm outlines what the last Statement changed.
- If the AI got it wrong, say what's wrong ("Seat Reserved comes before Payment Received") or press Undo.
- Start a new Model for a new process instead of growing one huge Model. Models can [refer to each other](#an-element-of-another-model).
- If you don't know what to say, press **+ What can I say?**.

## Working as a small group in a video call

Dictastorm works best with about two to six people. Everyone joins the call, and everyone opens the Room in their own browser.

**Before the call**, the facilitator starts the Room, pastes the API Key, adds a Wall for the session if needed, and creates the first Model.

**At the start**, the facilitator opens **Room…**, presses **Copy invite link** and pastes it into the call's chat. Each person opens it, clicks the Model, and gives their name with their first Statement.

**Then choose how to dictate.** Two ways work well:

- **One scribe.** The group talks, and one person dictates what the group agrees on. This is calm and works well for groups new to event storming. The facilitator can share their screen, but everyone sees the Model in their own browser anyway.
- **Everyone dictates.** Each person dictates their own Statements into the same Model. Statements queue up and are processed in order, so nothing gets lost. Agree on one rule: before pressing Undo, say so out loud, since Undo takes back the last Statement, whoever dictated it.

**Split up for bigger topics.** Give each pair or breakout room its own Model on the same Wall, e.g. "Ordering", "Kitchen", "Delivery". Later, everyone meets at the Wall and walks through the Models together.

**Use Hot Spots for disagreements.** When the group can't agree, dictate a Hot Spot and move on. Come back to the Hot Spots at the end.

**After the call**, the Room stays as it is. Share the invite link with whoever wasn't there, create a [read-only link](#show-a-room-without-letting-anyone-change-it) for those who should only look at the Models, export the diagrams as [PlantUML](#exporting-plantuml), pass on a Model as a [PDF](#exporting-a-pdf), export a [Script](#exporting-a-script) if you recorded the call and want to transcribe it, or take off Models you no longer need. Remove the API Key in **Room…** if no one should spend it anymore.

## Logging in

Dictastorm can recognise you on every device, if whoever runs the installation switched that on. Then the start page has a link **Log in**. You don't have to: without a login, you can do everything except [restrict a Room](#restrict-a-room) or enter a restricted one.

1. Press **Log in**, type your email address and press **Mail me a code**.
2. Type the code from the mail into the same page. It has eight digits and works once, for 20 minutes. If the mail is slow, wait for it: a new code makes the earlier one worthless. After three wrong tries you need a new one. Dictastorm mails at most five codes an hour to one address.
3. The first time, your login takes the name that your browser remembers, or asks for one. Then you are back on the page you came from.

There is no password, and you need not register. The start page says who is logged in, and only you see your email address. A login lasts until you log out, or until you haven't used Dictastorm on that device for 30 days.

- **Your name belongs to your login.** Change it with **Change your name** on the start page, or with ✎ on a Model page. It then counts for your new Statements on every device where you are logged in. Earlier Statements keep the name they have.
- **Log out** ends the login on this device only. After that, the name that this browser remembers counts again.
- **Delete my login** asks first. Then it erases your email address, the name kept with it, the list of the Rooms you visited, your invitations and your [agents](#connect-a-coding-agent) in every Room, and logs you out on every device. Your Statements stay as they are, with your name, and so do the [questions](#questions-of-a-coding-agent) of your agents. You can log in again at any time, with a new login. A restricted Room then lets you in only with its invite link.

### Rooms you visited

While you are logged in, the start page lists the **Rooms you visited**, on every device. Click one to go back to its Walls and Models.

- A Room gets on the list when you enter it while you are logged in, by its invite link or by a link to one of its Walls, to one of its Models or to its [Bounded Contexts page](#bounded-contexts), or when you start it. The Room you visited last comes first.
- Each Room has the name that it had at your last visit. If somebody renames it, you see the new name once you enter it again.
- A Room that you opened by its [read-only link](#show-a-room-without-letting-anyone-change-it) while you were logged in is on the list too, marked "read-only". Click it to read the Room again by that link. Once you enter the Room by another link, it has its normal entry, and that stays when you later read it.
- If the read-only link was replaced or removed, the entry says so and you can't click it. Ask for the new link. Once you open it, the entry works again.
- A Room that the Admin closed stays on the list, marked "(closed)". A Room that was erased disappears.
- A Room that was [restricted](#restrict-a-room) without you being invited is marked "Restricted: you need an invite link". You can't click it, and it keeps the name from your last visit. If you then open its read-only link, the entry is marked "read-only" and leads there, until you can enter the Room again. While the Admin has closed it too, it is marked "(closed)" and "Restricted", because an invite link wouldn't help then.
- **Take off the list** removes a Room from your own list. Nothing else changes, and the Room comes back when you enter or read it again.

Only you see your list. It says where you were, not where you may go: a Room on it may let you in no more, because it is closed or restricted.

## The Model page

![The inside of the Component Shopping Cart: its service, aggregate, repository and Value Object, and example sentences for a field whose type is undecided.](docs/images/inside-a-component.png)

From top to bottom:

- **The line above the field** leads back to the Wall. The Room's name opens the Room dialog. **Bounded Contexts**, at the right, opens [their page](#bounded-contexts).
- **The Title** is the Model's name. The AI sets it once the process is clear. Click it to [type another one](#the-title).
- **The field** takes your Statement. After every click the cursor goes back to it, so you can go on dictating.
- **The status line** says whether your Statement is queued or being processed, and then what the AI changed. Read it: the AI also says there what it inferred or left out.
- **The button bar** has all actions. On its right is the key to the colors in the open diagram; **Key** shows it for all kinds of Elements. **New** starts another Model on the same Wall. The open one stays.
- **The tabs** switch between the two Views.
- **The Statements** are at the right, each with its Modeler and its summary. Click **Statements** to hide or show them.

### The Title

Click the Title at the top of the page and type. **Enter** saves it, and so does leaving the field. **Esc** puts the old one back. While the Model has no Title, the field says "Untitled". The others see the new Title within a few seconds, also on the Wall and in the diagrams of other Models that name this one.

- You can also dictate it: "call it Ticket Booking".
- The AI changes a Title that you typed only when a Statement asks for it. If you empty the field, the AI may name the Model again.
- **Undo** leaves a typed Title as it is, because it isn't a Statement. To get the old one back, type it again. If a Statement replaced the Title you typed, Undo of that Statement brings yours back.
- You can type a Title while a Statement is being processed. Yours stays, also if that Statement sets another one.

### The two Views

The **Time-based View** shows the process along the time line, from its Triggers on the left to its Outcomes on the right. The **Responsibility-based View** shows each Component with the Commands it handles and the Domain Events that result. It fills only once you dictate Components.

### Step inside

Click a **Component, Policy or System** in either View to step inside it. You see one diagram of it, with its Commands on the left and its Domain Events on the right, each with its fields. A Policy has its Domain Events on the left and its Commands on the right.

- Inside a Component are its parts: a service, an aggregate and a repository. What Dictastorm computes has a dashed border. What you dictated has a solid one.
- Inside a Policy is its service, between the Domain Events it reacts to and the Commands it issues.
- Inside a System are only its Commands and Domain Events.

The bar above the diagram leads back to the View and to the other Components, Policies and Systems. **Esc** goes back too. You can go on dictating meanwhile, and you can bookmark the page or send its link. If someone removes the Component you are in, the page says so and you stay there; Undo brings its diagram back. If the Component or Policy belongs to a [Module](#modules), the bar says so beside its name: "Module: Storage".

### The field panel

Click a **Command, Domain Event, Read Model or Actor** in any diagram. Its fields take the place of the Statements, with their types. The panel also shows:

- which Component or System handles the Command or produces the Domain Event, with a link inside it
- where a Domain Event comes from that no Command produces, or that it is private
- how a Read Model is found and updated
- what the application knows about an Actor: "Known by customer ID"
- for each Actor who issues a Command, [what comes from the Actor](#what-comes-from-the-actor), what they enter and what is left out; the same for each Actor who sees a Read Model, for what it is found by
- in red, what is undecided. Click a red line to unfold example sentences.

You can go on dictating meanwhile. ✕ or **Esc** brings the Statements back.

### What the last Statement changed

Dictastorm outlines it until the next Statement. In a View, it outlines a Component if only its inside changed; step inside to see what. Inside a Component, the bar marks the others that changed.

### Zoom, menu and shortcuts

**Fit** shows the whole diagram, and **100%** its real size. Your browser remembers the choice. **Menu** lists what you can do right now; type to filter it.

| Keys                           | What they do                                                                     |
| ------------------------------ | -------------------------------------------------------------------------------- |
| Enter                          | sends the Statement                                                              |
| Ctrl+K                         | opens the menu                                                                   |
| Ctrl+Z                         | Undo; in the Title, or while there is text in the field, it undoes your typing   |
| Alt+1, Alt+2                   | Time-based View, Responsibility-based View                                       |
| Esc                            | closes what is open: example sentences, then the field panel, then the Component |
| Esc in the Title               | puts the old Title back                                                          |
| Ctrl + scroll over the diagram | zooms                                                                            |

On a Mac, press ⌘ for Ctrl and ⌥ for Alt.

## The Wall and the Room

On the **Wall** you see each Model's Title, how many Statements it has, and both Views in small. A line such as "5 Components · 3 Gaps · 1 Hot Spot" says how far it has come and what is still undecided; what it has none of is left out. Click the Title or one of the Views to work on the Model.

As soon as the Room has more than one Bounded Context, each Model also shows the name of its own below its Title.

- **+** next to the Walls adds a Wall.
- **✎** next to the Walls renames the one that you see.
- **Order** hangs the Models alphabetically, oldest first or newest first, for everyone in the Room.
- **Take off** moves a Model to the "Taken off" list at the foot of its Wall, and **Hang back** puts it back. A [Component that it shares with other Models](#a-component-of-another-model) then lacks the Commands of this one there, until it hangs again. Its link keeps working, unless the Admin erases the Model. Then the link says "Not found".

The **Room dialog** opens with **Room…** on the Wall, or with the Room's name on a Wall or a Model page. It has two tabs:

- **General**: rename the Room, and save or remove the API Key.
- **Access**: copy the invite link, make a new one, and create a [read-only link](#show-a-room-without-letting-anyone-change-it). If you are logged in, you can also [restrict the Room](#restrict-a-room). The tab lists who is invited. If you are logged in, you can also [add an agent](#connect-a-coding-agent).

Anyone in the Room can do all of this, except restrict it or add an agent without a login.

Dictastorm never shows the API Key again, only its beginning and its end. An API Key unused for 30 days is deleted. A red badge next to the Room's name says "No API Key", or that Claude refused it. Click the badge to paste a new one.

### Bounded Contexts

If a word such as "Order" means one thing in the warehouse and another in accounting, give each part of the application its own Bounded Context.

The **Bounded Contexts page** shows those of the Room side by side, each with its Models and its [Modules](#modules). **Bounded Contexts** opens it, next to **Room…** on the Wall and at the top of the Model page. The Room's name leads back to the Walls.

- **Add one** with **+ Bounded Context**, **rename one** with ✎, and **remove one** with 🗑. Each needs a name of its own. Press Enter to save a name, or Esc to leave everything as it is.
- You can remove one only when no Model belongs to it. Models that are taken off count too, so the page lists them as well, marked "taken off". The last one always stays. Where you can't remove one, the page says why.
- **Choose the one of a Model** at the top of the Model page, in the list "Bounded Context". It appears as soon as the Room has more than one. The choice is saved at once, for everyone in the Room, and you can change it at any time. The diagrams of the Models that refer to this one are drawn again, because they show [another Bounded Context as a System](#an-element-of-another-model). A [Component of another Model](#a-component-of-another-model) can only be used within one Bounded Context, so the choice can also open or close a Gap.
- A new Model belongs to the oldest Bounded Context of the Room, until you choose another one.
- You can't dictate any of this. If you say "this belongs to the Warehouse context", nothing changes, and the summary says where to choose it. **Undo**, **Take off** and **Hang back** leave the choice as it is.

You export [whole Bounded Contexts](#exporting-a-blueprint). If another System in a Model has the name of another Bounded Context, it is that one, and a [Gap](#gaps-and-what-can-i-say) may ask which of its Commands you mean.

### Modules

A Bounded Context can have Modules, the chapters of its story. The Warehouse has Inbound, Storage and Outbound. A Module groups the Components and Policies that belong together. It has no rules of its own, and no Module is inside another one. You needn't use any.

- **Add, rename or remove one** on the [Bounded Contexts page](#bounded-contexts), with **+ Module**, ✎ and 🗑 below its Bounded Context. Each needs a name of its own there. You can always remove a Module, and the page doesn't ask first. What belonged to it then belongs to none.
- **Say what belongs to it:** "Stock Item belongs to the module Storage". That works for Components and Policies, and each belongs to at most one Module. A later Statement replaces an earlier one, and "Stock Item belongs to no module" takes it back.
- "Stock Item belongs to Storage" is enough, unless a Component is called Storage too. Then a Hot Spot asks which one you mean.
- If you name a Module that isn't there, a Hot Spot asks you to add it on the Bounded Contexts page. Then say the sentence again. The AI never guesses a Module, and a Component or Policy without one is no Gap.
- For a [Component of another Model](#a-component-of-another-model), say it in the Model with the Original. All Models then show it.
- If you give a Model another Bounded Context, its Components and Policies belong to no Module there. The Model remembers the old ones: they show again if you give it the old Bounded Context back.
- **See what belongs to it** on the [Bounded Contexts page](#bounded-contexts), below each Module. "Nothing yet" means that nothing does. As soon as the Bounded Context has a Module, the list "In no Module" shows the Components and Policies that belong to none. A click on one opens its inside. A Component of several Models is listed once, from the Model with the Original. Models that are taken off are left out. The page only shows all this: you change it by dictating.
- The two Views don't show Modules. You also see the one of a Component or a Policy when you [step inside](#step-inside).

### Restrict a Room

At first, whoever has a link into a Room may enter it and change it. If you want only certain people in it, restrict it. This needs the [login](#logging-in), so it works only on installations that have it.

Open the **Room dialog** and look on its **Access** tab, under "Invite":

- **Copy invite link** copies the link for the people you want in the Room. Whoever opens it while they are logged in is invited, also while the Room is still open. The dialog lists everyone who is invited, by name and with the date.
- **Restrict this Room** lets in only invited Modelers from then on. You are one of them. Before you press it, the dialog says which visitors would lose access. It knows only those who were logged in. It also replaces the invite link, so nobody can be invited with one they got earlier. Send the new link to whoever should still get in. If the Room has a [read-only link](#show-a-room-without-letting-anyone-change-it), that is removed. So are the [agents](#connect-a-coding-agent) of everyone who isn't invited.
- **New invite link** replaces the link, and the old one stops working. The dialog says so, and **Copy invite link** then copies the new one. Whoever is invited stays invited. Do this if the link got to people you don't want in the Room.
- **Remove** next to a name shuts that person out of a restricted Room at their next action, and makes a new invite link, so that they can't come back with the old one. The [read-only link](#show-a-room-without-letting-anyone-change-it) is removed too, and so are their [agents](#connect-a-coding-agent). You can't remove yourself.
- **Lift the restriction** opens the Room for everyone who has a link again. The invitations stay, for the next time you restrict it.

Nobody owns a Room: every invited Modeler can do all of this. Statements that were waiting when the Room was restricted are still processed.

Whoever is not invited sees only that the Room is restricted and that they need an invite link, not even its name. From there, a link leads to the start page. If you are invited but not logged in, log in there. If you open the invite link of a restricted Room without being logged in, Dictastorm asks you to log in first and then takes you into the Room.

If nobody can get in any more, the Admin can lift the restriction. If login is switched off later, a restricted Room stays shut until the Admin does that.

### Questions of a coding agent

A coding agent that is [connected to the Room](#connect-a-coding-agent) may find something that your Models don't say. Then it can ask an **Agent Question**. Its text becomes a Hot Spot in the Model, at the Element it is about or at none. The AI that processes your Statements isn't asked for that, so it costs the Room nothing.

- The question stands among the Statements at the right, marked "Agent Question", with the agent's name. It stays there when its Hot Spot is gone.
- **To answer it,** dictate a Statement that decides the matter, such as "only the Warehouse Clerk reserves stock". The Hot Spot goes away like any other.
- **To drop it without an answer,** press **Remove Hot Spot** at the question. Nothing brings that Hot Spot back, not even Undo.
- **Undo** takes back the last Statement, also if a question was asked since. The Hot Spot stays, unless the Element it is attached to goes. If the Statement had answered the question, its Hot Spot comes back.
- An agent can have at most 5 open questions in a Room. It can ask again once one of their Hot Spots is gone. The questions in a Model that is taken off don't count.

### Show a Room without letting anyone change it

To show your Models to somebody who shouldn't change them, such as a stakeholder, give them a **read-only link**. Open the **Room dialog** and look on its **Access** tab, under "Read-only link":

- **Create read-only link** makes one. Until then, the Room has none.
- **Copy read-only link** copies it. Whoever opens it sees all Walls and Models of the Room, without a login.
- **New read-only link** replaces it, and the old one stops working, for everyone who has it.
- **Remove read-only link** takes it away.

Readers see the Statements with the names of the Modelers, and the diagrams change as you dictate. They can step inside Components, look at fields and Gaps, and export PlantUML, a Blueprint, a Script or a PDF. They can't dictate, undo, change the Title, remove the Hot Spot of an Agent Question, take off or add anything, and they don't see the Room dialog. If they are logged in, the Room is on their list of [Rooms you visited](#rooms-you-visited), and leads back to this link. Without a login, they should bookmark it.

The link also works while the Room is [restricted](#restrict-a-room): anyone who has it can read the Room without being invited. When you restrict an open Room, or remove somebody from a restricted one, the read-only link is removed, because somebody who should stay out may have copied it. The dialog says so before. Create a new one if you still need it.

Keep in mind:

- Give readers only the read-only link. Whoever has another link into an open Room can change it. Only restricting the Room stops that.
- Readers can pass the link on. You can replace it for everyone, but you can't shut out one reader.

### Connect a coding agent

You can connect your own coding agent, such as Claude Code, to a Room. This needs the [login](#logging-in), so it works only on installations that have it.

1. Open the **Room dialog** and look on its **Access** tab, under "Agents". Type a name, such as "Anna's laptop", and press **Add agent**. Everyone in the Room sees the name, and no other agent there can have it.
2. The tab shows the **Agent address**. Copy it into your coding agent. In Claude Code, that is `claude mcp add --transport http dictastorm <Agent address>`, and then `claude mcp login dictastorm`.
3. Your coding agent opens Dictastorm in the browser. Log in if you are asked to. The page names the agent and the Room, and says what the agent will be able to do. Press **Allow**, or **Refuse**. Allow it only if you have just started this yourself.

You never see or copy a secret. The Agent address isn't one: only you can allow your agent.

**Which agents can be connected:** those that say what they are with a document that their maker publishes (a "Client ID Metadata Document"). Claude Code does. So do recent versions of Codex, GitHub Copilot, VS Code, Zed and opencode, but only Claude Code has been tried. If yours asks for a client ID, or its login fails, install its newest version first. In January 2027, we found no such document for Gemini CLI, Cline and Cursor, so they probably can't be connected yet.

- **It stays connected** until somebody removes it, also if you log out. There is one exception: when an old secret of the agent is used again, somebody may have copied it, so Dictastorm ends the connection. That can also happen when you use the same agent in several sessions at once. Then connect it again and press **Allow**.
- **Several devices:** add an agent for each, with a name of its own. If you connect the same one again, the page says that the earlier connection ends.
- **Another Room:** add the agent there too. Each Agent address leads to one Room.
- **Remove** next to a name ends an agent at its next step. Whoever may enter the Room can do that, also without a login. The others keep working, and the name can be used again. Its [questions](#questions-of-a-coding-agent) stay, with its name.
- **"not connected yet"** marks an agent that nobody has allowed so far, or whose connection has ended. **Copy Agent address** is there for those that you added.
- An agent may enter the Room only as long as you may. It is removed when the Room is [restricted](#restrict-a-room) and you aren't invited, when you are removed from it, and when you delete your login.

**What a connected agent can do:** two things, and only in this Room. Dictastorm tells it how, so you only have to say what you want, e.g. "Read the Blueprint of the Warehouse as a web application, and ask what you need to know before you build it."

- **Read the [Blueprint](#exporting-a-blueprint)** of one or more Bounded Contexts, as it is at that moment. It is the same that you would export from a Model on a Wall, so nobody has to hand over a file after each change. The agent has to name the archetypes each time, so tell it whether you want a web application, a CLI or both. It gets no strict Blueprint.
- **Ask [Agent Questions](#questions-of-a-coding-agent)** about an Element or a whole Model. An agent isn't told when you have answered. Ask it to read the Blueprint again.

It can't dictate, change or remove anything, and it doesn't see your Statements. Neither costs the Room anything, because the AI that processes your Statements isn't asked.

### If the Room is closed

The Admin, who runs the installation, can close a Room. Nobody can enter it then, and its API Key is deleted. Every link into the Room says that the Admin closed it, when, until when they can reopen it, and on which day it will be erased, and a page that is still open says so at its next action or refresh. For 30 days, the Admin can reopen the Room, and all its Walls and Models are back. Paste an API Key again to go on. After that they can't, and within a day the Room is erased with everything in it, and its links say "Not found". Only the Admin can close, reopen or erase a Room.

## When a Statement fails

The status line says why, and offers **Retry** and **Remove**. Until you press one of them, the Model's other Statements wait, and Undo is switched off.

| What happened                                                                              | What to do                                                                                                     |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| The Room has no API Key, or Claude refused it                                              | Paste one in the Room dialog. The Statements that failed for this reason are retried by themselves.            |
| The organization behind the API Key can't pay                                              | Raise its limit in the [Claude Console](https://console.anthropic.com/) and press Retry, or paste another key. |
| Claude is busy                                                                             | Wait a minute and press Retry.                                                                                 |
| The Admin closed the Room while Claude was working on the Statement, and reopened it later | Paste an API Key in the Room dialog and press Retry, or press Remove.                                          |
| Something is wrong with this Statement in particular                                       | Press Retry once. If it fails again, press Remove and say it differently, or in smaller steps.                 |

A failed Statement changes nothing in the Model.

## Tell little stories

A Statement doesn't have to be one sticky note. Dictate a whole sentence of what happens, and the AI splits it into Elements of the right kinds and links them in event storming order. A few phrases also tell the AI where in the process you are.

### "The process starts when …"

> The Pizza Ordering process starts when the hungry customer looks at the menu and decides to add one pizza to the shopping cart.

"The process starts when" marks what follows as the **Trigger**: the thing that sets the process going. Dictastorm draws the Trigger in the **Triggers** box at the left edge of the Time-based View. From this one Statement, the AI makes:

| Words                                           | Element                                            | Where it goes                                        |
| ----------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------- |
| "the hungry customer"                           | Actor _Hungry Customer_                            | Triggers box                                         |
| "decides to add one pizza to the shopping cart" | Command _Add Pizza to Cart_                        | Triggers box                                         |
| "looks at the menu"                             | Read Model _Menu_, linked to the Actor             | Triggers box, as the information behind the decision |
| (what the Command results in)                   | usually a Domain Event, e.g. _Pizza Added to Cart_ | the first step of the process                        |
| "Pizza Ordering"                                | the Model's Title, once the AI sets it             | top of the page and on the Wall                      |

"Looks at" and "decides to" are not steps of their own. The Menu is what the customer reads, and the decision is what they then do, so the AI folds them into the Read Model and the Command and says so in its summary.

A process can also start without a person. Then the Trigger is a Domain Event from outside, or a point in time:

> The process starts when the payment provider reports a chargeback.
>
> The process starts at the end of every month.

Other phrases work too: "it begins with …", "first, …".

### "… and then we're done"

The counterpart marks the **Outcomes**, drawn in the **Outcomes** box at the right edge:

> The customer receives the pizza, and then we're done.

An Outcome is a Domain Event (the result for other Systems), a Read Model (the result for the user), or a Command sent to another System that never answers.

### More phrases worth knowing

- **"whenever …, then …"** makes a Policy: "whenever a pizza is added to the cart, the shop shows the cart".
- **Naming another System** sends the Command there instead of to the System under Design: "the payment provider charges the card".
- **"we're designing the …"** names the System under Design, e.g. "we're designing the Pizza Shop". Until you do, a Hot Spot asks for its name.
- **"Hot Spot: …"** records an open question.
- **"aggregate"** means what is inside a Component and holds its data. "The Order aggregate handles Add Pizza to Cart" therefore adds the Component _Order_, if it isn't there yet. To get a Component, just say "component".
- **"replace the System under Design by a component"** turns a process-level Model into a design-level one in one step.
- **"… carries …"** says which data a Command, a Domain Event or a Read Model carries: "Add Pizza to Shopping Cart carries a pizza ID, a quantity and, optionally, special wishes". The sticky then counts these fields, e.g. "3 fields".

Keep each story short: one to three steps. If the AI gets a part wrong, correct just that part with the next Statement.

## Describe the data and the inside

### The data of a Command, Domain Event or Read Model

A field has a name and a type: text, whole number, decimal number, yes/no, date, time of day, date and time, amount of money, a choice, or an ID.

- The AI infers a type only when the name makes it obvious, and says so in its summary. Every other field stays undecided, and the sticky counts it: "3 fields, 1 undecided".
- To decide a type, dictate it: "the size is a choice of small, medium and large", "the pizza ID identifies a Pizza".
- A field is required unless you say "may" or "optionally".
- A field can be a list, and it can be a group with fields of its own: "the Shopping Cart shows its lines, each with pizza name, quantity and price". The sticky counts the fields inside a group, not the group itself: "3 fields".
- "Pizza Added carries the same fields as its Command" copies the fields. After that, each has its own: changing the one doesn't change the other. A field is never copied unless you ask for it.
- "Place Order carries no data" says that nothing is missing. Otherwise the Blueprint marks the Command as a Gap, because nobody has described its fields. The same goes for Domain Events and Read Models, also for a point in time such as "End of Month Reached".
- To see the fields with their types, click the Command, Domain Event or Read Model in the diagram. That opens [the field panel](#the-field-panel).

### What the application knows about an Actor

Say it if the application knows who uses it, e.g. because they are logged in:

> The Customer is known by customer ID.

- These are fields of the Actor, with types, groups and lists like all others. You add, change and remove them in the same way: "the Customer is also known by an email address", "the Customer is no longer known by the email address".
- They can't be optional. Somebody who isn't logged in is an Actor of their own: "the Visitor looks at the menu".
- You needn't say it. An Actor without fields is normal, and nothing is red. Only a field without a type is a Gap.
- The sticky of the Actor counts the fields. Click it to see them. They are in the Blueprint too.
- **Say it once.** It holds in every Model of the Room that has an Actor of the same name, also in another Bounded Context. If you say it in "Order", "Delivery" takes the customer ID from the Actor too. A Model counts as long as it hangs on a Wall, and the open one always counts.
- If several Models say something about the Actor, it adds up. The field panel shows "↗ Order" beside a field that another Model says, with a link.
- Change or remove a field in the Model that says it. If you dictate that elsewhere, nothing changes, and the summary says where to go.
- If two Models say two different types for the same field, both say in red "two different types". Until that is decided, no Command and no Read Model takes the field from the Actor, and its origin is unknown.
- If "Customer" means two things in your Room, give one of these Actors another name.

### What comes from the Actor

If an Actor issues a Command, a field of the Command that the Actor has too, with the same name and type, comes from the Actor. Nobody enters it, so no customer can order as another one. Everything else is entered. Dictastorm works this out, and [asks where it can't](#when-it-is-unclear-what-comes-from-the-actor). If it is otherwise, say so:

> In Promote Employee, the Manager enters the employee ID.

> The sender ID is the customer ID of the Customer.

> The Visitor orders without a customer ID.

If an Actor sees a Read Model, the same holds for what it is [found by](#how-a-read-model-is-found-and-updated). "My Orders is found by the customer ID" uses that of the Customer who is logged in, so no customer can see the orders of another one. You can say here too what is otherwise:

> In the Employee File, the Manager enters the employee ID.

- Each sentence is about one Actor, one Command or Read Model, and one field. The Support Agent may enter the customer ID in Place Order, although it comes from the Actor when the Customer orders.
- If your sentence makes it clear, e.g. "a manager promotes another employee", the AI records it and says so in its summary.
- Say something else to replace it, or take it back: "forget that the Manager enters the employee ID". Then what Dictastorm works out counts again. It also goes away when you remove the Actor, the Command or Read Model, one of the two fields, or the Link between them.
- The field of the Actor may be one that another Model says. If no Model on a Wall says it any more, your sentence has no effect until one does again, e.g. after Hang back. If the Actor has no other matching field, the origin is unknown until then, and Dictastorm asks.
- It may be about a single field inside a group, an Entity or a Value Object. Name the group too: "the customer ID in the recipient is that of the Customer", or "the Customer enters the customer ID in the recipient". In a list, this holds for every entry.
- What you say about a whole group, e.g. "the Customer enters the recipient", holds for everything inside. What you say about a single field inside counts more.
- If the Command or Read Model is the one from [another Model](#an-element-of-another-model), say it in the Model where the Actor uses it.
- A Command gets no field by itself. "All Commands of the Customer carry the customer ID" adds it to each of them.
- If a Policy issues the Command, no Actor is there. Its fields come from the Domain Event or a Read Model, as [described below](#what-an-operation-creates-and-where-its-data-comes-from).
- Click the Command or Read Model to see it for each Actor: "From the Actor: customer ID", "Entered: lines", "Left out: customer ID". "Origin unknown: customer ID" means that nobody knows it yet: Dictastorm [asks about it](#when-it-is-unclear-what-comes-from-the-actor), or about the same field for another Actor first, or two Models say [two different types](#what-the-application-knows-about-an-actor) for it. The panel says nothing about it while none of its Actors has fields and you have said none of this.
- An operation, a Policy or a Projection that uses a Read Model finds it as before, by the fields of its Command or Domain Event.
- The Blueprint says it at each place where an Actor calls the application or sees a Read Model, and tells the coding agent never to take such a field from the request.

#### When it is unclear what comes from the Actor

A wrong guess would be dangerous: Managers could promote themselves, or a Visitor could order as somebody else. So Dictastorm asks:

- **The field is the ID of what the Command works on.** "Change Address: is the customer ID that of the Customer, or does the Customer enter it?" The same goes for Promote Employee and a Manager who is known by an employee ID. A Command that creates something new, such as Place Order with a customer ID, needs no question. For a Read Model, it is the ID of what it shows: a Manager may look up their own Employee File or that of somebody else. My Orders shows orders and not a customer, so its customer ID needs no question.
- **Another Actor doesn't have the field.** The customer ID in Place Order comes from the Customer. "Place Order: does the Visitor enter the customer ID, or leave it out?"
- **The names differ, but the IDs are of the same sort.** In Transfer Points, the sender ID and the recipient ID both identify a Customer. Once you have said that one of them comes from the Customer, the other one is entered.
- **The names are the same, but the IDs are of different sorts.** The Customer is known by a customer ID that identifies a User, and the customer ID in Place Order identifies a Customer. Dictastorm asks whether both are the same.
- **The field is inside a group.** The Customer is known by a customer ID, and the recipient of a parcel has one too. "Send Parcel: is the customer ID in the recipient that of the Customer, or does the Customer enter it?" Dictastorm asks this for every field inside a group, an Entity or a Value Object that the Actor has too, with the same name and type, also if it is no ID.
- **You said it in another Model only.** In "Order", you said that the payer name in Place Order is the company name of the Customer. "Returns" shows Place Order with the same Customer, so Dictastorm asks there too.
- **An Actor leaves out what the Command requires, or what the Read Model is found by.** Make the field optional: "the customer ID of Place Order is optional". Or say that the Actor enters it.

You answer with a sentence as above, for each Actor. A sentence about a whole group answers for everything inside. Until then, the origin is unknown. The field panel and the Blueprint say so, and never that the field is entered.

- The questions are in Models with Components only. Click the Command or Read Model inside a Component to see them in red. In a View, they are in the gray line, e.g. "2 more questions for the design". A Model without Components only shows "Origin unknown".
- If your Statement already gives the answer, e.g. "a customer changes their own address", the AI records it at once and nothing is asked.
- Dictastorm compares all Actors who issue the Command or see the Read Model, also those in other Models that show the same one, whatever their Bounded Context. A Model counts as long as it hangs on a Wall, and the open one always counts.
- An answer counts only in the Model where you give it. So answer in each Model that asks.
- A question may appear or go away because of another Model, e.g. when somebody gives an answer there or takes it off. If the Customer enters the customer ID there after all, nobody has to ask about the Support Agent here.
- If you export Models that contradict each other, e.g. the Visitor enters the customer ID in one and leaves it out in the other, the Blueprint says "origin unknown". The Blueprint dialog names each of these Models. Say the same in all of them.

### What is inside a Component

Dictastorm adds the service, the aggregate and the repository by itself. You say what the aggregate consists of:

> A Shopping Cart consists of Line Items. A Line Item is a Value Object with a quantity and a pizza ID.

- An **Entity** has an ID and may change, e.g. a Pizza on the Menu. A **Value Object** has no ID and is described only by its fields. The aggregate and an Entity may contain both, a Value Object only other Value Objects.
- Their fields work like those of a Command: "Line Item also has a price".
- Name the Component once. After that, "Line Item" is enough. Or step inside the Component first: "It has a delivery address", dictated inside _Shopping Cart_, goes to its aggregate. In a View, the same sentence means a Command, Domain Event or Read Model.
- What you say comes first, so "the Value Object Line Item has a quantity" works from every diagram. The summary names the place that was changed.
- If the AI can't tell which Component you mean, a Hot Spot asks, and your next Statement answers it.
- Commands, Domain Events and Read Models can use the Value Objects of every Component: "the lines of the Cart View are a list of the Value Object Line Item". The sticky then counts the fields inside, and the field panel shows them. Other Components need Value Objects of their own, and refer to an Entity or another aggregate only by its ID.
- If the lines already have fields of their own, those stay and a Hot Spot asks which description applies. Say "the lines are a list of the Value Object Line Item" or "keep the pizza name, quantity and price".
- If you remove a Value Object, the fields that held it are undecided again, and the summary names them.
- "The price calculator keeps no data" takes away the aggregate and the repository. If you already described the aggregate, a Hot Spot asks which is right.
- "The Agent is event-sourced" changes how the Component stores its aggregate. See [How a Component stores its data](#how-a-component-stores-its-data).
- A Policy can have Value Objects too, but it keeps no data. If a rule needs a memory, make it a Component.
- "Move Line Item to Order" moves a Value Object to another Component. If you remove a Component, everything inside goes with it.

### Business Rules, steps and Rejections

Say in plain sentences what must hold and how something works. Dictastorm keeps your sentences, shows them inside the Component and puts them into the Blueprint. It doesn't interpret them.

> A Shopping Cart holds at most 20 pizzas. Otherwise it is rejected with Cart Full.

- A **Business Rule** about an aggregate, an Entity or a Value Object is an **Invariant**: it always holds. One about a Command applies only there: "a pizza can only be added while the shop is open". Inside the Component, each starts with "§".
- An Invariant of an aggregate or an Entity needs the name of its **Rejection**. Until then it says in red "rejection not named", and the Blueprint marks a Gap. If nothing can break the rule, say so and why: "this rule can't be broken, because the quantity is increased". The AI checks your reason against the Model. If the Model contradicts it, your rule is kept as you said it, and a Hot Spot names the contradiction. An Invariant of a Value Object needs no Rejection.
- **Steps** say how a Command is handled, or what a Policy does when its Domain Event happens: "to add a pizza, first find its Line Item, then raise its quantity". They are numbered. Change one at a time: "before that, check the pizza ID", "do the third step first", "remove the last step".
- A Rejection can also stand on its own: "Add Pizza is rejected with Pizza Sold Out". If someone should react to the refusal, dictate a Domain Event instead.
- All of this is optional. No rules and no Rejections are not a Gap. A Command without steps only says "steps not described".
- Steps and rules of a Command stay with it when another Component handles it, and go away when you remove it. While no Component handles it yet, they are kept but not shown. A Command of another System has none.
- A Policy keeps no data. If one of its steps needs a memory, such as "only when all pizzas are baked", a Hot Spot proposes a Component.

### Operations, services, factories and Finders

Dictastorm gives a Component one service with an operation for each Command, and gives the aggregate one operation for each Command too. That is often enough. Say more only where you know more:

> Transfer Money calls Withdraw and Deposit. Withdraw takes an amount and hands over Money Withdrawn.

- **Operations of the aggregate** take the place of the computed one for the Commands you name. Several Commands may use the same operation. If a Command uses several and you don't say which one hands over a Domain Event, a Hot Spot asks.
- **Entities and Value Objects** can have operations too: "a Line Item can raise its quantity". A Value Object never changes, so its operation returns a new one. Having none is not a Gap.
- Say what an operation takes and returns as you describe fields: "Compute Interest takes a balance and returns an amount of money". While nobody has said what it takes, it says "no fields described" in red. "It takes nothing" settles that.
- "The Application Service Checkout has the Command Place Order" gives this Command to a service of your own. The computed service keeps the others, and disappears when none are left. If the Command moves to another Component, it leaves your service.
- A **Domain Service** holds logic that belongs to no single aggregate, Entity or Value Object. If you only say "service", it is shown in red as "sort of service undecided", until you say which sort it is.
- A **factory** creates the aggregate, an Entity or a Value Object: "the Order Factory creates an Order from a cart ID".
- A **Finder** finds aggregates in the repository: "find all customers with a high revenue". Say in Business Rules what makes one match. What an Actor only wants to look at is a Read Model. An event-sourced Component has no Finder.
- Business Rules, steps and Rejections work on each of these as they do on a Command. A Finder has only Business Rules.
- A Policy can have services and factories too.
- Inside the Component, what you dictated has a solid border, and what Dictastorm computes has a dashed one.

### What an operation creates and where its data comes from

Dictastorm works both out from the fields, and shows them inside the Component:

- A Command that carries the ID of its own aggregate changes that one. Without this ID it creates a new one each time and returns its ID. The summary says so. If you didn't mean that, add the ID: "Add Pizza also carries the shopping cart ID".
- Say the exceptions: "the first pizza creates the Shopping Cart", "there is only one Menu".
- Say it if a Command ends its aggregate: "Unregister Agent ends the agent". Dictastorm never guesses that, not even from the name of the Command. The Component then shows "ends Agent". Afterwards the agent is gone, as if it had never existed: nothing finds it, and a Command that changes or ends it gets "not found". A Command that creates it if it is missing makes a new one, also with the same ID. "Unregister Agent no longer ends the agent" takes it back. If the Command moves to another Component, it no longer ends anything, and the summary says so. Say it again if it ends the aggregate there. If an aggregate must not come back, don't end it. Give it a status such as "closed" and a Business Rule instead.
- Each field of a new aggregate comes from the Command, and each field of a Domain Event from the Command or the aggregate. Name and type have to be the same. Otherwise the field says "origin unknown" in red, and the Blueprint marks a Gap. This applies only to Domain Events that one of your Components produces.

> Place Order takes the lines from the Shopping Cart.

- That closes such a Gap. The source is a Read Model of this Model, the Command or its own aggregate. What another Component knows always comes from a Read Model. If you remove the source, the Gap is back.
- "The balance starts at 0" or "the total is computed from the lines" closes it too: the aggregate works the value out.
- A Command that a Policy issues takes its fields from the Domain Event or from a Read Model that the Policy uses, again by name and type. A required field that is in neither is a Gap too. You see it in red inside the Policy. Say where it comes from: "the Policy takes the size from the Menu", or "the Policy works out the size".
- A Command can also return a value that it has just generated: "Register Agent also returns the key". The key is a field of the aggregate Agent, and the aggregate works it out: "the key is generated". This works for a Command that changes an aggregate too, e.g. "Renew Agent Key". The Component shows "creates Agent, returns ID and key", and the field panel of the Command shows "Returns ID and key". "Register Agent no longer returns the key" takes it back.
- If nobody should store the value, say so: "Register Agent also returns the key, which is not stored". The key is then no field of the aggregate, and it needs no origin. No Domain Event and no Read Model can take it from there. The Component and the field panel show it with its type below "returns, not stored". To keep only a hash of it, say:

> The aggregate works out the key hash. The key hash is the hash of the key.

- Such a value can't have the name of a field of the aggregate or of the Command. What you said first stays, and a Hot Spot asks which is right. "The key is no longer stored" decides it: the field goes from the aggregate, and the Command still returns the key.
- A Component that keeps no data can return values too: "Calculate Price also returns the price". There you needn't say "not stored".
- A Command never returns data that was already there, such as something it carries itself or takes from a Read Model. Actors see that in a Read Model.
- If a Command uses two aggregates of the same kind, such as the two Accounts of a transfer, say which one is meant: "the account ID of Money Withdrawn is the from account ID".

### How a Read Model is found and updated

> The Shopping Cart is found by its ID. When a pizza is added, it gets a new line. The total uses the prices from the Menu.

- Say how a Read Model is found: "the Order Status is found by the order ID", or "there is only one Menu". Until then it says "lookup undecided" in red. What you say last counts. If an Actor sees it, this may [come from the Actor](#what-comes-from-the-actor).
- Whatever updates or reads a Read Model has to know what it is found by. If the Shopping Cart is found by its ID, "Pizza Added" has to carry a shopping cart ID, and a Command that uses the Shopping Cart too. Name and type have to be the same. Otherwise it says "shopping cart ID to find Shopping Cart: origin unknown" in red. Say "Pizza Added also carries the shopping cart ID", or "there is only one Shopping Cart".
- Each Domain Event that updates a Read Model has a **Projection** of its own. Dictastorm adds it by itself, and you say its steps: "when the order is baked, set the status to baked". Without them it says "steps not described", which is not a Gap.
- A Projection knows only its Domain Event, the Read Model itself and the other Read Models it reads. If a step needs more, such as something that happened earlier, a Hot Spot proposes a Component that remembers it.
- Each field of a Read Model comes from one of its Domain Events or from what its Projections read, with the same name and type. Otherwise it says "origin unknown" in red. Say where it comes from: "Order Placed sets the status to placed", "the customer name is the name in Order Placed".
- A Read Model belongs to the Component whose Domain Event was linked to it first. It stays there when you link Domain Events of other Components to it later. When that Component handles a Command, the Read Model is up to date at once. If the Domain Event comes from another Component or another Model, the Read Model may lag behind a little: the answer to the Command doesn't contain it, and the Actor sees the change a moment later. Dictastorm works this out, so you don't dictate it.
- If you remove the Link from a Domain Event to a Read Model, the steps of that Projection go away too. Undo brings them back.
- To see all of it, click the Read Model, or step inside its Component.
- If the Original of a Read Model is in another Model, say all of this there.

### Where a Domain Event comes from

A Domain Event that no Command produces is a point in time, or it comes from outside:

> End of Month Reached is a point in time: the last day of the month at midnight.

- "The bank reports that the invoice was paid" comes from outside.
- The AI works it out only if it is obvious, and says so in its summary. Otherwise the field panel says "origin undecided", or "point in time not described" while nobody has said when: in red inside a Component or Policy, and among the questions for the design in a View.

### A Domain Event that stays private

Some Domain Events must never leave their Component, e.g. because they carry a key:

> Agent Key Generated is private.

- It may update Read Models of its own Component, or nothing. It never triggers a Policy, never updates a Read Model of another Component, and other Models can't refer to it. The Blueprint never publishes it.
- **It protects the Domain Event, not its data.** A Read Model that it updates can be read by other Components and shown to Actors. So give that Read Model only the fields that others may see.
- You can say it before a Component handles the Command. It stays private when you remove the Component or give the Command to another one.
- A Domain Event that comes from outside or from another System, a point in time, or one without a Command can't be private.
- If a later Statement contradicts it, such as "whenever an Agent Key is generated, …", the AI keeps what was said first, and a Hot Spot asks which is right. Say "Agent Key Generated is no longer private", or remove the Link.
- A private Domain Event is no Outcome. If it was one, it no longer is, and the summary says so.
- "Private" stands on the sticky, in the field panel and in the Blueprint. The AI never decides this by itself.
- A Domain Event that isn't private isn't published for that reason alone. Dictastorm still works out who needs it.

### How a Component stores its data

A Component is **state-based**: it stores the current state of its aggregate. If you want its whole history instead, say so:

> The Agent is event-sourced.

- It then stores only its Domain Events, and replays them to build the aggregate again. This is called its **Storage Style**. Say it for each Component that needs it. The AI never decides it by itself.
- A later Statement changes it: "the Agent is state-based". If you say nothing, a Component is state-based, and nothing is missing.
- Step inside the Component: its aggregate says "event-sourced". A state-based one says nothing.
- Each field of the aggregate must be in one of the Component's Domain Events, with the same name and type. Otherwise it would be lost, and it says "in no Domain Event" in red. This holds for optional fields too, and for those inside Entities, Value Objects and groups. The ID of the aggregate needs no Domain Event, also after its event-sourced Component got another name. Private Domain Events count, and so do the Component's Domain Events in [other Models](#a-component-of-another-model). The red text stands only where the Original is.
- Say "Order Placed also carries the delivery address" to close it. Or the field follows from a Domain Event that doesn't carry it. That is an **Implied Field**:

> Order Baked sets baked to yes.

- Always say what the field becomes. Dictastorm keeps your sentence, shows it in the aggregate and puts it into the Blueprint. It doesn't interpret it. "Order Baked says nothing about baked" takes it back, and the red text is there again. An Implied Field also goes away with its Domain Event or its field.
- Each Command needs a Domain Event, also one that ends the aggregate. Without one, nothing would be stored, and the Command says "leads to no Domain Event" in red.
- It can't have a Finder. Use a Read Model instead. A Component that keeps no data has no Storage Style. If you say both, the AI keeps what was said first, and a Hot Spot asks which is right.
- The Blueprint tells the coding agent what each style means. It names no event store: the developer chooses one.

## An Element of another Model

What happens in one Model often matters to the next one: "Order Placed" ends the order Model and starts the kitchen Model.

> The process starts with Order Placed from the order Model.

- Name the other Model by its Title. It must be in the same Room, on any Wall, and may also be taken off. Equal names are never connected by themselves, except those of [Components](#a-component-of-another-model). If the AI can't tell which Model or Element you mean, a Hot Spot asks.
- This works for Commands, Domain Events and Read Models. The Element shows the name and the number of fields of its Original, and below them where that is: "↗ Order". Click it to see the fields, with a link to the other Model.
- Change its name and its fields in the other Model, and say there how it is produced or handled. The change shows here by itself. If you dictate it here, nothing changes, and the summary says where to go.
- If the other Model belongs to another [Bounded Context](#bounded-contexts), the line names both: "↗ Warehouse: Supplier delivers goods". The Time-based View then shows that Bounded Context as a System: after a Command, and before a Domain Event. If the Command that the Domain Event results from is shown too, one System stands between them. A Read Model gets none. You needn't dictate this System, and you can't step inside it. If you dictated another System of the same name, that one is used. Within one Bounded Context, no System appears.
- An Element from another Bounded Context may have the same name as one of yours: "Order Placed" from Purchasing can stand beside your own "Order Placed". Within one Bounded Context, no two Elements of a kind have the same name.
- If your Element already had fields or Links to what produces or handles it, they go away once it refers to another Model. The summary names them, and Undo brings them back.
- If the Original is removed, your Element stays and says in red "no longer in Order". Undo in the other Model repairs that. The same happens if the Admin erases the other Model, but nothing brings that one back. The red text then gives its number, because its Title is gone too.
- If the Original becomes private, your Element keeps its name and says in red "private in Order", but shows none of the fields. The summary in the other Model names the Models that still refer to it. This goes away once the Original is no longer private. A new reference to a private Domain Event isn't possible; a Hot Spot then asks whether it should stay private.
- An ID can also say whose ID it is: "the pizza ID identifies the Entity Pizza from the menu Model". It may be an Entity or the aggregate of a Component, in this Model or in another one. Only the ID crosses over. The field panel shows what it refers to, with a link to its Component. You needn't say it: an ID without a reference isn't a Gap. If the Entity or aggregate is removed, the ID stays and turns red.
- "Order Placed now belongs to this Model" ends the reference. The Element keeps the name and the fields, and from then on they are its own.

### A Component of another Model

A Component can take part in several processes: a Stock Item gets new stock when a supplier delivers, and it is reserved when a customer orders. Within one [Bounded Context](#bounded-contexts), it is one Component, with one Original.

> The Stock Item handles Reserve Stock.

- If another Model of the same Bounded Context has a Component of that name and this one doesn't, the AI adds it here and refers to that one by itself. The summary says so. This happens only for Components.
- The box shows where the Original is: "↗ Supplier delivers goods". The inside and the field panel have a link that leads there.
- **What the Component is, you dictate at the Original:** its name, fields, Entities, Value Objects, Invariants, services, factories, Finders and own operations, "keeps no data", "there is only one" and "event-sourced", and also its [Module](#modules). If you dictate it elsewhere, nothing changes, and the summary says where to go.
- **What happens with it, you dictate in the Model of the process:** the Commands, their Domain Events, steps, Business Rules and Rejections, what a Command creates and returns, and where its data comes from. All of this can use the fields of the Original.
- **The inside is the same in every Model that shows the Component.** It has the Commands of all of them, with their Domain Events and Read Models: first those of the Original's Model, then the others. What comes from another Model says so: "↗ Customer order is fulfilled". Click it to get inside the Component in that Model. You dictate for the open Model only. A Model counts as long as it hangs on a Wall and belongs to the same Bounded Context. The Original's Model and the open one always count.
- **A View shows only the Commands of the open Model.** The last line in the box of the Component says how many there are besides: "+3 Commands in other Models".
- If two of these Models have a Command of the same name for the Component, both say in red "described twice". If it is the same Command, let one refer to the other: "Reserve Stock is the one from the Customer order Model". If not, rename one. Until then, the Component has both.
- "Stock Item is the one from the Supplier Model" connects a Component that you already have here. It keeps its Commands. What you dictated about its state here goes away. The summary names it, and Undo brings it back.
- "Stock Item now belongs to this Model" ends the reference. The Component keeps its name and its Commands, but has no data or rules here until you dictate them.
- If you remove the Component here, the Original stays. If the Original is removed, your Component stays and says so in red.
- You can't refer to a Component of another Bounded Context. If one of the two Models gets another Bounded Context later, the Component shows only its name and, in red, "in another Bounded Context".
- If two Models of one Bounded Context both describe a Component of the same name, both say in red "described twice". Connect them, rename one, or give one of the Models another Bounded Context. A Component that is still called just "Component" doesn't count. A Model that is taken off does, but [in an export](#exporting-a-blueprint) only the exported Models count.
- A Command here can't use an operation or an Application Service that you dictated at the Original. Dictate steps instead, or move the Command to the Model of the Original.

## Gaps, and what can I say?

A **Gap** is a place where the structure is still undecided. Dictastorm finds the Gaps by itself. A **Hot Spot**, in contrast, is a question that you, the AI or a [coding agent](#questions-of-a-coding-agent) put there. It goes away once a Statement answers it, or if you dictate "remove the Hot Spot".

These are all the Gaps, each with a sentence that closes it:

| It says                      | What is missing                                                                                                                                                                                                               | For example, say                                                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| not assigned to a Component  | a Command still goes to the System under Design                                                                                                                                                                               | "the Order component handles Place Order"                                                                             |
| no fields described          | nobody has said which data there is                                                                                                                                                                                           | "Place Order carries a delivery address", or "carries no data"                                                        |
| undecided                    | a field has no type                                                                                                                                                                                                           | "the size is a choice of small, medium and large"                                                                     |
| rejection not named          | an Invariant doesn't say with what it is rejected                                                                                                                                                                             | "otherwise it is rejected with Cart Full"                                                                             |
| sort of service undecided    | nobody has said which sort of service it is                                                                                                                                                                                   | "Pricing is a Domain Service"                                                                                         |
| origin unknown               | a field comes from nowhere                                                                                                                                                                                                    | "Place Order takes the lines from the Shopping Cart"                                                                  |
| lookup undecided             | nobody has said how a Read Model is found                                                                                                                                                                                     | "the Order Status is found by the order ID"                                                                           |
| origin undecided             | nobody has said where a Domain Event without a Command comes from                                                                                                                                                             | "it comes from outside"                                                                                               |
| point in time not described  | nobody has said when it is                                                                                                                                                                                                    | "the last day of the month at midnight"                                                                               |
| in no Domain Event           | a field of an event-sourced Component would be lost                                                                                                                                                                           | "Order Baked also carries baked", or "sets baked to yes"                                                              |
| leads to no Domain Event     | a Command of an event-sourced Component stores nothing                                                                                                                                                                        | "Rename Agent results in Agent Renamed"                                                                               |
| original not named           | nobody has said which Command of another Bounded Context it is                                                                                                                                                                | "Reserve Stock is the one from the Stocktaking Model"                                                                 |
| in another Bounded Context   | the Original of a Component can't be used any more                                                                                                                                                                            | "Stock Item now belongs to this Model"                                                                                |
| described twice              | two Models describe a Component of the same name, or a Command of the same name for one Component                                                                                                                             | "Stock Item is the one from the Supplier Model"                                                                       |
| two different types          | two Models say two different types for a field of the same Actor                                                                                                                                                              | "the customer ID of the Customer is an ID"                                                                            |
| origin unknown, for an Actor | it is unclear whether a field of a Command, also one inside a group, or what a Read Model is found by, comes from the Actor, also because of an Actor in another Model, or two exported Models contradict each other about it | "in Promote Employee, the Manager enters the employee ID", "the customer ID in the recipient is that of the Customer" |
| required, but left out       | an Actor leaves out a field that the Command requires, or that the Read Model is found by                                                                                                                                     | "the customer ID of Place Order is optional"                                                                          |
| no longer in the other Model | the Original was removed                                                                                                                                                                                                      | "Order Placed now belongs to this Model"                                                                              |
| private in the other Model   | the Original must not leave its Component                                                                                                                                                                                     | "Order Placed now belongs to this Model"                                                                              |

"Original not named" is only in a Model with Components: it sends a Command to another System that has the name of another Bounded Context of the Room. An overview without Components doesn't need it. Nor does a Bounded Context without any Model yet.

You needn't know this by heart. Click the red text inside a Component, or the red line in the field panel. You get one or two example sentences with the names from your Model:

> The field “special wishes” of the command Add Pizza is **a text**.

- Click a sentence to put it into the field. The part to replace is selected, so you can say or type your own words at once. Nothing is sent until you press Enter.
- Text that was already in the field stands in a line below it. **Put it back** brings it back, and so does Ctrl/⌘+Z.
- The sentences are in English or German, like your last Statement. After a Statement in any other language, they are in English.
- When you open the field panel in a View, only what matters for event storming is red: a Command without a Component, a Command to another Bounded Context whose Original nobody has named, data or a type that nobody has described, an Element whose Original was removed or is private, and a Component that is described twice or has its Original in another Bounded Context, a Command that is described twice, and a field of an Actor with two different types. The rest is one gray line, e.g. "2 more questions for the design". Click it if you want to see them.
- If the Original is in another Model, the box leads you there.

Business Rules, Rejections, Finders and the like are optional, so nothing is red without them. You find them in three places:

- **+ What can I say?** at the right end of the tabs is about the open diagram. In a View it shows how to add a Policy, a Read Model, a Component or a Hot Spot. Inside a Component it shows what concerns the whole Component, such as a Domain Service, a factory or "keeps no data". Inside a System it shows how to add a Command or a Domain Event. It is in the menu too.
- **+** on a box inside a Component or Policy is about that box, e.g. a field, an Invariant and an operation for the aggregate, steps, a Business Rule and a Rejection for the service, or a Finder and "event-sourced" for the repository.
- **You can also say…** in the field panel is about that Command, Domain Event, Read Model or Actor. There you also find how to refer to another Model.

You only get sentences that are allowed there, e.g. no Entity for a Policy. They work like those for a Gap: click one, replace the selected part, and press Enter.

## Exporting

**Export…** on the Model page opens a menu of what you can take with you:

- **Blueprint**: One JSON file from which a coding agent builds the application.
- **PlantUML**: The source of the open diagram, to draw or edit it elsewhere.
- **Script**: Every name and Statement of the Models you choose, to read or to help transcribe a video.
- **PDF**: Both Views and the Statements of this Model, to pass on to people who weren't in the Room.

Click one, or choose it with the arrow keys and press Enter. Esc closes the menu. The menu of Ctrl+K has them too, as "Export Blueprint", "Export PlantUML", "Export Script" and "Export PDF". When the menu or the dialog closes, the cursor is back in the field, so you can go on dictating.

### Exporting PlantUML

Open the diagram you want: a View, or the inside of a Component, Policy or System. Then press **Export…** and choose **PlantUML**. **Download** gives a `.puml` file, and **Copy** puts the same text on the clipboard. Your finished Statements are in it as comments.

While the open diagram has nothing to draw, or its Component, Policy or System is gone, **PlantUML** is switched off.

### Exporting a Blueprint

A Blueprint is for a coding agent that builds the application. It says what happens, which objects inside the Components and Policies do it, and how calls enter and leave the application. The developer adds only their own rules, such as the programming language, the database and the paths. [`docs/examples/`](docs/examples) shows what one looks like, made from two pizza Models.

To get one, press **Export…** in a Model, choose **Blueprint**, make your choice, then press **Download** or **Copy**. One export is one application. If you want two applications, export twice. A coding agent that is [connected to the Room](#connect-a-coding-agent) needs no file: it reads the Blueprint itself.

The Blueprint has each Model as it is after the last finished Statement. It contains the Hot Spots, but not your Statements, your names or the Agent Questions. As soon as one of the Models has a Component, it also says what is inside each Component and each Policy, with its services and operations. Its format has a public [JSON Schema](https://dictastorm.de/app/schemas/blueprint/6.json).

- The dialog lists the **Bounded Contexts** of the Room, each with the Titles of its Models below. You tick a whole Bounded Context, never a single Model. The one of the open Model is ticked at first. If your Room has only one, that is the only line.
- A Bounded Context is exported with its Models on all Walls. A Model that is taken off is left out, unless you open the dialog in it, or it has the Original of a Component that an exported Model shows. The dialog then says so: "also contains Stock (taken off), because Stock Item is described there". A Bounded Context without a Model on a Wall isn't listed.
- **To export only some Models,** give them a Bounded Context of their own. To leave one out, give that one another Bounded Context, or take it off its Wall.
- Bounded Contexts that refer to a ticked one, or that a ticked one refers to, come first and say so. Dictastorm ticks none of them for you, because only you know what belongs to the application. It doesn't remember your choice.
- All ticked Bounded Contexts together are one application. A Policy in one of them can call a Component of another one directly. If you have not renamed the "Default context", the coding agent asks for a name when it needs one.
- The Blueprint lists the [Modules](#modules) of each ticked Bounded Context, and says which Component and which Policy belongs to which. A developer's rule may turn each Module into a folder.
- If another System in your Model has the name of a ticked Bounded Context, in whatever case, it is that Bounded Context and no other System. The Gap "original not named" then asks which of its Commands you mean.
- What an exported Model refers to in a Model that isn't exported is in the Blueprint too: name, fields, the Title of its Model and the name of its Bounded Context, marked "outside this export". For an ID, it is only the name of the aggregate or Entity. This isn't a Gap, unless the Original was removed, or its fields or its lookup are undecided.
- An Actor in the Blueprint has all that the Room's Models on a Wall say about them, also Models that aren't exported. Otherwise the coding agent would take these values from the request.
- The Blueprint also says how calls enter and leave the application: which Commands and Read Models are offered to whom, which Domain Events come from outside or go there, which ones the Components publish because others need them, and which other Systems it calls. Dictastorm computes this, so you can't dictate it. A Model that isn't exported counts as another System.
- Tick the **archetype**, the sort of application: web application, CLI or both. The web application is ticked when the dialog opens. At least one must be. A CLI reads Commands from stdin, and also what a Read Model is found by, and answers on stdout. A point in time, or a Domain Event from outside, is a call of its own there. With both, the same application can be called in both ways, and only this part is in the Blueprint twice.
- Two things decide what is offered to whom: the Actor who issues a Command, and the Actors a Read Model leads to. A Domain Event goes outside if it is an Outcome or if a Model that isn't exported refers to it. An Actor or a System with the same name in two exported Models counts as one.
- Where a developer has to choose the technology, such as the database, the Blueprint says "mapping rule needed". If the developer has no rule for it, the coding agent asks. It also asks about sign-in and permissions, about erasing personal data, and about how no Domain Event gets lost or counts twice. None of this is a Gap or stops a strict Blueprint.
- The dialog counts and lists the Gaps and Hot Spots of the Models in the ticked Bounded Contexts. The Blueprint marks the same ones. What is undecided about the fields and the lookup of an Original in a Model that isn't exported counts too.
- Tick **Strict** if the coding agent should have nothing to ask about your Models. Then you get a Blueprint only if there is no Gap and no Hot Spot. Otherwise the list shows what stopped it. If you want to leave a Hot Spot open, remove it first, by dictation or, if a coding agent asked it, with **Remove Hot Spot**. "Steps not described" doesn't stop it.
- If a ticked Bounded Context lost its last Model on a Wall, or a new Gap stops a strict Blueprint, after you opened the dialog, you get no file. The dialog says so and shows the choice as it is now. If only one of several Models was taken off or got another Bounded Context, you get the file without it.

### Exporting a Script

A Script is a text to read. It helps whoever transcribes a video of your modeling to spell the names, and it tells others how the Models came about.

To get one, press **Export…** in a Model, choose **Script**, tick the Models, then press **Download** or **Copy**. You get one Markdown file with all ticked Models. It has two parts:

- **The names** come first, once for all ticked Models and grouped by kind. They are all the names that the diagrams and the field panel showed after any of the Statements, also those that you renamed or removed later, and the computed ones such as "Shopping Cart Service". What an ID identifies and the values of a choice are there too.
- **The Statements** of each Model follow, the oldest Model first. Each has its text, its Modeler and the summary from the side panel. [Agent Questions](#questions-of-a-coding-agent) stand among them, marked, with the agent's name.

Good to know:

- The dialog lists the Models of the Room by Wall, from all Bounded Contexts. The open one is ticked at first. It doesn't remember your choice. A Model that is taken off isn't listed; hang it back to export it.
- **The file contains the names of the Modelers.** Think of that before you pass it on.
- Only processed Statements are in it. The dialog says how many Statements of which ticked Model are left out because they are still waiting, are being processed or failed. A Model without any processed Statement is left out too, even if it has an Agent Question. While no ticked Model has one, Download and Copy are switched off.
- Hot Spots, Business Rules and steps aren't listed as names, because they are sentences. What a Statement said about them is in its text.
- Names from a Statement that you took back with Undo are missing. So is a Title that you typed and replaced before the next Statement. Of Modules, Bounded Contexts and Elements described in another Model, you get only the present name. If you also tick that other Model, the earlier names of such an Element are there too.
- If a ticked Model was taken off after you opened the dialog, you get no file. The dialog says so and shows the choice as it is now.

### Exporting a PDF

A PDF shows a Model to people who weren't in the Room. You can mail it or attach it to a ticket, and nobody needs PlantUML to read it.

To get one, press **Export…** in a Model, choose **PDF**, then press **Download**. The PDF has the open Model only, in this order:

1. the **Time-based View**,
2. the **Responsibility-based View**, if the Model has a Component,
3. the **Statements**, each with its text, its Modeler and the summary from the side panel. [Agent Questions](#questions-of-a-coding-agent) stand among them, marked, with the agent's name.

Good to know:

- **The file contains the names of the Modelers.** Think of that before you pass it on. It has no link to the Room.
- Each View has a page as large as the View itself, so nothing is too small to read. On the screen, you zoom and scroll. To print a wide View, you need large paper, or the poster printing of your PDF program, which splits it across several sheets.
- You can search the text of the diagrams and copy it.
- Only processed Statements are in it. Those that are waiting, being processed or failed are left out.
- The Views are in it as they are now. While one is still being drawn, or if the last attempt to draw it failed, you get no file, and the dialog says which. Wait a moment and press **Download** again.
- If a dictated name contains something that the PDF can't show, such as an image, you get no file either, and the dialog names it.
- Chinese, Japanese and Korean characters are missing: you see empty boxes in their place.
- You can also export a Model that is taken off. While a Model is empty, **PDF** is switched off.
