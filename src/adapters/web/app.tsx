// The web adapter (SPEC §5.1, §6): routes and HTTP only. Handlers call the application services;
// the markup comes from `page.tsx` and `wall.tsx`.

import { type Context, Hono } from "hono";
// Imported as text so that `bun run build` puts it into the bundle.
import HTMX from "htmx.org/dist/htmx.min.js" with { type: "text" };
import type { AsyncResult } from "ts-results-es";
import type { ModelError, ModelService } from "../../application/model-service";
import type { RoomService } from "../../application/room-service";
import type { ModelRef, NotFound, StoredModel } from "../../domain/repositories";
import { isRoomId } from "../../domain/room";
import type { View } from "../../domain/views";
import { type Answered, type At, Fragment, Main, Page, pumlFile, viewOf as viewOfUrls } from "./page";
import SCRIPT from "./page.client.js" with { type: "text" };
import { ErrorPage, Landing } from "./wall";

export interface WebDeps {
    models: ModelService;
    rooms: RoomService;
}

/** Until the Modeler-names slice, every Statement is dictated by this Modeler. */
const UNKNOWN_MODELER = "Unknown";

const BROKEN =
    "Dictastorm can't reach its database right now. Your last action may not have been saved; try again in a moment.";
const TRY_AGAIN = "Someone changed this Model at the same moment. Please try again.";

const notFound = (c: Context) => c.text("Not found", 404);

/** Answers a lookup that failed. A switch, so that a new kind of error must be answered here too. */
function notFoundFor(c: Context, error: NotFound) {
    switch (error.kind) {
        case "notFound":
            return notFound(c);
        default:
            // A single kind narrows only `kind`, not the error.
            return error.kind satisfies never;
    }
}

/** A Model or Wall number as it appears in a URL: a positive integer, without leading zeros. */
function number(param: string | undefined): number | null {
    return param && /^[1-9][0-9]{0,8}$/.test(param) ? Number(param) : null;
}

/** Answers into the status line, in place of the Statements the request asked for. */
const intoStatusLine = (c: Context, status: 409 | 500, text: string) =>
    c.html(<span class="error">{text}</span>, status, { "HX-Retarget": "#status-line", "HX-Reswap": "innerHTML" });

const viewOf = (c: Context): View => viewOfUrls(c.req.url, c.req.header("HX-Current-URL") ?? null);

type ModelEnv = { Variables: { stored: StoredModel; ref: ModelRef; at: At } };

/** A View's SVG file name in its URL. */
const SVG_FILES = new Map<string, View>([
    ["time.svg", "time"],
    ["responsibility.svg", "responsibility"],
]);

export function webApp({ models, rooms }: WebDeps) {
    /** The open View's stored drawing, if there is one yet. Pages never call PlantUML (ADR 0009). */
    async function drawingOf(ref: ModelRef, view: View) {
        return (await models.drawing(ref, view)).unwrap();
    }

    /**
     * The Statements and what goes with them, after the request has changed the Model. The
     * diagram is sent only if the page shows another one.
     */
    async function fragment(c: Context<ModelEnv>, stored: StoredModel, answers: Answered) {
        const view = viewOf(c);
        const sentKey = c.req.header("Diagram-Key") ?? null;
        const drawing = await drawingOf(c.var.ref, view);
        return c.html(
            <Fragment
                {...c.var.at}
                state={stored.state}
                version={stored.version}
                view={view}
                sentKey={sentKey}
                drawing={drawing}
                answers={answers}
            />,
        );
    }

    /** Answers a change: the fragment, a 404, or the request to try again. */
    async function changed(c: Context<ModelEnv>, change: AsyncResult<StoredModel, ModelError>, answers: Answered) {
        const result = await change;
        if (result.isOk()) return fragment(c, result.value, answers);
        switch (result.error.kind) {
            case "notFound":
                return notFound(c);
            case "versionConflict":
                return intoStatusLine(c, 409, TRY_AGAIN);
            default:
                return result.error satisfies never;
        }
    }

    const model = new Hono<ModelEnv>()
        // One lookup for every route under a Model: anything unknown gets the same 404.
        .use(async (c, next) => {
            const room = c.req.param("room") ?? "";
            const num = number(c.req.param("model"));
            if (!isRoomId(room) || num === null) return notFound(c);
            const ref = { room, model: num };
            const found = await models.read(ref);
            if (found.isErr()) return notFoundFor(c, found.error);
            c.set("ref", ref);
            c.set("stored", found.value);
            c.set("at", {
                base: `/rooms/${room}/models/${num}`,
                newModel: `/rooms/${room}/walls/${found.value.wall}/models`,
            });
            await next();
        })
        .get("/", async (c) => {
            const view = viewOf(c);
            const { stored, at, ref } = c.var;
            const drawing = await drawingOf(ref, view);
            return c.html(<Page {...at} state={stored.state} version={stored.version} view={view} drawing={drawing} />);
        })
        .get("/main", async (c) => {
            const view = viewOf(c);
            const { stored, at, ref } = c.var;
            const drawing = await drawingOf(ref, view);
            return c.html(
                <Main
                    {...at}
                    state={stored.state}
                    version={stored.version}
                    view={view}
                    drawing={drawing}
                    withToolbar
                />,
            );
        })
        // The stored SVG; its URL carries the drawing's version, so it may be cached for good.
        .get("/views/:file", async (c) => {
            const view = SVG_FILES.get(c.req.param("file"));
            if (!view) return notFound(c);
            const drawing = (await drawingOf(c.var.ref, view)).unwrapOr(null);
            if (!drawing?.svg) return notFound(c);
            const current = c.req.query("v") === String(drawing.version);
            return c.body(drawing.svg, 200, {
                "Content-Type": "image/svg+xml; charset=utf-8",
                "Cache-Control": current ? "private, max-age=31536000, immutable" : "no-cache",
            });
        })
        .get("/statements", (c) => fragment(c, c.var.stored, "polling"))
        .post("/statements", async (c) => {
            const text = (await c.req.formData()).get("text");
            if (typeof text !== "string") return fragment(c, c.var.stored, "statement");
            return changed(c, models.dictate(c.var.ref, text, UNKNOWN_MODELER), "statement");
        })
        .post("/statements/:id/retry", (c) => changed(c, models.retry(c.var.ref, c.req.param("id")), "retry"))
        .post("/statements/:id/remove", (c) => changed(c, models.remove(c.var.ref, c.req.param("id")), "remove"))
        .post("/undo", (c) => changed(c, models.undo(c.var.ref), "undo"))
        .get("/download", (c) => {
            // `?inline` serves the same text for Copy .puml.
            const { text, headers } = pumlFile(c.var.stored.state, viewOf(c), c.req.query("inline") !== undefined);
            return c.text(text, 200, headers);
        });

    const room = new Hono<{ Variables: { room: string } }>()
        // One lookup for every route under a Room's Walls (a Model's routes have their own): anything
        // unknown gets the same 404.
        .use("/walls/*", async (c, next) => {
            const id = c.req.param("room") ?? "";
            if (!isRoomId(id)) return notFound(c);
            const found = await rooms.read(id);
            if (found.isErr()) return notFoundFor(c, found.error);
            c.set("room", id);
            await next();
        })
        // New: hangs a new, empty Model on the Wall and sends the browser to it.
        .post("/walls/:wall/models", async (c) => {
            const wall = number(c.req.param("wall"));
            if (wall === null) return notFound(c);
            const created = await rooms.newModel(c.var.room, wall);
            if (created.isErr()) return notFoundFor(c, created.error);
            return c.redirect(`/rooms/${c.var.room}/models/${created.value.model}`, 303);
        });

    return new Hono()
        .get("/", (c) => c.html(<Landing />))
        .post("/rooms", async (c) => {
            const name = (await c.req.formData()).get("name");
            const created = await rooms.create(typeof name === "string" ? name : "");
            if (created.isErr()) {
                switch (created.error.kind) {
                    case "invalidRoomName":
                        return c.html(
                            <Landing name={typeof name === "string" ? name : ""} problem={created.error.reason} />,
                            400,
                        );
                    default:
                        return created.error.kind satisfies never;
                }
            }
            // For now straight to Model 1; the Wall comes with a later slice.
            return c.redirect(`/rooms/${created.value.room}/models/${created.value.model}`, 303);
        })
        .get("/page.js", (c) => c.body(SCRIPT, 200, { "Content-Type": "text/javascript" }))
        .get("/htmx.min.js", (c) => c.body(HTMX, 200, { "Content-Type": "text/javascript" }))
        .route("/rooms/:room/models/:model", model)
        .route("/rooms/:room", room)
        .notFound(notFound)
        .onError((err, c) => {
            // Bugs and broken infrastructure (ADR 0010). htmx 4 swaps a 5xx response like any other.
            console.error(`${c.req.method} ${c.req.path} failed:`, err);
            if (c.req.header("HX-Request")) return intoStatusLine(c, 500, BROKEN);
            return c.html(<ErrorPage message={BROKEN} />, 500);
        });
}
