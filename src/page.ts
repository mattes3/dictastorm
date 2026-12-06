// The page and its HTMX fragments, as HTML strings (SPEC §6). All functions here are pure:
// the server does the I/O (State, PlantUML) and passes the results in.

import { KIND_COLORS, SHAPE } from "./generator";
import type { ElementKind } from "./model";
import { componentGroups } from "./responsibility";
import { canUndo, hasWork, type State, type Statement } from "./state";

/** The Time-based View (the whole Model along the time line) or the Responsibility-based View (per Component). */
export type View = "time" | "responsibility";

/** The open View's diagram as the PlantUML server returned it, or why rendering failed. */
export type Rendered = { svg: string } | { error: string };

const esc = (s: string) =>
    s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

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

/** The whole page. `rendered` is the open View's diagram, or null when `diagramHint` gives a hint. */
export function pageHtml(state: State, view: View, rendered: Rendered | null): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Dictastorm</title>
<script src="/htmx.min.js"></script>
<style>${STYLE}</style>
</head>
<body>
<header>
  <form hx-post="/statements" hx-target="#main" hx-swap="outerHTML" hx-on::before-request="this.reset()">
    <input id="statement" name="text" autocomplete="off" autofocus
      placeholder="Dictate a Statement and press Enter, e.g. “the customer books a ticket”">
  </form>
  ${toolbar(state, view, false)}
  ${KEY}
</header>
${mainHtml(state, view, rendered, false)}
</body>
</html>`;
}

/**
 * The main area: tabs, diagram and Statements. With `withToolbar`, the button bar follows
 * out of band, so that a fragment response also updates Undo and Download.
 */
export function mainHtml(state: State, view: View, rendered: Rendered | null, withToolbar: boolean): string {
    const polling = hasWork(state) ? ' hx-get="/main" hx-trigger="every 1s" hx-swap="outerHTML"' : "";
    return `<main id="main"${polling}>
  ${tabs(view)}
  <div id="diagram">${diagram(state, view, rendered)}</div>
  <ol id="statements">${state.statements.map(statementItem).join("")}</ol>
</main>${withToolbar ? toolbar(state, view, true) : ""}`;
}

function diagram(state: State, view: View, rendered: Rendered | null): string {
    const hint = diagramHint(state, view);
    if (hint) return `<p class="hint">${hint}</p>`;
    if (!rendered) return "";
    return "svg" in rendered ? rendered.svg : `<p class="error">${esc(rendered.error)}</p>`;
}

const STYLE = `
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; color: #222; background: #fafafa; }
header { position: sticky; top: 0; z-index: 1; background: #fafafa; padding: 12px 16px 8px; border-bottom: 1px solid #ddd; }
#statement { width: 100%; font-size: 1.25rem; padding: 10px 12px; border: 2px solid #A7C7E7; border-radius: 6px; }
#statement:focus { outline: none; border-color: #5B8DB8; }
#toolbar { display: flex; gap: 8px; margin-top: 8px; }
#toolbar a, #toolbar button { font: inherit; font-size: .9rem; padding: 3px 12px; border: 1px solid #bbb; border-radius: 4px; background: #fff; color: #222; text-decoration: none; cursor: pointer; }
#toolbar button:disabled { color: #aaa; cursor: default; }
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

const PERSON_ICON = `<svg viewBox="0 0 8 8" aria-hidden="true"><circle cx="4" cy="2" r="2"/><path d="M0 8c0-2.2 1.8-3.5 4-3.5S8 5.8 8 8z"/></svg>`;

/** The key of symbols above the Model: each kind's color and shape, wide or square as drawn. */
const KEY = `<ul id="key" aria-label="Key">${KEY_ENTRIES.map(([kind, name]) => {
    const [, color] = KIND_COLORS[kind];
    const wide = SHAPE[kind].width > SHAPE.command.width;
    const border = kind === "hot_spot" ? "border-color:#A0105F;" : "";
    return `<li><span class="sticky" style="width:${wide ? 36 : 18}px;background:${color};${border}">${kind === "actor" ? PERSON_ICON : ""}</span>${name}</li>`;
}).join("")}</ul>`;

/** The button bar; Download gives the `.puml` of the open tab. */
function toolbar(state: State, view: View, oob: boolean): string {
    return `<div id="toolbar"${oob ? ' hx-swap-oob="true"' : ""}>
    <a href="/download?view=${view}" download>Download</a>
    <button hx-post="/undo" hx-target="#main" hx-swap="outerHTML"${canUndo(state) ? "" : " disabled"}>Undo</button>
    <button hx-post="/new" hx-target="#main" hx-swap="outerHTML"
      hx-confirm="Clear the Model and all Statements?">New</button>
  </div>`;
}

function tabs(view: View): string {
    const tab = (v: View, name: string) =>
        `<a href="/?view=${v}" hx-get="/main?view=${v}" hx-target="#main" hx-swap="outerHTML" hx-push-url="/?view=${v}"${
            v === view ? ' aria-current="page"' : ""
        }>${name}</a>`;
    return `<nav id="tabs">${tab("time", "Time-based")}${tab("responsibility", "Responsibility-based")}</nav>`;
}

const STATUS_TEXT: Record<Statement["status"], string> = {
    pending: "queued",
    processing: "processing…",
    done: "done",
    failed: "failed",
};

function statementItem(s: Statement): string {
    const detail = s.status === "done" ? s.summary : s.status === "failed" ? s.error : null;
    const actions =
        s.status === "failed"
            ? `<div class="actions">
          <button hx-post="/statements/${s.id}/retry" hx-target="#main" hx-swap="outerHTML">Retry</button>
          <button hx-post="/statements/${s.id}/remove" hx-target="#main" hx-swap="outerHTML">Remove</button>
        </div>`
            : "";
    return `<li class="${s.status}">
    <span class="status">${STATUS_TEXT[s.status]}</span>
    <span class="text">${esc(s.text)}</span>
    ${detail ? `<span class="detail">${esc(detail)}</span>` : ""}
    ${actions}
  </li>`;
}
