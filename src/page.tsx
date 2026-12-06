// The page and its HTMX fragments, as Hono JSX components (SPEC §6). Everything here is pure:
// the server does the I/O (State, PlantUML) and passes the results in.

import { raw } from "hono/html";
import { generatePuml, generateResponsibilityPuml, KIND_COLORS, SHAPE } from "./generator";
import type { ElementKind } from "./model";
import { componentGroups } from "./responsibility";
import { canUndo, hasWork, processedStatements, type State, type Statement } from "./state";

/** The Time-based View (the whole Model along the time line) or the Responsibility-based View (per Component). */
export type View = "time" | "responsibility";

/** The open View's diagram as the PlantUML server returned it, or why rendering failed. */
export type Rendered = { svg: string } | { error: string };

/** What the page and the main area are drawn from; `rendered` is null when `diagramHint` gives a hint. */
interface Props {
    state: State;
    view: View;
    rendered: Rendered | null;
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

/** The hint the diagram area shows instead of a diagram, or null when there is a diagram to render. */
export function diagramHint(state: State, view: View): string | null {
    // Checked before the empty Model, so that this tab always says what it needs.
    if (view === "responsibility" && !componentGroups(state.model).length) return RESPONSIBILITY_EMPTY;
    if (state.model.elements.length === 0 && !state.model.title) return MODEL_EMPTY;
    return null;
}

/**
 * Clears the field once htmx has read the Statement from it. JSX can't spell `::` in an
 * attribute name, so the attribute comes in as an object key.
 */
const CLEAR_AFTER_SENDING = { "hx-on::before:request": "this.reset()" };

/** The whole page. */
export const Page = ({ state, view, rendered }: Props) => (
    <>
        {raw("<!DOCTYPE html>")}
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                <title>Dictastorm</title>
                <script src="/htmx.min.js"></script>
                <script src="/page.js" defer></script>
                <style>{raw(STYLE)}</style>
            </head>
            <body>
                <header>
                    <form hx-post="/statements" hx-target="#statements" hx-swap="outerHTML" {...CLEAR_AFTER_SENDING}>
                        <input
                            id="statement"
                            name="text"
                            autocomplete="off"
                            autofocus
                            placeholder="Dictate a Statement and press Enter, e.g. “the customer books a ticket”"
                        />
                    </form>
                    <Toolbar state={state} view={view} />
                    <Notice />
                    <Key />
                </header>
                <Main state={state} view={view} rendered={rendered} />
            </body>
        </html>
    </>
);

/**
 * The main area: tabs, diagram and Statements, as the page loads and as switching Views
 * replaces it (which starts the diagram at its top-left corner). With `withToolbar`, the
 * button bar and the message line follow out of band, so that Download gives the open View.
 */
export const Main = ({ state, view, rendered, withToolbar = false }: Props & { withToolbar?: boolean }) => (
    <>
        <main id="main">
            <Tabs view={view} />
            <div id="diagram">
                <Picture state={state} view={view} rendered={rendered} />
            </div>
            <Statements state={state} />
        </main>
        {withToolbar && <Toolbar state={state} view={view} oob />}
        {withToolbar && <Notice oob />}
    </>
);

/**
 * The response to a Statement, polling, Retry, Remove, Undo and New: the Statements, and out of
 * band the button bar, the message line ("Model cleared" when `cleared`) and, only if the page
 * shows another diagram than `sentKey`, the diagram. The diagram area itself stays, and with it
 * its scroll position.
 */
export const Fragment = ({
    state,
    view,
    sentKey,
    rendered,
    cleared = false,
}: Props & { sentKey: string | null; cleared?: boolean }) => (
    <>
        <Statements state={state} />
        <Toolbar state={state} view={view} oob />
        <Notice cleared={cleared} oob />
        {diagramKey(state, view) !== sentKey && <Picture state={state} view={view} rendered={rendered} oob />}
    </>
);

/** The `.puml` of the View: what is rendered and downloaded. */
export function viewPuml(state: State, view: View): string {
    return pumlOf(state, view, processedStatements(state));
}

const pumlOf = (state: State, view: View, statements: string[]) =>
    view === "responsibility"
        ? generateResponsibilityPuml(state.model, statements)
        : generatePuml(state.model, statements);

/**
 * A short hash of what the diagram area shows: the hint, or the View's `.puml` without the
 * Statements, which it carries only as comments. The generator is deterministic, so the same key
 * means the same picture, and the server renders only when the page shows another key.
 */
export function diagramKey(state: State, view: View): string {
    return Bun.hash(diagramHint(state, view) ?? pumlOf(state, view, [])).toString(36);
}

/** The diagram, or the hint in its place, with its diagram key; left empty when rendering failed. */
const Picture = ({ state, view, rendered, oob = false }: Props & { oob?: boolean }) => {
    const hint = diagramHint(state, view);
    const failed = !hint && rendered !== null && "error" in rendered;
    return (
        <div
            id="picture"
            data-diagram-key={failed ? "" : diagramKey(state, view)}
            hx-swap-oob={oob ? "true" : undefined}
        >
            {hint ? (
                <p class="hint">{hint}</p>
            ) : rendered === null ? null : "svg" in rendered ? (
                raw(rendered.svg)
            ) : (
                <p class="error">{rendered.error}</p>
            )}
        </div>
    );
};

/** The Statements, oldest first; polling while one is queued or being processed. */
const Statements = ({ state }: { state: State }) => {
    const polling = hasWork(state) ? { "hx-get": "/statements", "hx-trigger": "every 1s", "hx-swap": "outerHTML" } : {};
    return (
        <ol id="statements" {...polling}>
            {state.statements.map((s) => (
                <StatementItem statement={s} />
            ))}
        </ol>
    );
};

/** The button bar; Download gives the `.puml` of the open tab. */
const Toolbar = ({ state, view, oob = false }: { state: State; view: View; oob?: boolean }) => (
    <div id="toolbar" hx-swap-oob={oob ? "true" : undefined}>
        <a href={`/download?view=${view}`} download>
            Download
        </a>
        <button type="button" hx-post="/undo" hx-target="#statements" hx-swap="outerHTML" disabled={!canUndo(state)}>
            Undo
        </button>
        <button type="button" hx-post="/new" hx-target="#statements" hx-swap="outerHTML">
            New
        </button>
    </div>
);

/** A short message under the button bar; after New, "Model cleared" with Undo, fading out after a few seconds. */
const Notice = ({ cleared = false, oob = false }: { cleared?: boolean; oob?: boolean }) => (
    <div id="notice" role="status" hx-swap-oob={oob ? "true" : undefined}>
        {cleared && (
            <p class="cleared">
                Model cleared
                <button type="button" hx-post="/undo" hx-target="#statements" hx-swap="outerHTML">
                    Undo
                </button>
            </p>
        )}
    </div>
);

const Tabs = ({ view }: { view: View }) => {
    const Tab = ({ value, name }: { value: View; name: string }) => (
        <a
            href={`/?view=${value}`}
            hx-get={`/main?view=${value}`}
            hx-target="#main"
            hx-swap="outerHTML"
            hx-push-url={`/?view=${value}`}
            aria-current={value === view ? "page" : undefined}
        >
            {name}
        </a>
    );
    return (
        <nav id="tabs">
            <Tab value="time" name="Time-based" />
            <Tab value="responsibility" name="Responsibility-based" />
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

const PersonIcon = () => (
    <svg viewBox="0 0 8 8" aria-hidden="true">
        <circle cx="4" cy="2" r="2" />
        <path d="M0 8c0-2.2 1.8-3.5 4-3.5S8 5.8 8 8z" />
    </svg>
);

/** The key of symbols above the Model: each kind's color and shape, wide or square as drawn. */
const Key = () => (
    <ul id="key" aria-label="Key">
        {KEY_ENTRIES.map(([kind, name]) => {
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

const STATUS_TEXT: Record<Statement["status"], string> = {
    pending: "queued",
    processing: "processing…",
    done: "done",
    failed: "failed",
};

const StatementItem = ({ statement: s }: { statement: Statement }) => {
    const detail = s.status === "done" ? s.summary : s.status === "failed" ? s.error : null;
    return (
        <li class={s.status}>
            <span class="status">{STATUS_TEXT[s.status]}</span>
            <span class="text">{s.text}</span>
            {detail && <span class="detail">{detail}</span>}
            {s.status === "failed" && (
                <div class="actions">
                    <button
                        type="button"
                        hx-post={`/statements/${s.id}/retry`}
                        hx-target="#statements"
                        hx-swap="outerHTML"
                    >
                        Retry
                    </button>
                    <button
                        type="button"
                        hx-post={`/statements/${s.id}/remove`}
                        hx-target="#statements"
                        hx-swap="outerHTML"
                    >
                        Remove
                    </button>
                </div>
            )}
        </li>
    );
};

const STYLE = `
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; color: #222; background: #fafafa; }
header { position: sticky; top: 0; z-index: 1; background: #fafafa; padding: 12px 16px 8px; border-bottom: 1px solid #ddd; }
#statement { width: 100%; font-size: 1.25rem; padding: 10px 12px; border: 2px solid #A7C7E7; border-radius: 6px; }
#statement:focus { outline: none; border-color: #5B8DB8; }
#toolbar { display: flex; gap: 8px; margin-top: 8px; }
#toolbar a, #toolbar button { font: inherit; font-size: .9rem; padding: 3px 12px; border: 1px solid #bbb; border-radius: 4px; background: #fff; color: #222; text-decoration: none; cursor: pointer; }
#toolbar button:disabled { color: #aaa; cursor: default; }
#notice .cleared { display: inline-flex; align-items: center; gap: 8px; margin: 8px 0 0; font-size: .9rem; animation: vanish .3s ease-in 6s forwards; }
@keyframes vanish { to { opacity: 0; visibility: hidden; } }
#key { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 8px; font-size: .8rem; color: #444; list-style: none; padding: 0; }
#key li { display: flex; align-items: center; gap: 6px; }
#key .sticky { display: inline-flex; align-items: center; justify-content: center; height: 18px; border: 1px solid #666; }
#key .sticky svg { width: 12px; height: 12px; }
#tabs { display: flex; gap: 4px; margin: 10px 16px 0; border-bottom: 1px solid #ddd; }
#tabs a { padding: 5px 14px; border: 1px solid #ddd; border-bottom: none; border-radius: 6px 6px 0 0; background: #f0f0f0; color: #444; text-decoration: none; font-size: .9rem; margin-bottom: -1px; }
#tabs a[aria-current] { background: #fff; color: #222; font-weight: 600; }
#diagram { margin: 0 16px 12px; overflow: auto; max-height: calc(100vh - 200px); background: #fff; border: 1px solid #ddd; border-radius: 6px; }
#diagram svg { display: block; max-width: none; }
#diagram .hint, #diagram .error { padding: 24px; color: #777; }
#diagram .error { color: #b00020; }
#statements { margin: 0 16px 24px; padding: 0; list-style: none; }
#statements li { padding: 8px 10px; border-bottom: 1px solid #e5e5e5; display: grid; grid-template-columns: 6.5rem 1fr; gap: 2px 10px; }
#statements .status { font-size: .8rem; text-transform: uppercase; letter-spacing: .03em; color: #666; }
#statements .failed .status { color: #b00020; font-weight: bold; }
#statements .pending .status, #statements .processing .status { color: #5B8DB8; }
#statements .detail { grid-column: 2; font-size: .9rem; color: #555; }
#statements .failed .detail { color: #b00020; }
#statements .actions { grid-column: 2; display: flex; gap: 6px; }
#statements .actions button { font-size: .85rem; }
`;
