// Serves the page and its HTMX fragments (SPEC §5.1, §6): routes and I/O only; the HTML comes from `page.ts`.

// Imported as text so that `bun run build` puts it into the bundle.
import HTMX from "htmx.org/dist/htmx.min.js" with { type: "text" };
import * as app from "./app";
import { pumlFileName } from "./generator";
import { diagramHint, mainHtml, pageHtml, type Rendered, type View, viewOf as viewOfUrls } from "./page";
import { renderSvg } from "./plantuml";
import type { State } from "./state";

const PORT = Number(process.env.PORT || 3000);

const html = (body: string) => new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8" } });

const viewOf = (req: Request): View => viewOfUrls(req.url, req.headers.get("HX-Current-URL"));

/** Renders the open View's diagram, unless the page shows a hint instead. */
async function render(state: State, view: View): Promise<Rendered | null> {
    if (diagramHint(state, view)) return null;
    try {
        return {
            svg: await renderSvg(view === "responsibility" ? app.currentResponsibilityPuml() : app.currentPuml()),
        };
    } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
    }
}

async function fragment(req: Request): Promise<Response> {
    const state = app.getState();
    const view = viewOf(req);
    return html(mainHtml(state, view, await render(state, view), true));
}

Bun.serve({
    port: PORT,
    hostname: process.env.HOST || "127.0.0.1",
    idleTimeout: 60,
    routes: {
        "/": async (req) => {
            const state = app.getState();
            const view = viewOf(req);
            return html(pageHtml(state, view, await render(state, view)));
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
