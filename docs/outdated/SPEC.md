# Spec: Dictastorm

> **Historical document.** This is the spec Dictastorm was first built from. It is no longer updated: changes are planned and discussed in GitHub issues, and the code is the reference for current behaviour. Code comments still cite its sections (`SPEC §4.5`), which explain why the code is the way it is.

Every decision in this spec was settled with the user. Build from it without asking them anything. Where something wasn't discussed, a default is chosen and marked **(default)**. Follow it, and mention it when you report back.

## 1. Purpose

The user models domains with **event storming**. This web app lets them dictate one sentence at a time into a text field. Each sentence updates a **process-level event storming model**, which is rendered as a PlantUML diagram right under the field. When they're happy with the result, they download the PlantUML source.

## 2. Companion documents

- `GLOSSARY.md`: the domain vocabulary. It is authoritative, so use its terms exactly, in code as well as in prose.
- `docs/adr/`: decisions and why they were made, starting with `0001-claude-returns-structured-model-backend-generates-plantuml.md`: why Claude returns structured changes and never PlantUML.
- `docs/architecture/ARCHITECTURE.md`: how the code is laid out; `AGENTS.md`: how to work on it.

## 3. Vocabulary

Read `GLOSSARY.md` before anything else. It defines every domain term this spec uses (Statement, Model, Title, Element, Link, Trigger, Outcome, System under Design and the Element kinds, with their sticky-note colors) and the words to avoid. Use its terms exactly, in code as well as in prose. A Component (DDD: Aggregate) makes a Model design-level; Systems and Components live side by side in one Model.

## 4. Domain rules

### 4.1 Link grammar

Only these Links are allowed:

- Actor → Command
- Command → System or Component
- System or Component → Domain Event (the Domain Event results from a Command that System or Component handled)
- Domain Event → Policy
- Policy → Command
- Domain Event → Read Model
- Read Model → Actor (optionally naming the Command the Actor issues based on that information, see §7.3)

A Hot Spot is **not** linked. It is either attached to one Element (drawn with a dashed line) or free-floating when it concerns the whole Model.

### 4.2 What Claude infers from a Statement

- Claude infers the event storming chain a Statement implies. For example, "the customer books a ticket" gives Actor _Customer_ → Command _Book Ticket_ → System → Domain Event _Ticket Booked_.
- Claude **never invents business facts** the user didn't say, and never drops what they said without a trace: when it folds two things into one Element, the summary says so.
- Claude names a Domain Event the way a domain expert would say what happened ("Checkout Started"), not as the mechanical past tense of the Command ("Checkout Proceeded"), unless the user names the Domain Event themselves.
- Claude adds **Hot Spots** for ambiguities, and for contradictions with the existing Model. It removes a Hot Spot once a later Statement resolves it.
- **Corrections are Statements too**, e.g. "rename Seat Reserved to Seat Held" or "remove the refund policy".
- **Labels follow the language of the dictation** (German, English or mixed) and are never translated. **(default)** The per-Statement summaries (§6.3) and Hot Spot texts follow the dictation language as well.

### 4.3 Systems and the System under Design

- Every Command goes to exactly one System.
- When the user names no System, the Command goes to the **System under Design**.
- Until the user names the System under Design, it is a System Element labelled **"System under Design"**, with an attached Hot Spot asking what it is called. When a Statement names it ("we're designing the Booking Portal"), Claude renames it and removes that Hot Spot.
- The System under Design is separate from the Title: the Title names the process, the System under Design names the software.
- **(default)** The System under Design Element is created with the first Command that needs it, not up front.

### 4.4 Components (design level)

- The modeler models with Systems first. Later they can bring in Components: a dictated "aggregate" means a Component.
- Every Command goes to exactly one System **or** Component.
- The modeler can replace the System under Design (or another System) by a Component, unnamed if they give no name: its Commands then go to the Component, and the Domain Events result from the Component. An unnamed Component is labelled "Component" in the dictation language and gets no Hot Spot asking its name.
- A Component is part of the System under Design: a Command to a Component is never an Outcome, and a Component never has a role.
- Claude adds Components only when the modeler names one or asks for them. There is no switch between process level and design level.

### 4.5 Triggers and Outcomes

- Claude marks them **explicitly**, based on what the user says ("this starts when…", "…and then we're done"). They are not derived from the Links. The user can correct the marking by dictating.
- **A Trigger is** one of:
    - a Domain Event from outside the process, including a point in time being reached, or
    - an Actor together with the Command they issue (both go in the Triggers box).
- **An Outcome is** one of:
    - a Domain Event with which the process ends: the Outcome for other Systems,
    - a Read Model with which the process ends: the Outcome for the user, or
    - a Command that leaves the process: one sent to a System other than the System under Design, with no Domain Event coming back from it. A Command handled by the System under Design, or one that a Domain Event results from, is a process step, never an Outcome; the backend rejects it.
- A Domain Event and the Read Model it turns into are both Outcomes when the process ends there. A Domain Event that leads only to Outcome Read Models must itself be an Outcome; the backend rejects it otherwise.

## 5. Architecture

### 5.1 Stack

- **Bun + TypeScript** for the backend, which also serves the page.
- **HTMX** in the frontend. Use only as much plain JS as needed, and no frontend framework.
- The **Anthropic TypeScript SDK** (`@anthropic-ai/sdk`) for calling Claude.
- **docker compose** runs everything: the app container and a PlantUML server container (§5.2).
- Access is through `localhost` only. Bind the port to `127.0.0.1` (port 3000 is a **(default)**). There is no login.
- `ANTHROPIC_API_KEY` comes from a `.env` file that is never committed. Provide a `.env.example`.

### 5.2 Rendering PlantUML

- The PlantUML server is set through `PLANTUML_SERVER_URL`; there is no default, because the Model would otherwise go to a server the user didn't choose. Without it, rendering fails with a message naming the variable.
- docker compose runs a stock `plantuml/plantuml-server` container next to the app and uses it unless `.env` sets `PLANTUML_SERVER_URL`. Its port is not published.
- Render with `POST {PLANTUML_SERVER_URL}/svg`, header `Content-Type: text/plain`, and the raw `.puml` source as the body. The response is `200 image/svg+xml` (verified working, PlantUML 1.2026.6, no auth).
- Use POST, not the GET `/svg/<encoded>` form, so that large Models don't hit URL length limits.
- The backend calls the server and inlines the SVG into the page.

### 5.3 How a Statement becomes a diagram (ADR 0001)

1. The backend sends Claude the instructions, the current Model as JSON (with Element IDs), all earlier Statements, and the new Statement.
2. Claude returns **only a list of changes** plus a one-line summary, written after the changes and describing exactly them. A summary that is empty or a placeholder (fewer than two words or eight characters) is rejected like an invalid change list. It never returns the whole Model and never returns PlantUML.
3. The backend validates the changes and applies them to the Model. It stores a snapshot of the Model as it was before, for Undo.
4. Our own TypeScript **generator** turns the whole Model into `.puml`. It must produce the same output every time for the same Model.
5. The PlantUML server renders the `.puml` as SVG, and the page shows it.

### 5.4 Model and changes (suggested shape; the invariants are required)

The names below are a suggestion. The invariants are not optional.

- The Model has a Title, Elements and Links.
- Each Element has: a stable ID, a kind, a label, a role (`trigger`, `outcome` or none), and for a Hot Spot an optional ID of the Element it is attached to.
- Each Command records its System or Component. Each Domain Event that comes from a Command records that Command. This is needed so §7.3 can draw the right System copy between a Command and its Domain Events.
- No two Elements of the same kind share a label (case ignored; Hot Spots excepted): adding or renaming to an existing label is rejected, so a thing such as an Actor is always one Element.
- A Read Model → Actor Link may record the Command the Actor issues based on that information; the Actor must issue that Command. Adding a Link that names a Command drops the same Link naming none; adding one naming none while one naming a Command exists is rejected. One Read Model can inform several Commands of the same Actor (one Link each). Removing the Command, or the Actor → Command Link, removes the Read Model → Actor Links naming it. This is needed so §7.3 can draw the right Actor copy.
- Claude assigns IDs for new Elements within a change list, so later changes in the same list can refer to them. The backend rejects duplicate IDs.
- Change operations: add Element, rename Element, remove Element, add Link, remove Link, set role (`trigger`, `outcome` or none), set Title.
    - **(default)** Removing an Element also removes its Links and any Hot Spots attached to it.
- The backend checks every change against §4: the Link grammar, a single System or Component per Command, and the kinds allowed for Triggers and Outcomes.
    - **(default)** If validation fails, the backend asks Claude once more and includes the validation error. If that also fails, the Statement is marked failed (§6.4).

### 5.5 Calling Claude

- Before writing any code that calls Claude, load the `claude-api` skill and read its TypeScript README. Don't write SDK calls from memory.
- Model: **`claude-opus-5-5`**, with **effort `low`** (`output_config.effort`), configurable through the `CLAUDE_MODEL` environment variable.
    - Opus 5.5 always runs adaptive thinking: don't send `thinking: {type: "disabled"}` or `budget_tokens`.
    - Forced `tool_choice` returns a 400 on this model. Get the change list as JSON through **structured outputs** (`output_config.format` with a JSON schema).
- Handle `stop_reason: "refusal"`.
    - **(default)** Enable server-side fallbacks as the `claude-api` skill recommends for this model.
- **Prompt caching:** mark the stable prefix (the instructions, then the earlier Statements) for caching, so each Statement stays quick and cheap.
- The instructions must teach Claude the following, taken from this spec:
    - the event storming grammar (§4.1),
    - the vocabulary (`GLOSSARY.md`),
    - the inference rules (§4.2),
    - the System under Design rules (§4.3),
    - the Component rules (§4.4),
    - the Trigger and Outcome rules (§4.5),
    - the change format.

### 5.6 Persistence

- The server keeps the state: the current Model, all Statements with their status and summary, and one Undo snapshot per processed Statement.
- Store all of it as a JSON file on a Docker volume, so it survives reloads and restarts.
- There is **one Model at a time**. No localStorage.

## 6. User interface

### 6.1 Layout, top to bottom

1. **The text field.** The user dictates into it with their OS or keyboard dictation. There is no microphone button and no Web Speech API.
2. **A slim button bar:** Download · Undo · New.
3. **A key of symbols:** one small sticky per Element kind, in its color and shape (wide or square, the Actor with its person icon), with the kind's name.
4. **Two tabs**, _Time-based_ and _Responsibility-based_ (§6.8), switching what is shown in the next item. The open tab is kept in the URL (`?view=responsibility`) and survives submitting, polling and Undo.
5. **The Model**: in the Time-based View it is rendered as SVG at its natural size inside a **scrollable container** (horizontal and vertical scrolling). It must never shrink until unreadable, and must never push the text field out of reach. **(default)** The container's height is limited to the visible window, so the field and buttons stay on screen while you scroll the diagram.
6. **The list of Statements**, oldest first **(default)**, each showing its text, status and summary.

### 6.2 Submitting

- Pressing Enter submits the Statement, clears the field and appends the Statement to the list.
- The field always stays enabled.
- If Claude is still busy, the new Statement is **queued**. Statements are processed strictly in order, one at a time, and each pending Statement is marked as such in the list.
- **(default)** The page polls with HTMX (e.g. `hx-trigger="every 1s"`) while any Statement is pending, and stops when none is.

### 6.3 After processing

- Each processed Statement shows **a one-line summary** from Claude, e.g. "Added Command _Book Ticket_ → Domain Event _Ticket Booked_; Hot Spot: who can cancel?".
- A Statement that changes nothing ("uhm, wait…") shows **"no change"**.

### 6.4 Failures

- Any failure (Claude error, refusal, validation failing twice, PlantUML server error, timeout) marks that Statement as **failed** and leaves the Model unchanged.
- A failed Statement offers **Retry** and **Remove**.
- Queued Statements behind it wait until the user chooses one of the two.

### 6.5 Undo

- Undo takes back the last processed Statement: it removes it from the list and restores the Model snapshot taken before it.
- It can be pressed repeatedly, all the way back to an empty Model.
- It is disabled while any Statement is queued or being processed. **(default)** It is also disabled while one has failed.

### 6.6 New

- New clears the Model and the Statements, after a confirm prompt.

### 6.7 Download

- The download is a **self-contained `.puml`**: all styling (`skinparam` and colors) is included, so it renders identically on any PlantUML server.
- All Statements are included as `'` comment lines at the top, in order **(default: directly after `@startuml`)**.
- The file is named after the Title, e.g. `ticket-booking.puml`. If there is no Title, it is `event-storming.puml`.
- The downloaded `.puml` is the same source that was rendered.

### 6.8 Responsibility-based View

- Shows each Component exactly once, in a dashed box of its own, with the Commands it handles on the left and the Domain Events resulting from them on the right, linked by arrows. Systems, Actors, Read Models, Policies and Hot Spots are left out. Components, and their Commands and Domain Events, read in Model order from top to bottom.
- While the Time-based View has no Components, it shows only a message asking the modeler to add Components there first (also when the Model is empty).
- It is generated as PlantUML like the Time-based View (same colors, sticky shapes and styling, the Statements as comments, the Title) and rendered by the same server.
- It is only a view: Elements are renamed, added or removed by dictating Statements, as everywhere else.
- Download gives the `.puml` of the open tab. The Responsibility-based View file gets `-responsibility` added to its name, e.g. `ticket-booking-responsibility.puml`.

## 7. Diagram layout (the generator)

### 7.1 General

- Use `left to right direction`, so time reads from left to right.
- Show the Title as the diagram title.
- PlantUML's automatic layout places the Elements along the Links.
- Draw the Links as arrows.
- Draw each Hot Spot with a dashed line to the Element it is attached to, or leave it free when it has none.
- Colors as given for each Element kind in `GLOSSARY.md`. A System sticky, a Component sticky and a Policy sticky are wider than high; all other stickies are square, each kind with one fixed width. A System sticky and a Component sticky have a large font and an Actor sticky a small one, with a person icon above the name; rotating Hot Spots is optional.

### 7.2 Boxes

- Draw a box titled **"Triggers"** on the left containing all Trigger Elements, and a box titled **"Outcomes"** on the right containing all Outcome Elements.
- Box titles stay in English regardless of the dictation language.
- **The process itself has no box.** Its Elements sit between the two boxes.
- A box is only a grouping: Links cross its border normally.
- **(default)** Leave out a box that has no Elements.

### 7.3 Drawing Systems

- **A System is drawn once per Command that goes to it**, as on a real event storming wall. This keeps the left-to-right flow readable, instead of every Command arrow converging on one System.
- In the Model it is still **one** Element: renaming it updates every copy. This applies to all Systems, not just the System under Design.
- Each copy sits between its Command and the Domain Events that result from that Command.
- The System copy for an **Outcome Command** goes inside the **Outcomes box**, next to that Command.
- **(default)** The System copy for a Trigger Command sits in the process area, as the first step after the Triggers box.
- **A Component is drawn the same way:** once per Command that goes to it, between that Command and its Domain Events; a Component no Command goes to is drawn once.
- Apart from the System, Component and Actor copies, **every Element appears exactly once**.

### 7.4 Drawing Actors

- **An Actor is drawn once per Command they issue**, right before it, so each decision gets its own sticky and the time line reads left to right instead of every Read Model looping back to one Actor. In the Model it is still **one** Element.
- The copy issuing a Trigger Command goes in the Triggers box; all other copies sit in the process area.
- A Read Model that nothing leads to and whose Links all go to that copy (e.g. the Menu read before ordering) goes in the Triggers box too: it is part of the Trigger, not a process step. It keeps role none in the Model.
- A Read Model → Actor Link that names a Command points to the copy issuing that Command. One that names none points to the Actor's only copy if there is just one; otherwise the Read Model gets an Actor copy of its own that issues nothing yet, rather than arrows to every copy.
- An Actor who issues no Command is drawn once. A Hot Spot attached to an Actor is drawn to their first copy.

## 8. Tests

- Write unit tests with `bun test`, test-first, for our own logic:
    1. **Applying changes:** every operation, validation against the grammar and the role rules, rejecting duplicate IDs, removal cascading to Links and Hot Spots, the System under Design placeholder and its rename, and Undo snapshots.
    2. **The generator:** the boxes, a System and an Actor drawn once per Command (copies placed correctly, including inside the Outcomes box), colors and styling, Hot Spot attachment, the Title, Statements as comments, and identical output for the same Model.
- Claude calls are **not** tested automatically; they are checked by trying the app by hand.

## 9. Out of scope for v1

- Microphone or speech recognition in the browser.
- Big Picture event storming, and design-level details beyond Components (e.g. invariants, value objects).
- Several Models at once, users, login, and any access from outside `localhost`.
- SVG or PNG download.
