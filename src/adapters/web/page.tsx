// The Model page and its HTMX fragments, as Hono JSX components (SPEC §6). Everything here is
// pure: the web adapter does the I/O (the Model and its drawing) and passes them in. Every
// request the page sends goes to the Model's own URL, `base`.

import { raw } from "hono/html";
import type { Option } from "ts-results-es";
import type { FailureKind } from "../../domain/failure";
import { KIND_COLORS, SHAPE } from "../../domain/generator";
import type { ElementKind, Model } from "../../domain/model";
import type { Drawing } from "../../domain/repositories";
import type { Room, Wall } from "../../domain/room";
import {
    canUndo,
    changedElements,
    firstFailed,
    hasWork,
    MODELER_NAME_MAX,
    type ModelerNameError,
    type State,
    type Statement,
} from "../../domain/state";
import {
    drawingSource,
    drawnElements,
    drawsNothing,
    type View,
    viewAliases,
    viewFileName,
    viewPuml,
} from "../../domain/views";
import { DIALOG_STYLE } from "./dialog";
import { EXPORT_DIALOG_STYLE, ExportDialog, OpensExport } from "./export-dialog";
import { FIELD_PANEL_STYLE, FieldPanel, Openers } from "./field-panel";
import { Plausible, type Tracked } from "./plausible";
import { OpensApiKey, ROOM_DIALOG_STYLE, RoomDialog, RoomName } from "./room-dialog";
import { scriptUrl } from "./urls";

export type { View } from "../../domain/views";

/** Where the page is: the Model's URL, and where New posts (the Model's own Wall). */
export interface At {
    /** The Model's URL, e.g. `/app/rooms/<room>/models/3`, without a trailing slash. */
    base: string;
    newModel: string;
}

/** Where the Model hangs, for the line above the field: its Wall's URL and name, and its Room. */
export interface Where {
    wall: { url: string; name: string };
    room: Room;
}

/** What the page and the main area are drawn from: the Model at `version`, and the open View's drawing. */
interface Props extends At {
    state: State;
    version: number;
    view: View;
    drawing: Option<Drawing>;
}

/**
 * The View shown: from the request's own URL, else, for an HTMX request (a Statement,
 * polling, Undo), from the URL of the page it was sent from, so that the open tab stays open.
 */
export function viewOf(requestUrl: string, currentUrl: string | null): View {
    for (const url of [requestUrl, currentUrl]) {
        const view = url ? URL.parse(url, "http://localhost")?.searchParams.get("view") : null;
        if (view === "time" || view === "responsibility") return view;
    }
    return "time";
}

const RESPONSIBILITY_EMPTY =
    "The Time-based View has no Components yet. Add Components there first, e.g. by dictating “the shopping cart is an aggregate”.";

const MODEL_EMPTY = "The Model is empty. Dictate a first Statement.";

/** The hint the diagram area shows instead of a diagram, or null when there is a diagram to show. */
export function diagramHint(model: Model, view: View): string | null {
    if (!drawsNothing(model, view)) return null;
    return view === "responsibility" ? RESPONSIBILITY_EMPTY : MODEL_EMPTY;
}

/**
 * Clears the field once htmx has read the Statement from it. JSX can't spell `::` in an
 * attribute name, so the attribute comes in as an object key.
 */
const CLEAR_AFTER_SENDING = { "hx-on::before:request": "this.reset()" };

/**
 * The whole page, with the Room dialog, which lists the Room's Walls; `modeler` is the name this
 * browser dictates as, if it has given one.
 */
export const Page = ({
    base,
    newModel,
    wall,
    room,
    walls,
    state,
    version,
    view,
    drawing,
    modeler,
    plausibleScriptUrl,
}: Props & Where & Tracked & { walls: Wall[]; modeler: Option<string> }) => (
    <>
        {raw("<!DOCTYPE html>")}
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                <title>Dictastorm</title>
                <script src={scriptUrl("htmx.min.js")}></script>
                <script src={scriptUrl("page.js")} defer></script>
                <script src={scriptUrl("room.js")} defer></script>
                <style>{raw(STYLE + FIELD_PANEL_STYLE + DIALOG_STYLE + ROOM_DIALOG_STYLE + EXPORT_DIALOG_STYLE)}</style>
                <Plausible scriptUrl={plausibleScriptUrl} />
            </head>
            <body>
                <header>
                    <WhereLine wall={wall} room={room} />
                    <RoomDialog room={room} walls={walls} />
                    <Dictation base={base} modeler={modeler} />
                    <StatusLine base={base} room={room.id} state={state} />
                    <Toolbar base={base} newModel={newModel} state={state} view={view} />
                    <KeyPopover />
                    <Palette />
                    <ExportDialog base={base} />
                </header>
                <Main base={base} newModel={newModel} state={state} version={version} view={view} drawing={drawing} />
            </body>
        </html>
    </>
);

/**
 * The line above the field: `← <Wall>`, a link back to the Model's Wall, then "in", then the
 * Room's name, which opens the Room dialog. Polling brings it again, after a rename.
 */
const WhereLine = ({ wall, room, oob = false }: Where & { oob?: boolean }) => (
    <p id="where" hx-swap-oob={oob ? "true" : undefined}>
        <a href={wall.url}>← {wall.name}</a> in <RoomName room={room} />
    </p>
);

/**
 * The main area: tabs, diagram and Statements, as the page loads and as switching Views
 * replaces it (which starts the diagram at its top-left corner). With `withToolbar`, the
 * button bar follows out of band, so that Download gives the open View. `openElement` is the
 * Element whose field panel is open; switching Views keeps it open.
 */
export const Main = ({
    base,
    newModel,
    state,
    version,
    view,
    drawing,
    openElement = null,
    withToolbar = false,
}: Props & { openElement?: string | null; withToolbar?: boolean }) => (
    <>
        <main id="main">
            <Tabs base={base} state={state} view={view} />
            <div id="workspace">
                <div id="diagram">
                    <Picture state={state} version={version} view={view} drawing={drawing} />
                </div>
                <SidePanel base={base} state={state} openElement={openElement} />
            </div>
            <ViewOpeners state={state} view={view} drawing={drawing} />
        </main>
        {withToolbar && <Toolbar base={base} newModel={newModel} state={state} view={view} oob />}
    </>
);

/**
 * The field a Statement is dictated into and, once this browser has given a name, “you are:
 * <name> ✎”, which changes it. Without a name the field still takes the Statement; the web
 * adapter then asks for the name in its place (#19).
 */
export const Dictation = ({ base, modeler, oob = false }: { base: string; modeler: Option<string>; oob?: boolean }) => (
    <div id="dictation" hx-swap-oob={oob ? "true" : undefined}>
        <form hx-post={`${base}/statements`} hx-target="#statements" hx-swap="outerHTML" {...CLEAR_AFTER_SENDING}>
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

const NAME_REFUSED: Record<ModelerNameError["reason"], string> = {
    empty: "Give yourself a name.",
    tooLong: `A name has at most ${MODELER_NAME_MAX} characters.`,
};

/**
 * The field asking for the Modeler's name, in place of the field for Statements: before the first
 * Statement, which it keeps and sends along, or to change the name, which it offers to edit. The
 * name comes back as the answer's cookie, together with the Statements.
 */
export const NameField = ({
    base,
    text,
    name,
    reason,
}: {
    base: string;
    text: string;
    name: string;
    reason: ModelerNameError["reason"] | null;
}) => (
    <form id="dictation" class="asking-name" hx-post={`${base}/statements`} hx-target="#statements" hx-swap="outerHTML">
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
        {reason && <p class="error">{NAME_REFUSED[reason]}</p>}
    </form>
);

/** The request a fragment answers: a submitted Statement, polling, Retry, Remove or Undo. */
export type Answered = "statement" | "polling" | "retry" | "remove" | "undo";

/**
 * The requests whose new diagram outlines what the last Statement changed. Undo brings an older
 * Model back. A submitted Statement clears the outline: a Statement that finished meanwhile shows
 * its outline only until the modeler dictates the next one.
 */
const OUTLINING: ReadonlySet<Answered> = new Set(["polling", "retry", "remove"]);

/**
 * The response to a request that changes the State or polls it: the Statements, and out of band
 * the line above the field, the status line, the button bar, the field panel if it is open and,
 * only if the page shows another diagram than `sentKey`, the diagram. The diagram area itself
 * stays, and with it its scroll position.
 */
export const Fragment = ({
    base,
    newModel,
    wall,
    room,
    state,
    version,
    view,
    sentKey,
    drawing,
    openElement = null,
    answers,
}: Props & Where & { sentKey: string | null; openElement?: string | null; answers: Answered }) => (
    <>
        <Statements base={base} state={state} />
        <WhereLine wall={wall} room={room} oob />
        <StatusLine base={base} room={room.id} state={state} oob />
        <Toolbar base={base} newModel={newModel} state={state} view={view} oob />
        <Tabs base={base} state={state} view={view} oob />
        {openElement !== null && <FieldPanel base={base} model={state.model} element={openElement} oob />}
        <ViewOpeners state={state} view={view} drawing={drawing} oob />
        {diagramKey(state, view, drawing) !== sentKey && (
            <Picture
                state={state}
                version={version}
                view={view}
                drawing={drawing}
                outline={OUTLINING.has(answers)}
                oob
            />
        )}
    </>
);

/**
 * What opens the field panel in the View's drawing, if it was drawn from the Model as it is now.
 * An older drawing keeps what the page knows about it, because its aliases may have moved on.
 */
const ViewOpeners = ({ state, view, drawing, oob }: Pick<Props, "state" | "view" | "drawing"> & { oob?: boolean }) => {
    const hash = drawing.unwrapOr(null)?.hash ?? undefined;
    const current = hash !== undefined && drawingSource(state.model, view).hash === hash;
    if (!current) return oob ? null : <Openers model={state.model} aliases={{}} hash={undefined} />;
    return <Openers model={state.model} aliases={viewAliases(state.model, view)} hash={hash} oob={oob} />;
};

/** The aliases drawn in the View for the Elements the last Statement changed, every copy included. */
function outlineAliases(state: State, view: View): string[] {
    const aliases = viewAliases(state.model, view);
    return changedElements(state).flatMap((id) => aliases[id] ?? []);
}

/**
 * The `.puml` of the open View as the download route serves it: a file to save, or, for Copy .puml,
 * the same text inline, so that Download and Copy .puml share one source.
 */
export function pumlFile(state: State, view: View, inline: boolean): { text: string; headers: Record<string, string> } {
    const fileName = viewFileName(state.model.title, view);
    return {
        text: viewPuml(state, view),
        headers: contentDisposition(fileName, inline),
    };
}

/** The header that makes a browser save a text under this name, or, for a Copy button, gives it inline. */
export const contentDisposition = (fileName: string, inline: boolean) => ({
    "Content-Disposition": inline ? "inline" : `attachment; filename="${fileName}"`,
});

/**
 * What the diagram area shows, as a short key: the hint, the View's drawing by its hash and its
 * error, or “Drawing…”. The same key means the same picture, whatever the drawing's version, and a
 * response carries the diagram only when the page shows another key.
 */
export function diagramKey(state: State, view: View, drawing: Option<Drawing>): string {
    const hint = diagramHint(state.model, view);
    if (hint) return `hint-${Bun.hash(hint).toString(36)}`;
    const { hash, error } = drawing.unwrapOr({ hash: null, error: null });
    if (!hash && !error) return "drawing";
    return `${view}-${hash}${error ? `-failed-${Bun.hash(error).toString(36)}` : ""}`;
}

const isEmpty = (state: State) => state.model.elements.length === 0 && !state.model.title;

/**
 * The diagram with its diagram key: the hint in its place, “Drawing…” while there is no drawing,
 * and a drawing's error in full above the last good SVG. With `outline`, it names the aliases the
 * page script outlines, but only in a drawing of the Model as it is now, and the Statement that
 * changed them: the script outlines each Statement's changes only once.
 */
const Picture = ({
    state,
    version,
    view,
    drawing,
    outline = false,
    oob = false,
}: Omit<Props, keyof At> & { outline?: boolean; oob?: boolean }) => {
    const hint = diagramHint(state.model, view);
    const shown = drawing.unwrapOr(null);
    const current = !hint && shown?.svg && !shown.error && shown.version === version;
    const outlined = outline && current ? outlineAliases(state, view) : [];
    const lastDone = state.statements.findLast((s) => s.status === "done");
    return (
        <div
            id="picture"
            data-diagram-key={diagramKey(state, view, drawing)}
            data-hash={hint ? undefined : (shown?.hash ?? undefined)}
            data-outline={outlined.length ? outlined.join(" ") : undefined}
            data-outline-for={outlined.length ? lastDone?.id : undefined}
            hx-swap-oob={oob ? "true" : undefined}
        >
            {hint ? (
                <>
                    <p class="hint">{hint}</p>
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
 * The Statements, oldest first. They poll every second while one is queued or being processed,
 * otherwise every 5 s while the page is visible, so that each Modeler sees what the others
 * dictate, and the diagram once it is drawn; and at once after a change in the Room dialog.
 */
const Statements = ({ base, state }: { base: string; state: State }) => (
    <ol
        id="statements"
        hx-get={`${base}/statements`}
        hx-trigger={`${hasWork(state) ? "every 1s" : "every 5s [document.visibilityState === 'visible']"}, roomChanged from:body`}
        hx-swap="outerHTML"
    >
        {state.statements.map((s) => (
            <StatementItem base={base} statement={s} />
        ))}
    </ol>
);

/**
 * The history of Statements next to the diagram, or the field panel in its place. The page script
 * collapses and expands the Statements, remembers the choice in this browser, and starts them
 * collapsed on a narrow window.
 */
const SidePanel = ({ base, state, openElement }: { base: string; state: State; openElement: string | null }) => (
    <aside id="side-panel" aria-label="Statements">
        <button type="button" id="side-panel-toggle" aria-controls="side-panel" aria-expanded="true">
            Statements
        </button>
        <Statements base={base} state={state} />
        <FieldPanel base={base} model={state.model} element={openElement} />
    </aside>
);

/**
 * One line under the field about the newest Statement: queued, processing, its summary, or its
 * error with Retry and Remove. A failed Statement blocks the queue, so the first failed one is
 * shown instead, with the number of Statements waiting behind it.
 */
const StatusLine = ({
    base,
    room,
    state,
    oob = false,
}: {
    base: string;
    room: string;
    state: State;
    oob?: boolean;
}) => (
    <output id="status-line" aria-live="polite" hx-swap-oob={oob ? "true" : undefined}>
        <StatusText base={base} room={room} state={state} />
    </output>
);

const count = (n: number, what: string) => `${n} Statement${n === 1 ? "" : "s"} ${what}`;

const StatusText = ({ base, room, state }: { base: string; room: string; state: State }) => {
    const { statements } = state;
    const s = firstFailed(state) ?? statements.at(-1);
    if (!s) return <span class="muted">Dictate a first Statement into the field above.</span>;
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
                        {s.modeler}'s Statement <q>{s.text}</q> failed: <FailureText room={room} statement={s} />
                        {waiting > 0 && `. ${count(waiting, "waiting")}`}
                    </span>
                    <StatementActions base={base} id={s.id} />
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
        <button type="button" hx-post={`${base}/statements/${id}/retry`} hx-target="#statements" hx-swap="outerHTML">
            Retry
        </button>
        <button type="button" hx-post={`${base}/statements/${id}/remove`} hx-target="#statements" hx-swap="outerHTML">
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
 * The button bar, with the key of the kinds in the open View; Download gives the `.puml` of the
 * open View. New stands apart: it opens a new, empty Model on the same Wall.
 */
const Toolbar = ({ base, newModel, state, view, oob = false }: At & { state: State; view: View; oob?: boolean }) => (
    <div id="toolbar" hx-swap-oob={oob ? "true" : undefined}>
        <a href={`${base}/download?view=${view}`} download {...shortcut("download", "ctrl", "S")}>
            Download
            <Keys mod="ctrl" keyName="S" />
        </a>
        <OpensExport />
        <button type="button" data-copy-puml={`${base}/download?view=${view}&inline`}>
            Copy .puml
        </button>
        <button
            type="button"
            hx-post={`${base}/undo`}
            hx-target="#statements"
            hx-swap="outerHTML"
            disabled={!canUndo(state)}
            {...shortcut("undo", "ctrl", "Z")}
        >
            Undo
            <Keys mod="ctrl" keyName="Z" />
        </button>
        <Zoom />
        <button type="button" {...shortcut("palette", "ctrl", "K")}>
            Menu
            <Keys mod="ctrl" keyName="K" />
        </button>
        <PaletteEntries base={base} state={state} />
        <Key id="key" kinds={kindsIn(state, view)} />
        <button type="button" popovertarget="key-all">
            Key
        </button>
        <form method="post" action={newModel} class="new-model">
            <button type="submit" class="danger" data-new-model>
                New
            </button>
        </form>
    </div>
);

/**
 * Fit, 100% and the zoom level. Zooming happens in the browser only: the page script scales the
 * diagram and shows the level, which it keeps across diagram updates and in this browser.
 */
const Zoom = () => (
    <span id="zoom">
        <button type="button" data-zoom="fit">
            Fit
        </button>
        <button type="button" data-zoom="1">
            100%
        </button>
        <output id="zoom-level" aria-label="Zoom level">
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

/**
 * The palette's entries, each with the control it runs, so that it sends the same HTMX request or
 * follows the same link. They travel with the button bar, so they follow the State; an action
 * whose button is disabled is left out.
 */
const PaletteEntries = ({ base, state }: { base: string; state: State }) => (
    <ul id="palette-entries" hidden>
        {paletteEntries(base, state).map(([label, runs]) => (
            <li data-runs={runs}>{label}</li>
        ))}
    </ul>
);

function paletteEntries(base: string, state: State): [label: string, runs: string][] {
    const failed = firstFailed(state);
    const statementAction = (action: string) => `#status-line [hx-post="${base}/statements/${failed?.id}/${action}"]`;
    return [
        ["Download", '[data-shortcut="download"]'],
        ["Export…", "[data-open-export]"],
        ["Copy .puml", "[data-copy-puml]"],
        ...(canUndo(state) ? [["Undo", '[data-shortcut="undo"]'] as [string, string]] : []),
        ["New", "[data-new-model]"],
        ["Time-based View", '[data-shortcut="time"]'],
        ["Responsibility-based View", '[data-shortcut="responsibility"]'],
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

/** The two Views; the Responsibility-based View's tab counts the Components and is dimmed while there are none. */
const Tabs = ({ base, state, view, oob = false }: { base: string; state: State; view: View; oob?: boolean }) => {
    const components = state.model.elements.filter((e) => e.kind === "component").length;
    const Tab = ({ value, children, empty = false }: { value: View; children: unknown; empty?: boolean }) => (
        <a
            href={`${base}?view=${value}`}
            {...shortcut(value, "alt", value === "time" ? "1" : "2")}
            hx-get={`${base}/main?view=${value}`}
            hx-target="#main"
            hx-swap="outerHTML"
            hx-push-url={`${base}?view=${value}`}
            aria-current={value === view ? "page" : undefined}
            class={empty ? "empty" : undefined}
        >
            {children}
            <Keys mod="alt" keyName={value === "time" ? "1" : "2"} />
        </a>
    );
    return (
        <nav id="tabs" hx-swap-oob={oob ? "true" : undefined}>
            <Tab value="time">Time-based</Tab>
            <Tab value="responsibility" empty={components === 0}>
                Responsibility-based{" "}
                <span class="count" title={`${components} Component${components === 1 ? "" : "s"}`}>
                    {components}
                </span>
            </Tab>
        </nav>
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

/** The Element kinds drawn in the View: all of the Model's in the Time-based View, those of the Components' groups in the Responsibility-based View. */
function kindsIn(state: State, view: View): ElementKind[] {
    const kinds = new Set(drawnElements(state.model, view).map((e) => e.kind));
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

const StatementItem = ({ base, statement: s }: { base: string; statement: Statement }) => {
    const detail = s.status === "done" ? s.summary : s.status === "failed" ? s.error : null;
    return (
        <li class={s.status} data-statement-id={s.id}>
            <StatusIcon status={s.status} />
            <span class="text">{s.text}</span>
            <span class="modeler">{s.modeler}</span>
            {detail && <span class="detail">{detail}</span>}
            {s.status === "failed" && <StatementActions base={base} id={s.id} />}
        </li>
    );
};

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
#where { margin: 0 0 6px; font-size: .875rem; color: var(--muted); }
#where a { color: var(--accent); text-decoration: none; }
#where a:hover { text-decoration: underline; }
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
[data-copy-puml].copied, [data-copy-blueprint].copied { color: var(--accent); }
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
#tabs .count { font-size: .75rem; font-weight: normal; padding: 0 6px; border-radius: 8px; border: 1px solid var(--line); }
#diagram { flex: 1; min-width: 0; overflow: auto; border: 1px solid var(--line); border-top: none; border-radius: 0 0 6px 6px; }
#diagram svg { display: block; max-width: none; }
#diagram g.outlined, #diagram g.open { filter: drop-shadow(0 0 2px var(--accent)) drop-shadow(0 0 2px var(--accent)) drop-shadow(0 0 8px var(--accent)); }
#diagram .hint, #diagram .error, #diagram .drawing { padding: 24px 24px 0; color: var(--muted); }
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
#statements .modeler { grid-column: 2; font-size: .75rem; color: var(--muted); }
#statements .detail { grid-column: 2; font-size: .875rem; color: var(--muted); }
#statements .actions { grid-column: 2; }
kbd { margin-left: 6px; font: inherit; font-size: .75rem; color: var(--muted); }
html:not(.mac) kbd .mac, html.mac kbd .pc { display: none; }
.spin { transform-origin: 8px 8px; animation: spin 1s linear infinite; }
@keyframes spin { to { transform: rotate(360deg); } }
`;
