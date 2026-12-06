// Serves the page and its HTMX fragments (SPEC §5.1, §6).

// Imported as text so that `bun run build` puts it into the bundle.
import HTMX from "htmx.org/dist/htmx.min.js" with { type: "text" };
import * as app from "./app";
import { KIND_COLORS, pumlFileName, SHAPE } from "./generator";
import type { ElementKind } from "./model";
import { renderSvg } from "./plantuml";
import { componentGroups } from "./responsibility";
import { canUndo, hasWork, type Statement } from "./state";

const PORT = Number(process.env.PORT || 3000);

const esc = (s: string) =>
    s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const html = (body: string) => new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8" } });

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

function page(view: View, main: string): string {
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
  ${toolbar(view, false)}
  ${KEY}
</header>
${main}
</body>
</html>`;
}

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
function toolbar(view: View, oob: boolean): string {
    const state = app.getState();
    return `<div id="toolbar"${oob ? ' hx-swap-oob="true"' : ""}>
    <a href="/download?view=${view}" download>Download</a>
    <button hx-post="/undo" hx-target="#main" hx-swap="outerHTML"${canUndo(state) ? "" : " disabled"}>Undo</button>
    <button hx-post="/new" hx-target="#main" hx-swap="outerHTML"
      hx-confirm="Clear the Model and all Statements?">New</button>
  </div>`;
}

/** The Time-based View (the whole Model along the time line) or the Responsibility-based View (per Component). */
type View = "time" | "responsibility";

/**
 * The tab shown: from the request's own URL, else, for an HTMX request (a Statement,
 * polling, Undo), from the page it was sent from, so that the open tab stays open.
 */
function viewOf(req: Request): View {
    for (const url of [req.url, req.headers.get("HX-Current-URL")]) {
        const view = url ? URL.parse(url, "http://localhost")?.searchParams.get("view") : null;
        if (view === "time" || view === "responsibility") return view;
    }
    return "time";
}

function tabs(view: View): string {
    const tab = (v: View, name: string) =>
        `<a href="/?view=${v}" hx-get="/main?view=${v}" hx-target="#main" hx-swap="outerHTML" hx-push-url="/?view=${v}"${
            v === view ? ' aria-current="page"' : ""
        }>${name}</a>`;
    return `<nav id="tabs">${tab("time", "Time-based")}${tab("responsibility", "Responsibility-based")}</nav>`;
}

async function main(view: View, withToolbar: boolean): Promise<string> {
    const state = app.getState();
    const polling = hasWork(state) ? ' hx-get="/main" hx-trigger="every 1s" hx-swap="outerHTML"' : "";
    return `<main id="main"${polling}>
  ${tabs(view)}
  <div id="diagram">${await diagram(view)}</div>
  <ol id="statements">${state.statements.map(statementItem).join("")}</ol>
</main>${withToolbar ? toolbar(view, true) : ""}`;
}

const RESPONSIBILITY_EMPTY =
    "The Time-based View has no Components yet. Add Components there first, e.g. by dictating “the shopping cart is an aggregate”.";

async function diagram(view: View): Promise<string> {
    const state = app.getState();
    // Checked before the empty Model, so that this tab always says what it needs.
    if (view === "responsibility" && !componentGroups(state.model).length) {
        return `<p class="hint">${RESPONSIBILITY_EMPTY}</p>`;
    }
    if (state.model.elements.length === 0 && !state.model.title) {
        return `<p class="hint">The Model is empty. Dictate a first Statement.</p>`;
    }
    try {
        return await renderSvg(view === "responsibility" ? app.currentResponsibilityPuml() : app.currentPuml());
    } catch (e) {
        return `<p class="error">${esc(e instanceof Error ? e.message : String(e))}</p>`;
    }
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

const fragment = async (req: Request) => html(await main(viewOf(req), true));

Bun.serve({
    port: PORT,
    hostname: process.env.HOST || "127.0.0.1",
    idleTimeout: 60,
    routes: {
        "/": async (req) => {
            const view = viewOf(req);
            return html(page(view, await main(view, false)));
        },
        "/main": (req) => fragment(req),
        "/htmx.min.js": () => new Response(HTMX, { headers: { "Content-Type": "text/javascript" } }),
        "/statements": {
            POST: async (req) => {
                const text = (await req.formData()).get("text");
                if (typeof text === "string") app.submitStatement(text);
                return fragment(req);
            },
        },
        "/statements/:id/retry": {
            POST: (req) => {
                app.retryStatement(req.params.id);
                return fragment(req);
            },
        },
        "/statements/:id/remove": {
            POST: (req) => {
                app.removeStatement(req.params.id);
                return fragment(req);
            },
        },
        "/undo": {
            POST: (req) => {
                app.undoLast();
                return fragment(req);
            },
        },
        "/new": {
            POST: (req) => {
                app.startNew();
                return fragment(req);
            },
        },
        "/download": (req) => {
            const byResponsibility = viewOf(req) === "responsibility";
            const title = app.getState().model.title;
            return new Response(byResponsibility ? app.currentResponsibilityPuml() : app.currentPuml(), {
                headers: {
                    "Content-Type": "text/plain; charset=utf-8",
                    "Content-Disposition": `attachment; filename="${pumlFileName(title, byResponsibility ? "responsibility" : undefined)}"`,
                },
            });
        },
    },
    fetch: () => new Response("Not found", { status: 404 }),
});

console.log(`Dictastorm on http://localhost:${PORT}`);
