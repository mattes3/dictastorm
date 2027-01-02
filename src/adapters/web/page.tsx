// The Model page and its HTMX fragments, as Hono JSX components (SPEC §6). Everything here is
// pure: the web adapter does the I/O (the Model and its drawing) and passes them in. Every
// request the page sends goes to the Model's own URL, `base`.

import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { Option } from "ts-results-es";
import type { AgentQuestion } from "../../domain/agent-questions";
import type { BoundedContextInRoom } from "../../domain/bounded-contexts";
import { type FailureKind, failureForReader } from "../../domain/failure";
import { KIND_COLORS, SHAPE } from "../../domain/generator";
import { type Element, type ElementKind, type Model, shownTitle } from "../../domain/model";
import { boxesWithOffers } from "../../domain/offered-sentences";
import { outlineOf } from "../../domain/outline";
import { isWithheld } from "../../domain/references";
import type { Drawing } from "../../domain/repositories";
import type { Room } from "../../domain/room";
import {
    canUndo,
    firstFailed,
    hasWork,
    historyOf,
    lastProcessed,
    MODELER_NAME_MAX,
    type ModelerNameError,
    type State,
    type Statement,
} from "../../domain/state";
import {
    type Diagram,
    diagramAliases,
    diagramFileName,
    diagramPuml,
    drawingSource,
    drawnElements,
    drawsNothing,
    elementsWithInside,
    hasDiagram,
    VIEW_NAMES,
    type View,
} from "../../domain/views";
import { BLUEPRINT_DIALOG_STYLE, BlueprintDialog } from "./blueprint-dialog";
import { DiagramLink, diagramOf, type Open, openQuery, stepInside } from "./diagram-link";
import { DIALOG_STYLE } from "./dialog";
import { EXPORT_FILE_STYLE } from "./export-file";
import { EXPORT_MENU_STYLE, ExportMenu, exportEntries } from "./export-menu";
import { FIELD_PANEL_STYLE, FieldPanel, Openers, OpenersElsewhere, OriginalInside } from "./field-panel";
import { PDF_DIALOG_STYLE, PdfDialog } from "./pdf-dialog";
import { PLANTUML_DIALOG_STYLE, PlantUmlDialog, PlantUmlFile } from "./plantuml-dialog";
import { Plausible, type Tracked } from "./plausible";
import { OpensApiKey, ROOM_DIALOG_STYLE, RoomDialog, RoomName } from "./room-dialog";
import { SCRIPT_DIALOG_STYLE, ScriptDialog } from "./script-dialog";
import { ReplacedText, SENTENCES_STYLE, SentencesBox } from "./sentences";
import { boundedContextsUrl, scriptUrl } from "./urls";

/** Where the page is: the Model's URL, and where New posts (the Model's own Wall). */
export interface At {
    /** The Model's URL, e.g. `/app/rooms/<room>/models/3`, without a trailing slash. */
    base: string;
    newModel: string;
    /**
     * Whether a reader has the page, by the Room's read-only link (#159). Then it has nothing that changes the Room, no
     * Room dialog, and nowhere the Room's ID.
     */
    isReadOnly: boolean;
}

/** Where the Model hangs, for the line above the field: its Wall's URL and name, and its Room. */
export interface Where {
    wall: { url: string; name: string };
    room: Room;
}

/** The Bounded Context that the Model belongs to, by its number, and all those of the Room. */
export interface InContext {
    boundedContext: number;
    boundedContexts: BoundedContextInRoom[];
}

/** What the page and the main area are drawn from: the Model at `version`, the open diagram and its drawing. */
interface Props extends At {
    state: State;
    version: number;
    open: Open;
    drawing: Option<Drawing>;
}

const RESPONSIBILITY_EMPTY = "The Time-based View has no Components yet.";

const ADD_COMPONENTS = "Add Components there first, e.g. by dictating “the shopping cart is a component”.";

const MODEL_EMPTY = "The Model is empty.";

const DICTATE_FIRST = "Dictate a first Statement.";

const SYSTEM_EMPTY = "No Command goes to this System yet.";

/** An old link may not say which kind of Element it leads into. */
const goneHint = (kind?: ElementKind) =>
    `This ${KEY_ENTRIES.find(([k]) => k === kind)?.[1] ?? "Element"} is no longer in the Model.`;

/**
 * The hint the diagram area shows instead of a diagram, or null when there is a diagram to show. `kind`
 * is the kind of the Element whose inside is open, for when the Model doesn't have it any more. A reader isn't told
 * what to dictate.
 */
export function diagramHint(
    model: Model,
    diagram: Diagram,
    { kind, isReadOnly = false }: { kind?: ElementKind; isReadOnly?: boolean } = {},
): string | null {
    if (!drawsNothing(model, diagram)) return null;
    if (diagram === "time") return isReadOnly ? MODEL_EMPTY : `${MODEL_EMPTY} ${DICTATE_FIRST}`;
    if (diagram === "responsibility")
        return isReadOnly ? RESPONSIBILITY_EMPTY : `${RESPONSIBILITY_EMPTY} ${ADD_COMPONENTS}`;
    return hasDiagram(model, diagram) ? SYSTEM_EMPTY : goneHint(kind);
}

/**
 * Clears the field once htmx has read the Statement from it. JSX can't spell `::` in an
 * attribute name, so the attribute comes in as an object key.
 */
const CLEAR_AFTER_SENDING = { "hx-on::before:request": "this.reset()" };

/**
 * The whole page, with the Room dialog; `modeler` is the name this
 * browser dictates as, if it has given one. A reader gets neither the dialog nor the field.
 */
export const Page = ({
    base,
    newModel,
    isReadOnly,
    wall,
    room,
    boundedContext,
    boundedContexts,
    state,
    version,
    open,
    drawing,
    modeler,
    plausibleScriptUrl,
}: Props & Where & InContext & Tracked & { modeler: Option<string> }) => (
    <>
        {raw("<!DOCTYPE html>")}
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                <title>Dictastorm</title>
                <script src={scriptUrl("htmx.min.js")}></script>
                <script src={scriptUrl("page.js")} defer></script>
                {!isReadOnly && <script src={scriptUrl("room.js")} defer></script>}
                <style>
                    {raw(
                        STYLE +
                            FIELD_PANEL_STYLE +
                            SENTENCES_STYLE +
                            DIALOG_STYLE +
                            (isReadOnly ? "" : ROOM_DIALOG_STYLE) +
                            EXPORT_MENU_STYLE +
                            EXPORT_FILE_STYLE +
                            SCRIPT_DIALOG_STYLE +
                            BLUEPRINT_DIALOG_STYLE +
                            PLANTUML_DIALOG_STYLE +
                            PDF_DIALOG_STYLE,
                    )}
                </style>
                <Plausible scriptUrl={plausibleScriptUrl} />
            </head>
            <body>
                <header>
                    <div class="where-bar">
                        <WhereLine wall={wall} room={room} isReadOnly={isReadOnly} />
                        <div class="contexts">
                            <ItsBoundedContext
                                base={base}
                                isReadOnly={isReadOnly}
                                boundedContext={boundedContext}
                                boundedContexts={boundedContexts}
                            />
                            {!isReadOnly && <a href={boundedContextsUrl(room.id)}>Bounded Contexts</a>}
                        </div>
                    </div>
                    <Title base={base} isReadOnly={isReadOnly} model={state.model} />
                    {!isReadOnly && (
                        <>
                            <RoomDialog room={room} />
                            <Dictation base={base} modeler={modeler} />
                            <ReplacedText />
                        </>
                    )}
                    <StatusLine base={base} isReadOnly={isReadOnly} room={room.id} state={state} />
                    <Toolbar base={base} newModel={newModel} isReadOnly={isReadOnly} state={state} open={open} />
                    <KeyPopover />
                    <SentencesBox gapsUrl={`${base}/gaps`} />
                    <Palette />
                    <BlueprintDialog />
                    <PlantUmlDialog base={base} model={state.model} open={open} />
                    <ScriptDialog />
                    <PdfDialog base={base} />
                </header>
                <Main
                    base={base}
                    newModel={newModel}
                    isReadOnly={isReadOnly}
                    state={state}
                    version={version}
                    open={open}
                    drawing={drawing}
                    outlineOver
                />
            </body>
        </html>
    </>
);

/**
 * The line above the field: `← <Wall>`, a link back to the Model's Wall, then "in", then the
 * Room's name, which opens the Room dialog, but not for a reader. Polling brings it again, after a rename.
 */
const WhereLine = ({ wall, room, isReadOnly, oob = false }: Where & Pick<At, "isReadOnly"> & { oob?: boolean }) => (
    <p id="where" hx-swap-oob={oob ? "outerMorph" : undefined}>
        <a href={wall.url}>← {wall.name}</a> in {isReadOnly ? room.name : <RoomName room={room} />}
    </p>
);

/**
 * The Model's Title, in a field that saves it when it was changed and loses the focus. The page script makes Enter leave
 * the field too, and Escape put back the old Title, and keeps polling away from the field while a Modeler is in it. A
 * reader sees plain text.
 */
const Title = ({
    base,
    isReadOnly,
    model: { title },
    oob = false,
}: Pick<At, "base" | "isReadOnly"> & { model: Model; oob?: boolean }) => {
    const swapOob = oob ? "outerMorph" : undefined;
    if (isReadOnly) {
        return (
            <h1 id="model-title" class={title === null ? "untitled" : undefined} hx-swap-oob={swapOob}>
                {shownTitle(title)}
            </h1>
        );
    }
    return (
        <input
            id="model-title"
            name="title"
            value={title ?? ""}
            placeholder={shownTitle(null)}
            aria-label="Title of the Model"
            autocomplete="off"
            hx-post={`${base}/title`}
            hx-trigger="change"
            hx-target="#statements"
            hx-swap="outerMorph"
            hx-sync="queue last"
            hx-swap-oob={swapOob}
        />
    );
};

/** The Model's Bounded Context: the select, or for a reader, its name, also only once the Room has more than one. */
const ItsBoundedContext = ({
    isReadOnly,
    ...props
}: InContext & Pick<At, "base" | "isReadOnly"> & { oob?: boolean }) => {
    if (!isReadOnly) return <BoundedContextForm {...props} />;
    const { boundedContext, boundedContexts, oob } = props;
    const name = boundedContexts.find((b) => b.number === boundedContext)?.name;
    return (
        <p id="bounded-context" hx-swap-oob={oob ? "outerMorph" : undefined}>
            {boundedContexts.length > 1 && `Bounded Context: ${name}`}
        </p>
    );
};

/**
 * The select for the Model's Bounded Context, saved at once. While the Room has only one, the form is empty, and
 * polling can still bring the select. The select's ID has the number chosen: htmx morphs a select with the same ID,
 * and then the browser would go on showing what was chosen in it, although another Modeler chose another one.
 */
export const BoundedContextForm = ({
    base,
    boundedContext,
    boundedContexts,
    problem,
    oob = false,
}: InContext & { base: string; problem?: string; oob?: boolean }) => (
    <form
        id="bounded-context"
        hx-post={`${base}/bounded-context`}
        hx-trigger="change"
        hx-target="#bounded-context"
        hx-swap="outerHTML"
        hx-swap-oob={oob ? "outerMorph" : undefined}
    >
        {boundedContexts.length > 1 && (
            <>
                <label for={`bounded-context-${boundedContext}`}>Bounded Context</label>
                <select id={`bounded-context-${boundedContext}`} name="boundedContext">
                    {boundedContexts.map((b) => (
                        <option value={String(b.number)} selected={b.number === boundedContext}>
                            {b.name}
                        </option>
                    ))}
                </select>
            </>
        )}
        {problem && <span class="error">{problem}</span>}
    </form>
);

/**
 * The main area: tabs, diagram and Statements, as the page loads and as opening another diagram
 * replaces it (which starts the diagram at its top-left corner). Inside an Element, the bar stands
 * above the diagram. With `withToolbar`, the button bar follows out of band, so that PlantUML gives
 * the open diagram. `openElement` is the Element whose field panel is open; it stays open. The last
 * Statement's changes are outlined in the diagram opened, unless a newer one was submitted since, or
 * with `outlineOver`.
 */
export const Main = ({
    base,
    newModel,
    isReadOnly,
    state,
    version,
    open,
    drawing,
    openElement = null,
    withToolbar = false,
    outlineOver = state.statements.at(-1)?.status !== "done",
}: Props & { openElement?: string | null; withToolbar?: boolean; outlineOver?: boolean }) => (
    <>
        <main id="main">
            <Tabs base={base} state={state} open={open} />
            {open.inside && <InsideBar base={base} model={state.model} open={open} />}
            <div id="workspace">
                <div id="diagram">
                    <Picture base={base} isReadOnly={isReadOnly} state={state} open={open} drawing={drawing} />
                </div>
                <SidePanel base={base} isReadOnly={isReadOnly} state={state} open={open} openElement={openElement} />
            </div>
            <DiagramOpeners base={base} state={state} open={open} drawing={drawing} />
            <Outline state={state} version={version} open={open} drawing={drawing} over={outlineOver} />
        </main>
        {withToolbar && (
            <>
                <Toolbar base={base} newModel={newModel} isReadOnly={isReadOnly} state={state} open={open} oob />
                <PlantUmlFile base={base} model={state.model} open={open} oob />
            </>
        )}
    </>
);

/**
 * The field a Statement is dictated into and, once the Modeler has given a name, “you are:
 * <name> ✎”, which changes it. Without a name the field still takes the Statement; the web
 * adapter then asks for the name in its place (#19).
 */
export const Dictation = ({ base, modeler, oob = false }: { base: string; modeler: Option<string>; oob?: boolean }) => (
    <div id="dictation" hx-swap-oob={oob ? "true" : undefined}>
        <form hx-post={`${base}/statements`} hx-target="#statements" hx-swap="outerMorph" {...CLEAR_AFTER_SENDING}>
            <input
                id="statement"
                name="text"
                autocomplete="off"
                autofocus
                placeholder="Dictate a Statement and press Enter, e.g. “the customer books a ticket”"
            />
        </form>
        {modeler.isSome() && (
            <span class="you-are">
                you are: <span class="modeler">{modeler.value}</span>
                <button
                    type="button"
                    hx-get={`${base}/modeler`}
                    hx-target="#dictation"
                    hx-swap="outerHTML"
                    aria-label="Change your name"
                    title="Change your name"
                >
                    ✎
                </button>
            </span>
        )}
    </div>
);

export const NAME_REFUSED: Record<ModelerNameError["reason"], string> = {
    empty: "Give yourself a name.",
    tooLong: `A name has at most ${MODELER_NAME_MAX} characters.`,
};

/**
 * The field asking for the Modeler's name, in place of the field for Statements: before the first
 * Statement, which it keeps and sends along with the place it was dictated in (`inside`, as in
 * `Open`), because the Modeler may navigate on; or to change the name, which it offers to edit. The
 * answer brings the name back together with the Statements, and keeps it with the login or in a cookie.
 */
export const NameField = ({
    base,
    text,
    inside,
    name,
    reason,
}: {
    base: string;
    text: string;
    inside: string | null;
    name: string;
    reason: ModelerNameError["reason"] | null;
}) => (
    <form
        id="dictation"
        class="asking-name"
        hx-post={`${base}/statements`}
        hx-target="#statements"
        hx-swap="outerMorph"
    >
        <label for="modeler">
            {text ? "What's your name? The others see it next to your Statements." : "Change your name"}
        </label>
        <input
            id="modeler"
            name="modeler"
            value={name}
            maxlength={MODELER_NAME_MAX}
            autocomplete="nickname"
            autofocus
            placeholder="Your name, then Enter"
        />
        <input type="hidden" name="text" value={text} />
        <input type="hidden" name="inside" value={inside ?? ""} />
        {reason && <p class="error">{NAME_REFUSED[reason]}</p>}
    </form>
);

/** The request a fragment answers: a submitted Statement, polling, Retry, Remove, Undo, a typed Title or a removed Hot Spot. */
export type Answered = "statement" | "polling" | "retry" | "remove" | "undo" | "title" | "hotSpot";

/**
 * The requests after which the last Statement's changes are old news. Undo brings an older Model back.
 * A submitted Statement clears the outline: a Statement that finished meanwhile shows its outline only
 * until the modeler dictates the next one.
 */
const ENDS_OUTLINE: ReadonlySet<Answered> = new Set(["statement", "undo"]);

/**
 * The response to a request that changes the State or polls it: the Statements, and out of band
 * the line above the field with the Bounded Context, the Title, the status line, the button bar, Download and Copy in the PlantUML dialog, the bar inside an Element, the field
 * panel if it is open, what to outline and,
 * only if the page shows another diagram than `sentKey`, the diagram. The diagram area itself
 * stays, and with it its scroll position.
 *
 * What is visible comes with `outerMorph`: htmx changes only what differs, so nothing flickers and
 * scroll positions, the focus and a selection stay. The diagram is replaced, because the page script
 * measures each new one. So are the hidden `Openers` and `Outline`, because the script watches for new
 * nodes.
 */
export const Fragment = ({
    base,
    newModel,
    isReadOnly,
    wall,
    room,
    boundedContext,
    boundedContexts,
    state,
    version,
    open,
    sentKey,
    drawing,
    openElement = null,
    answers,
}: Props & Where & InContext & { sentKey: string | null; openElement?: string | null; answers: Answered }) => (
    <>
        <Statements base={base} isReadOnly={isReadOnly} state={state} />
        <WhereLine wall={wall} room={room} isReadOnly={isReadOnly} oob />
        <ItsBoundedContext
            base={base}
            isReadOnly={isReadOnly}
            boundedContext={boundedContext}
            boundedContexts={boundedContexts}
            oob
        />
        <Title base={base} isReadOnly={isReadOnly} model={state.model} oob />
        <StatusLine base={base} isReadOnly={isReadOnly} room={room.id} state={state} oob />
        <Toolbar base={base} newModel={newModel} isReadOnly={isReadOnly} state={state} open={open} oob />
        <PlantUmlFile base={base} model={state.model} open={open} oob />
        <Tabs base={base} state={state} open={open} oob />
        {open.inside && <InsideBar base={base} model={state.model} open={open} oob />}
        {openElement !== null && <FieldPanel base={base} model={state.model} open={open} element={openElement} oob />}
        <DiagramOpeners base={base} state={state} open={open} drawing={drawing} oob />
        <Outline state={state} version={version} open={open} drawing={drawing} over={ENDS_OUTLINE.has(answers)} oob />
        {diagramKey(state, diagramOf(open), drawing) !== sentKey && (
            <Picture base={base} isReadOnly={isReadOnly} state={state} open={open} drawing={drawing} oob />
        )}
    </>
);

/**
 * What a click in the diagram's drawing opens, if it was drawn from the Model as it is now. An older
 * drawing keeps what the page knows about it, because its aliases may have moved on. In a View, a
 * Component, Policy or System has a link that steps inside, which names all its aliases; the page
 * script clicks it. So has whatever the inside of a Component shows of another Model, which leads there. Inside a
 * Component or Policy, a box about which something can be said gets a "+".
 */
const DiagramOpeners = ({
    base,
    state: { model },
    open,
    drawing,
    oob,
}: Pick<Props, "base" | "state" | "open" | "drawing"> & { oob?: boolean }) => {
    const diagram = diagramOf(open);
    const hash = drawing.unwrapOr(null)?.hash ?? undefined;
    const current = hash !== undefined && drawingSource(model, diagram).hash === hash;
    if (!current) return oob ? null : <Openers model={model} aliases={{}} hash={undefined} />;
    const aliases = diagramAliases(model, diagram);
    const inside = elementsWithInside(model).find((e) => e.id === open.inside);
    return (
        <Openers model={model} aliases={aliases} boxes={inside && boxesWithOffers(model, inside)} hash={hash} oob={oob}>
            {!open.inside &&
                elementsWithInside(model).map((element) => (
                    <DiagramLink
                        base={base}
                        open={stepInside(open.view, element)}
                        data-opened-by={(aliases[element.id] ?? []).join(" ")}
                    />
                ))}
            {inside && <OpenersElsewhere base={base} view={open.view} inside={inside} aliases={aliases} />}
        </Openers>
    );
};

/**
 * Tells the page script what the last processed Statement changed: the aliases to outline in the open
 * diagram, and the Elements to mark in the bar. It stands apart from the diagram, because a change may
 * leave the drawing as it is, e.g. a field's new name in a View. The aliases count only for the drawing
 * with this hash, and come only once that is a drawing of the Model as it is now. With `over`, the script
 * outlines this Statement's changes no more, whatever polling brings later.
 */
const Outline = ({
    state,
    version,
    open,
    drawing,
    over,
    oob,
}: Omit<Props, keyof At> & { over: boolean; oob?: boolean }) => {
    const { aliases, insides } = outlineOf(state, diagramOf(open));
    const shown = drawing.unwrapOr(null);
    const current = shown?.svg && !shown.error && shown.version === version;
    return (
        <div
            id="outline"
            hidden
            data-statement={lastProcessed(state)?.id}
            data-over={over ? "" : undefined}
            data-hash={current ? (shown.hash ?? undefined) : undefined}
            data-aliases={!over && current ? aliases.join(" ") : ""}
            data-insides={JSON.stringify(over ? [] : insides)}
            hx-swap-oob={oob ? "true" : undefined}
        />
    );
};

/**
 * The `.puml` of the open diagram as the download route serves it: a file to save, or, for Copy,
 * the same text inline, so that Download and Copy share one source.
 */
export function pumlFile(
    state: State,
    diagram: Diagram,
    inline: boolean,
): { text: string; headers: Record<string, string> } {
    const fileName = diagramFileName(state.model, diagram);
    return {
        text: diagramPuml(state, diagram),
        headers: contentDisposition(fileName, inline),
    };
}

/** The header that makes a browser save a text under this name, or, for a Copy button, gives it inline. */
export const contentDisposition = (fileName: string, inline: boolean) => ({
    "Content-Disposition": inline ? "inline" : `attachment; filename="${fileName}"`,
});

/**
 * What the diagram area shows, as a short key: the hint, the diagram's drawing by its hash and its
 * error, or “Drawing…”. The same key means the same picture, whatever the drawing's version, and a
 * response carries the diagram only when the page shows another key. It is sent back as a header, so
 * an Element's ID is encoded in it.
 */
export function diagramKey(state: State, diagram: Diagram, drawing: Option<Drawing>): string {
    const hint = diagramHint(state.model, diagram);
    if (hint) return `hint-${Bun.hash(hint).toString(36)}`;
    const { hash, error } = drawing.unwrapOr({ hash: null, error: null });
    if (!hash && !error) return "drawing";
    return `${encodeURIComponent(diagram)}-${hash}${error ? `-failed-${Bun.hash(error).toString(36)}` : ""}`;
}

const isEmpty = (state: State) => state.model.elements.length === 0 && !state.model.title;

/**
 * The diagram with its diagram key: the hint in its place, “Drawing…” while there is no drawing,
 * and a drawing's error in full above the last good SVG. An Element that is gone leaves a link back to
 * the View.
 */
const Picture = ({
    base,
    isReadOnly,
    state,
    open,
    drawing,
    oob = false,
}: Pick<Props, "base" | "isReadOnly" | "state" | "open" | "drawing"> & { oob?: boolean }) => {
    const diagram = diagramOf(open);
    const hint = diagramHint(state.model, diagram, { kind: open.kind, isReadOnly });
    const shown = drawing.unwrapOr(null);
    return (
        <div
            id="picture"
            data-diagram-key={diagramKey(state, diagram, drawing)}
            data-hash={hint ? undefined : (shown?.hash ?? undefined)}
            hx-swap-oob={oob ? "true" : undefined}
        >
            {hint ? (
                <>
                    <p class="hint">{hint}</p>
                    {!hasDiagram(state.model, diagram) && (
                        <p class="hint">
                            <DiagramLink base={base} open={{ view: open.view }}>
                                ← {VIEW_NAMES[open.view]}
                            </DiagramLink>
                        </p>
                    )}
                    {isEmpty(state) && <Key id="key-empty" kinds={ALL_KINDS} />}
                </>
            ) : (
                <>
                    {shown?.error && <p class="error">{shown.error}</p>}
                    {shown?.svg ? raw(shown.svg) : !shown?.error && <p class="drawing">Drawing…</p>}
                </>
            )}
        </div>
    );
};

/**
 * The Statements, oldest first, with the Agent Questions in their place. They poll every second while one is queued or being processed,
 * otherwise every 5 s while the page is visible, so that each Modeler sees what the others
 * dictate, and the diagram once it is drawn; and at once after a change in the Room dialog.
 */
const Statements = ({ base, isReadOnly, state }: Pick<Props, "base" | "isReadOnly" | "state">) => (
    <ol
        id="statements"
        hx-get={`${base}/statements`}
        hx-trigger={`${hasWork(state) ? "every 1s" : "every 5s [document.visibilityState === 'visible']"}, roomChanged from:body`}
        hx-swap="outerMorph"
    >
        {historyOf(state).map((entry) =>
            entry.kind === "statement" ? (
                <StatementItem base={base} isReadOnly={isReadOnly} statement={entry.statement} />
            ) : (
                <AgentQuestionItem base={base} isReadOnly={isReadOnly} {...entry} />
            ),
        )}
    </ol>
);

/**
 * The history of Statements next to the diagram, or the field panel in its place. The page script
 * collapses and expands the Statements, remembers the choice in this browser, and starts them
 * collapsed on a narrow window.
 */
const SidePanel = ({
    base,
    isReadOnly,
    state,
    open,
    openElement,
}: Pick<Props, "base" | "isReadOnly" | "state" | "open"> & { openElement: string | null }) => (
    <aside id="side-panel" aria-label="Statements">
        <button type="button" id="side-panel-toggle" aria-controls="side-panel" aria-expanded="true">
            Statements
        </button>
        <Statements base={base} isReadOnly={isReadOnly} state={state} />
        <FieldPanel base={base} model={state.model} open={open} element={openElement} />
    </aside>
);

/**
 * One line under the field about the newest Statement: queued, processing, its summary, or its
 * error with Retry and Remove, which a reader doesn't get. A failed Statement blocks the queue, so the first failed one is
 * shown instead, with the number of Statements waiting behind it.
 */
const StatusLine = ({ oob = false, ...shown }: InStatusLine & { oob?: boolean }) => (
    <output id="status-line" aria-live="polite" hx-swap-oob={oob ? "outerMorph" : undefined}>
        <StatusText {...shown} />
    </output>
);

const count = (n: number, what: string) => `${n} Statement${n === 1 ? "" : "s"} ${what}`;

type InStatusLine = Pick<Props, "base" | "isReadOnly" | "state"> & { room: string };

const StatusText = ({ base, isReadOnly, room, state }: InStatusLine) => {
    const { statements } = state;
    const s = firstFailed(state) ?? statements.at(-1);
    if (!s)
        return (
            <span class="muted">
                {isReadOnly ? "No Statement yet." : "Dictate a first Statement into the field above."}
            </span>
        );
    switch (s.status) {
        // The queue is described by its newest Statement, whoever dictated it (#19): it is being
        // processed while any Statement is, with those ahead of the newest counted.
        case "pending":
        case "processing": {
            const ahead = statements.slice(0, statements.indexOf(s)).filter((t) => t.status !== "done").length;
            const processing = statements.some((t) => t.status === "processing");
            return (
                <>
                    <StatusIcon status={processing ? "processing" : "pending"} />
                    <span>
                        {s.modeler}'s Statement is {processing ? "being processed" : "queued"}: <q>{s.text}</q>
                        {ahead > 0 && `, ${count(ahead, "ahead")} of it`}
                    </span>
                </>
            );
        }
        case "done":
            return (
                <>
                    <StatusIcon status="done" />
                    <span class={s.summary === "no change" ? "muted" : undefined}>{s.summary}</span>
                </>
            );
        case "failed": {
            const waiting = statements.filter((t) => t.status === "pending").length;
            return (
                <>
                    <StatusIcon status="failed" />
                    <span class="error">
                        {s.modeler}'s Statement <q>{s.text}</q> failed:{" "}
                        {isReadOnly ? readersError(s) : <FailureText room={room} statement={s} />}
                        {waiting > 0 && `. ${count(waiting, "waiting")}`}
                    </span>
                    {!isReadOnly && <StatementActions base={base} id={s.id} />}
                </>
            );
        }
    }
};

/**
 * The words that become a link in the message of a failure a pasted API Key cures. They open the
 * Room dialog at the API Key section, as the badge does (#32).
 */
const PASTE_LINK: Partial<Record<FailureKind, string>> = {
    noApiKey: "Paste one",
    apiKeyRefused: "Paste a new one",
};

const readersError = (s: Statement) => failureForReader(s.failure, s.error ?? "");

/** A failed Statement's message, with the link its kind has, if it has one. */
const FailureText = ({ room, statement }: { room: string; statement: Statement }) => {
    const error = statement.error ?? "";
    const link = statement.failure ? PASTE_LINK[statement.failure] : undefined;
    const [before, ...after] = link ? error.split(link) : [error];
    if (!link || after.length === 0) return <>{error}</>;
    return (
        <>
            {before}
            <OpensApiKey room={room} class="paste-api-key">
                {link}
            </OpensApiKey>
            {after.join(link)}
        </>
    );
};

/** Retry and Remove for a failed Statement. */
const StatementActions = ({ base, id }: { base: string; id: string }) => (
    <span class="actions">
        <button type="button" hx-post={`${base}/statements/${id}/retry`} hx-target="#statements" hx-swap="outerMorph">
            Retry
        </button>
        <button type="button" hx-post={`${base}/statements/${id}/remove`} hx-target="#statements" hx-swap="outerMorph">
            Remove
        </button>
    </span>
);

/** A status as a small icon, with its text for screen readers. */
const StatusIcon = ({ status }: { status: Statement["status"] }) => (
    <span class="status">
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            {raw(STATUS_ICON[status])}
        </svg>
        <span class="visually-hidden">{STATUS_TEXT[status]}</span>
    </span>
);

/**
 * The button bar, with the menu of the exports and the key of the kinds in the open diagram. New stands apart: it opens a new, empty
 * Model on the same Wall. A reader gets neither Undo nor New.
 */
const Toolbar = ({
    base,
    newModel,
    isReadOnly,
    state,
    open,
    oob = false,
}: At & { state: State; open: Open; oob?: boolean }) => (
    <div id="toolbar" hx-swap-oob={oob ? "outerMorph" : undefined}>
        <ExportMenu base={base} model={state.model} open={open} />
        {!isReadOnly && (
            <button
                type="button"
                hx-post={`${base}/undo`}
                hx-target="#statements"
                hx-swap="outerMorph"
                disabled={!canUndo(state)}
                {...shortcut("undo", "ctrl", "Z")}
            >
                Undo
                <Keys mod="ctrl" keyName="Z" />
            </button>
        )}
        <Zoom />
        <button type="button" {...shortcut("palette", "ctrl", "K")}>
            Menu
            <Keys mod="ctrl" keyName="K" />
        </button>
        <PaletteEntries base={base} isReadOnly={isReadOnly} state={state} open={open} />
        <Key id="key" kinds={kindsIn(state, diagramOf(open))} />
        <button type="button" popovertarget="key-all">
            Key
        </button>
        {!isReadOnly && (
            <form method="post" action={newModel} class="new-model">
                <button type="submit" class="danger" data-new-model>
                    New
                </button>
            </form>
        )}
    </div>
);

/**
 * Fit, 100% and the zoom level. Zooming happens in the browser only: the page script scales the
 * diagram and shows the level, which it keeps across diagram updates and in this browser. The level
 * is the script's, so a swap leaves it alone.
 */
const Zoom = () => (
    <span id="zoom">
        <button type="button" data-zoom="fit">
            Fit
        </button>
        <button type="button" data-zoom="1">
            100%
        </button>
        <output id="zoom-level" aria-label="Zoom level" hx-morph-skip-children>
            100%
        </output>
    </span>
);

/**
 * Marks a control for the page script, which runs it on its shortcut unless it is disabled, so that
 * the rules for when an action is possible stay on the server. Ctrl is ⌘ on a Mac, Alt is ⌥.
 */
const shortcut = (name: string, mod: "ctrl" | "alt", keyName: string) => ({
    "data-shortcut": name,
    "aria-keyshortcuts": mod === "ctrl" ? `Control+${keyName} Meta+${keyName}` : `Alt+${keyName}`,
});

/** A control's shortcut as shown on it; the page script shows the Mac symbols on a Mac. */
const Keys = ({ mod, keyName }: { mod: "ctrl" | "alt"; keyName: string }) => (
    <kbd>
        <span class="pc">{mod === "ctrl" ? "Ctrl+" : "Alt+"}</span>
        <span class="mac">{mod === "ctrl" ? "⌘" : "⌥"}</span>
        {keyName}
    </kbd>
);

/**
 * The menu: a dialog that lists what can be done right now. The page script
 * fills the list from the entries in the button bar, filters it as the modeler types, and runs
 * the chosen entry by clicking its control.
 */
const Palette = () => (
    <dialog id="palette" aria-label="Menu">
        <input
            id="palette-filter"
            role="combobox"
            aria-controls="palette-list"
            aria-expanded="true"
            aria-label="Filter the menu"
            autocomplete="off"
            placeholder="Type to filter, Enter to run"
        />
        <div id="palette-list" role="listbox" aria-label="Menu entries"></div>
    </dialog>
);

type InPalette = Pick<Props, "base" | "isReadOnly" | "state" | "open">;

/**
 * The palette's entries, each with the control it runs, so that it sends the same HTMX request or
 * follows the same link. They travel with the button bar, so they follow the State; an action
 * whose button is disabled or missing is left out.
 */
const PaletteEntries = (props: InPalette) => (
    <ul id="palette-entries" hidden>
        {paletteEntries(props).map(([label, runs]) => (
            <li data-runs={runs}>{label}</li>
        ))}
    </ul>
);

function paletteEntries({ base, isReadOnly, state, open }: InPalette): [label: string, runs: string][] {
    const failed = isReadOnly ? undefined : firstFailed(state);
    const statementAction = (action: string) => `#status-line [hx-post="${base}/statements/${failed?.id}/${action}"]`;
    return [
        ...exportEntries(base, state.model, open),
        ...(!isReadOnly && canUndo(state) ? [["Undo", '[data-shortcut="undo"]'] as [string, string]] : []),
        ...(isReadOnly ? [] : [["New", "[data-new-model]"] as [string, string]]),
        [VIEW_NAMES.time, '[data-shortcut="time"]'],
        [VIEW_NAMES.responsibility, '[data-shortcut="responsibility"]'],
        ["What can I say?", "#what-can-i-say"],
        ["Fit", '[data-zoom="fit"]'],
        ["100%", '[data-zoom="1"]'],
        ["Show or hide the side panel", "#side-panel-toggle"],
        ...(failed
            ? ([
                  [`Retry “${failed.text}”`, statementAction("retry")],
                  [`Remove “${failed.text}”`, statementAction("remove")],
              ] as [string, string][])
            : []),
    ];
}

/**
 * The two Views; the Responsibility-based View's tab counts the Components and is dimmed while there are none. At the
 * right end, in every diagram, the button for what can be said about the open one.
 */
const Tabs = ({ base, state, open, oob = false }: { base: string; state: State; open: Open; oob?: boolean }) => {
    const components = state.model.elements.filter((e) => e.kind === "component").length;
    const Tab = ({ value, children, empty = false }: { value: View; children: Child; empty?: boolean }) => (
        <DiagramLink
            base={base}
            open={{ view: value }}
            {...shortcut(value, "alt", value === "time" ? "1" : "2")}
            aria-current={value === open.view ? "page" : undefined}
            class={empty ? "empty" : undefined}
        >
            {children}
            <Keys mod="alt" keyName={value === "time" ? "1" : "2"} />
        </DiagramLink>
    );
    return (
        <nav id="tabs" hx-swap-oob={oob ? "outerMorph" : undefined}>
            <Tab value="time">Time-based</Tab>
            <Tab value="responsibility" empty={components === 0}>
                Responsibility-based{" "}
                <span class="count" title={`${components} Component${components === 1 ? "" : "s"}`}>
                    {components}
                </span>
            </Tab>
            <button type="button" id="what-can-i-say" data-offers={`${base}/sentences?${openQuery(open)}`}>
                + What can I say?
            </button>
        </nav>
    );
};

/**
 * The bar above the diagram while a Modeler is inside an Element: back to the View whose tab is open,
 * which Esc does too, and to every Component, Policy and System, with the one that is open marked and its Module
 * beside it. The
 * page script marks those that the last Statement changed (`Outline`).
 */
const InsideBar = ({ base, model, open, oob = false }: { base: string; model: Model; open: Open; oob?: boolean }) => (
    <nav id="inside-bar" aria-label="Step inside" hx-swap-oob={oob ? "outerMorph" : undefined}>
        <DiagramLink base={base} open={{ view: open.view }} data-shortcut="back" aria-keyshortcuts="Escape">
            ← {VIEW_NAMES[open.view]}
            <kbd>Esc</kbd>
        </DiagramLink>
        {elementsWithInside(model).map((element) => (
            <>
                <DiagramLink
                    base={base}
                    open={stepInside(open.view, element)}
                    class="inside"
                    data-inside={element.id}
                    style={`border-left-color:${KIND_COLORS[element.kind][1]}`}
                    aria-current={element.id === open.inside ? "page" : undefined}
                >
                    {element.label}
                </DiagramLink>
                {element.id === open.inside && element.moduleName && <span>Module: {element.moduleName}</span>}
            </>
        ))}
        <InsideOfOriginal base={base} open={open} of={model.elements.find((e) => e.id === open.inside)} />
    </nav>
);

/** Inside a Component whose original is in another Model: the link inside that one. */
const InsideOfOriginal = ({ base, open, of }: { base: string; open: Open; of: Element | undefined }) => {
    if (of?.kind !== "component" || !of.original || isWithheld(of.original)) return null;
    return (
        <span>
            ↗ <OriginalInside base={base} view={open.view} original={of.original} />
        </span>
    );
};

/** What each Element kind looks like in the diagram, in the order of the Link grammar. */
const KEY_ENTRIES: [ElementKind, string][] = [
    ["actor", "Actor"],
    ["read_model", "Read Model"],
    ["command", "Command"],
    ["system", "System"],
    ["component", "Component"],
    ["domain_event", "Domain Event"],
    ["policy", "Policy"],
    ["hot_spot", "Hot Spot"],
];

const ALL_KINDS = KEY_ENTRIES.map(([kind]) => kind);

/**
 * The Element kinds drawn in the diagram: all of the Model's in the Time-based View, those of the
 * Components' groups in the Responsibility-based View, and those around the package inside an Element.
 */
function kindsIn(state: State, diagram: Diagram): ElementKind[] {
    const kinds = new Set(drawnElements(state.model, diagram).map((e) => e.kind));
    return ALL_KINDS.filter((kind) => kinds.has(kind));
}

const PersonIcon = () => (
    <svg viewBox="0 0 8 8" aria-hidden="true">
        <circle cx="4" cy="2" r="2" />
        <path d="M0 8c0-2.2 1.8-3.5 4-3.5S8 5.8 8 8z" />
    </svg>
);

/** A key of symbols: each kind's color and shape, wide or square as drawn. */
const Key = ({ id, kinds }: { id: string; kinds: ElementKind[] }) => (
    <ul id={id} class="key" aria-label="Key">
        {KEY_ENTRIES.filter(([kind]) => kinds.includes(kind)).map(([kind, name]) => {
            const [, color] = KIND_COLORS[kind];
            const wide = SHAPE[kind].width > SHAPE.command.width;
            const border = kind === "hot_spot" ? "border-color:#A0105F;" : "";
            return (
                <li>
                    <span class="sticky" style={`width:${wide ? 36 : 18}px;background:${color};${border}`}>
                        {kind === "actor" && <PersonIcon />}
                    </span>
                    {name}
                </li>
            );
        })}
    </ul>
);

/** All eight kinds, opened by the Key button; Esc closes it. */
const KeyPopover = () => (
    <div id="key-all" popover="auto">
        <Key id="key-all-list" kinds={ALL_KINDS} />
    </div>
);

const STATUS_TEXT: Record<Statement["status"], string> = {
    pending: "queued",
    processing: "processing…",
    done: "done",
    failed: "failed",
};

/** A small icon per status, drawn in a 16×16 box. */
const STATUS_ICON: Record<Statement["status"], string> = {
    pending:
        '<circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2 2"/>',
    processing:
        '<circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="20 15" class="spin"/>',
    done: '<path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    failed: '<circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M8 4.5v4.5M8 11v.5" stroke="#fff" stroke-width="2" stroke-linecap="round"/>',
};

const StatementItem = ({
    base,
    isReadOnly,
    statement: s,
}: Pick<At, "base" | "isReadOnly"> & { statement: Statement }) => {
    const detail =
        s.status === "done" ? s.summary : s.status === "failed" ? (isReadOnly ? readersError(s) : s.error) : null;
    return (
        <li class={s.status} data-statement-id={s.id}>
            <StatusIcon status={s.status} />
            <span class="text">{s.text}</span>
            <span class="modeler">{s.modeler}</span>
            {detail && <span class="detail">{detail}</span>}
            {s.status === "failed" && !isReadOnly && <StatementActions base={base} id={s.id} />}
        </li>
    );
};

/** An Agent Question. While its Hot Spot is in the Model, a Modeler can remove it; a reader can't. */
const AgentQuestionItem = ({
    base,
    isReadOnly,
    question: { number, agent, text },
    hasHotSpot,
}: Pick<At, "base" | "isReadOnly"> & { question: AgentQuestion; hasHotSpot: boolean }) => (
    <li class="agent-question" data-agent-question={number}>
        <span class="status" aria-hidden="true">
            ?
        </span>
        <span class="text">{text}</span>
        <span class="modeler">Agent Question · {agent.name}</span>
        {hasHotSpot && !isReadOnly && (
            <span class="actions">
                <button
                    type="button"
                    hx-post={`${base}/agent-questions/${number}/remove`}
                    hx-target="#statements"
                    hx-swap="outerMorph"
                    title="Removes its Hot Spot from the Model. Undo doesn't bring it back."
                >
                    Remove Hot Spot
                </button>
            </span>
        )}
    </li>
);

/** At most three grays, one accent (the field's blue) and one danger color; every control shows the same focus ring. */
const STYLE = `
:root {
  --text: #222; --muted: #6b6b6b; --line: #dcdcdc;
  --surface: #fff; --accent: #5B8DB8; --danger: #b00020;
  --focus-ring: 0 0 0 3px color-mix(in srgb, var(--accent) 45%, transparent);
}
* { box-sizing: border-box; }
html, body { height: 100%; }
/* The header takes its natural height and the main area the rest, at any window width. */
body { display: flex; flex-direction: column; overflow: hidden; margin: 0; font-family: system-ui, sans-serif; color: var(--text); background: var(--surface); font-variant-numeric: tabular-nums; }
:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
header { flex: none; background: var(--surface); padding: 12px 16px 8px; border-bottom: 1px solid var(--line); }
.where-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 12px; margin: 0 0 6px; }
.contexts { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; font-size: .875rem; }
.contexts > a { color: inherit; }
#bounded-context { margin: 0; display: flex; align-items: center; gap: 6px; font-size: .875rem; color: var(--muted); }
#bounded-context select { font: inherit; max-width: 20rem; padding: 2px 4px; border: 1px solid var(--line); border-radius: 4px; background: var(--surface); color: var(--text); }
#bounded-context .error { color: var(--danger); }
#where { margin: 0; font-size: .875rem; color: var(--muted); }
#where a { color: var(--accent); text-decoration: none; }
#where a:hover { text-decoration: underline; }
#model-title { display: block; box-sizing: border-box; width: 100%; margin: 0 0 6px; font: inherit; font-size: 1.125rem; font-weight: 600; color: var(--text); }
input#model-title { padding: 2px 6px; margin-left: -7px; border: 1px solid transparent; border-radius: 4px; background: none; text-overflow: ellipsis; }
input#model-title:hover { border-color: var(--line); }
input#model-title:focus { outline: none; border-color: var(--accent); background: var(--surface); box-shadow: var(--focus-ring); }
#model-title.untitled, #model-title::placeholder { color: var(--muted); font-style: italic; }
#dictation { display: flex; align-items: center; gap: 12px; }
#dictation form { flex: 1; min-width: 0; }
.you-are { flex: none; font-size: .875rem; color: var(--muted); }
.you-are .modeler { color: var(--text); }
.you-are button { padding: 3px 6px; }
form.asking-name { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
form.asking-name label { flex-basis: 100%; font-size: .875rem; }
form.asking-name .error { margin: 0; font-size: .875rem; color: var(--danger); }
#modeler { flex: 1; font: inherit; font-size: 1.25rem; padding: 10px 12px; border: 2px solid var(--accent); border-radius: 6px; }
#modeler:focus { outline: none; box-shadow: var(--focus-ring); }
#statement { width: 100%; font: inherit; font-size: 1.25rem; padding: 10px 12px; border: 2px solid var(--line); border-radius: 6px; }
#statement:focus { outline: none; border-color: var(--accent); box-shadow: var(--focus-ring); }
#toolbar { display: flex; align-items: center; gap: 4px; margin-top: 8px; }
/* One line in every diagram, however long its key is, so that the tabs below stay where they are. */
#toolbar button { white-space: nowrap; }
button, #toolbar a { font: inherit; font-size: .875rem; padding: 3px 10px; border: 1px solid transparent; border-radius: 4px; background: transparent; color: var(--text); text-decoration: none; cursor: pointer; }
button:hover:not(:disabled), #toolbar a:hover { border-color: var(--line); }
button:disabled { color: var(--muted); opacity: .6; cursor: default; }
button.danger { color: var(--danger); margin-left: 16px; }
/* New is a plain form, so the browser follows the redirect to the new Model; it lays out like a button. */
form.new-model { display: contents; }
.key { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 0; padding: 0; font-size: .8rem; color: var(--muted); list-style: none; }
#key { flex: 0 1 auto; min-width: 0; margin-left: auto; padding-right: 4px; flex-wrap: nowrap; overflow: hidden; }
#key li { flex: none; }
.key li { display: flex; align-items: center; gap: 6px; }
.key .sticky { display: inline-flex; align-items: center; justify-content: center; height: 18px; border: 1px solid var(--muted); }
.key .sticky svg { width: 12px; height: 12px; }
#zoom { display: inline-flex; align-items: center; gap: 4px; margin-left: 12px; }
#zoom-level { min-width: 3.5em; font-size: .8rem; color: var(--muted); }
#toolbar [popovertarget="key-all"] { anchor-name: --key-button; }
#key-all { position-anchor: --key-button; margin: 0; inset: auto; top: 96px; right: 16px; padding: 12px 16px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); box-shadow: 0 4px 16px rgb(0 0 0 / .1); }
@supports (top: anchor(bottom)) { #key-all { top: calc(anchor(bottom) + 4px); right: anchor(right); } }
#key-all .key { flex-direction: column; gap: 8px; }
#palette { width: min(480px, 90vw); margin: 15vh auto auto; padding: 0; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); color: var(--text); box-shadow: 0 8px 32px rgb(0 0 0 / .18); }
#palette::backdrop { background: rgb(0 0 0 / .15); }
#palette-filter { width: 100%; font: inherit; padding: 10px 12px; border: none; border-bottom: 1px solid var(--line); outline: none; }
#palette-list { max-height: 50vh; overflow: auto; margin: 0; padding: 4px; list-style: none; }
#palette-list [role="option"] { padding: 6px 10px; border-radius: 4px; font-size: .875rem; cursor: pointer; }
#palette-list [role="option"][aria-selected="true"] { background: color-mix(in srgb, var(--accent) 15%, transparent); }
#status-line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; min-height: 1.75rem; margin-top: 6px; font-size: .875rem; }
#status-line .status { display: flex; color: var(--muted); }
#status-line .muted { color: var(--muted); }
#status-line .error, #status-line:has(.error) .status { color: var(--danger); }
#status-line .paste-api-key { font: inherit; padding: 0; border: none; background: none; color: inherit; text-decoration: underline; cursor: pointer; }
#status-line q { font-style: italic; }
.actions { display: flex; gap: 6px; }
.actions button { border-color: var(--line); }
main { flex: 1; min-height: 0; display: flex; flex-direction: column; }
#workspace { flex: 1; min-height: 0; display: flex; gap: 12px; margin: 0 16px 12px; }
#tabs { display: flex; gap: 4px; margin: 10px 16px 0; border-bottom: 1px solid var(--line); }
#tabs a { display: inline-flex; align-items: center; gap: 6px; padding: 5px 14px; border: 1px solid transparent; border-bottom: none; border-radius: 6px 6px 0 0; color: var(--muted); text-decoration: none; font-size: .875rem; margin-bottom: -1px; }
#tabs a[aria-current] { border-color: var(--line); background: var(--surface); color: var(--text); font-weight: 600; }
#tabs a.empty { opacity: .55; }
#what-can-i-say { align-self: center; margin-left: auto; color: var(--accent); }
#inside-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; margin: 0 16px; padding: 6px 8px; border: 1px solid var(--line); border-top: none; font-size: .875rem; }
#inside-bar a { color: var(--accent); text-decoration: none; padding: 2px 8px; border: 1px solid transparent; border-radius: 4px; }
#inside-bar a.inside { color: var(--text); border-color: var(--line); border-left-width: 6px; }
#inside-bar a.inside:hover, #inside-bar a[aria-current] { background: color-mix(in srgb, var(--accent) 15%, transparent); }
#inside-bar a[aria-current] { font-weight: 600; }
#inside-bar a.outlined { box-shadow: 0 0 6px 1px var(--accent); }
#tabs .count { font-size: .75rem; font-weight: normal; padding: 0 6px; border-radius: 8px; border: 1px solid var(--line); }
#diagram { flex: 1; min-width: 0; overflow: auto; border: 1px solid var(--line); border-top: none; border-radius: 0 0 6px 6px; }
#diagram svg { display: block; max-width: none; }
#diagram g.outlined, #diagram g.open { filter: drop-shadow(0 0 2px var(--accent)) drop-shadow(0 0 2px var(--accent)) drop-shadow(0 0 8px var(--accent)); }
#diagram .hint, #diagram .error, #diagram .drawing { padding: 24px 24px 0; color: var(--muted); }
#diagram .hint a { color: var(--accent); }
#diagram .error { color: var(--danger); }
#key-empty { padding: 16px 24px 24px; }
#side-panel { flex: none; width: min(360px, 40%); display: flex; flex-direction: column; min-height: 0; }
#side-panel-toggle { align-self: flex-start; color: var(--muted); }
#side-panel-toggle::before { content: "▸ "; }
#side-panel-toggle[aria-expanded="true"]::before { content: "▾ "; }
#statements { flex: 1; min-height: 0; overflow: auto; margin: 0; padding: 0; list-style: none; }
/* Collapsed by the button, or by default on a narrow window until the modeler opens it. */
.panel-collapsed #side-panel { width: auto; }
.panel-collapsed #statements { display: none; }
@media (max-width: 900px) {
  html:not(.panel-open) #side-panel { width: auto; }
  html:not(.panel-open) #statements { display: none; }
}
#statements li { padding: 8px 10px; border-bottom: 1px solid var(--line); display: grid; grid-template-columns: 1.5rem 1fr; gap: 2px 8px; align-items: start; }
#statements .status { display: flex; padding-top: 2px; color: var(--muted); }
#statements .done .status { color: var(--accent); }
#statements .failed .status, #statements .failed .detail { color: var(--danger); }
#statements .agent-question { background: color-mix(in srgb, var(--accent) 8%, transparent); }
#statements .agent-question .status { justify-content: center; padding-top: 0; font-weight: 600; color: var(--accent); }
#statements .text { overflow-wrap: anywhere; }
#statements .modeler { grid-column: 2; font-size: .75rem; color: var(--muted); }
#statements .detail { grid-column: 2; font-size: .875rem; color: var(--muted); }
#statements .actions { grid-column: 2; }
kbd { margin-left: 6px; font: inherit; font-size: .75rem; color: var(--muted); }
html:not(.mac) kbd .mac, html.mac kbd .pc { display: none; }
.spin { transform-origin: 8px 8px; animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
`;
