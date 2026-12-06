// Serves the page and its HTMX fragments (SPEC §5.1, §6): routes and I/O only; the markup comes from `page.tsx`.

import { type Context, Hono } from "hono";
// Imported as text so that `bun run build` puts it into the bundle.
import HTMX from "htmx.org/dist/htmx.min.js" with { type: "text" };
import * as app from "./app";
import { pumlFileName } from "./generator";
import {
    diagramHint,
    diagramKey,
    Fragment,
    Main,
    Page,
    type Rendered,
    type View,
    viewOf as viewOfUrls,
    viewPuml,
} from "./page";
import SCRIPT from "./page.client.js" with { type: "text" };
import { renderSvg } from "./plantuml";
import type { State } from "./state";

const PORT = Number(process.env.PORT || 3000);

const viewOf = (c: Context): View => viewOfUrls(c.req.url, c.req.header("HX-Current-URL") ?? null);

/** Renders the open View's diagram, unless the page shows a hint instead. */
async function render(state: State, view: View): Promise<Rendered | null> {
    if (diagramHint(state, view)) return null;
    try {
        return { svg: await renderSvg(viewPuml(state, view)) };
    } catch (e) {
        return { error: e instanceof Error ? e.message : String(e) };
    }
}

/**
 * The Statements and what goes with them, after the request has changed the State. The diagram
 * is rendered and sent only if the page shows another one. `outline` asks for the outline of what
 * the last Statement changed: a new diagram after polling, a Statement, Retry or Remove can only
 * come from a processed Statement, one after Undo or New cannot.
 */
async function fragment(c: Context, { cleared = false, outline = false } = {}) {
    const state = app.getState();
    const view = viewOf(c);
    const sentKey = c.req.header("Diagram-Key") ?? null;
    const rendered = diagramKey(state, view) === sentKey ? null : await render(state, view);
    return c.html(
        <Fragment
            state={state}
            view={view}
            sentKey={sentKey}
            rendered={rendered}
            cleared={cleared}
            outline={outline}
        />,
    );
}

const routes = new Hono()
    .get("/", async (c) => {
        const state = app.getState();
        const view = viewOf(c);
        return c.html(<Page state={state} view={view} rendered={await render(state, view)} />);
    })
    .get("/main", async (c) => {
        const state = app.getState();
        const view = viewOf(c);
        return c.html(<Main state={state} view={view} rendered={await render(state, view)} withToolbar />);
    })
    .get("/statements", (c) => fragment(c, { outline: true }))
    .get("/page.js", (c) => c.body(SCRIPT, 200, { "Content-Type": "text/javascript" }))
    .get("/htmx.min.js", (c) => c.body(HTMX, 200, { "Content-Type": "text/javascript" }))
    .post("/statements", async (c) => {
        const text = (await c.req.formData()).get("text");
        if (typeof text === "string") app.submitStatement(text);
        return fragment(c, { outline: true });
    })
    .post("/statements/:id/retry", (c) => {
        app.retryStatement(c.req.param("id"));
        return fragment(c, { outline: true });
    })
    .post("/statements/:id/remove", (c) => {
        app.removeStatement(c.req.param("id"));
        return fragment(c, { outline: true });
    })
    .post("/undo", (c) => {
        app.undoLast();
        return fragment(c);
    })
    .post("/new", (c) => {
        app.startNew();
        return fragment(c, { cleared: true });
    })
    .get("/download", (c) => {
        const view = viewOf(c);
        const state = app.getState();
        const fileName = pumlFileName(state.model.title, view === "responsibility" ? view : undefined);
        return c.text(viewPuml(state, view), 200, {
            "Content-Disposition": `attachment; filename="${fileName}"`,
        });
    })
    .notFound((c) => c.text("Not found", 404));

Bun.serve({
    port: PORT,
    hostname: process.env.HOST || "127.0.0.1",
    idleTimeout: 60,
    fetch: routes.fetch,
});

console.log(`Dictastorm on http://localhost:${PORT}`);
