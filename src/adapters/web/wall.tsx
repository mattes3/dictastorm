// The landing page, where a Modeler starts a Room; a Wall, where a Room's Models hang side by
// side; and the plain error page. Pure, like page.tsx: the web adapter does the I/O.

import { raw } from "hono/html";
import type { Option } from "ts-results-es";
import type { ModelOnWall as ModelOnWallData } from "../../application/model-service";
import type { DrawingOnWall, ModelTakenOff } from "../../domain/repositories";
import { ROOM_NAME_MAX, type Room, type RoomNameError, type Wall } from "../../domain/room";
import { VIEWS, type View } from "../../domain/views";
import { diagramHint } from "./page";
import { hangBackUrl, modelsOnWallUrl, modelUrl, takeOffUrl } from "./urls";

const PROBLEM: Record<RoomNameError["reason"], string> = {
    empty: "Give the Room a name.",
    tooLong: `A Room name has at most ${ROOM_NAME_MAX} characters.`,
};

const Shell = ({ title, htmx = false, children }: { title: string; htmx?: boolean; children: unknown }) => (
    <>
        {raw("<!DOCTYPE html>")}
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                <title>{title}</title>
                {htmx && <script src="/htmx.min.js"></script>}
                <style>{raw(STYLE)}</style>
            </head>
            <body>{children}</body>
        </html>
    </>
);

/** Starts a Room: its name, then a plain form post, so the browser follows to its first Wall. */
export const Landing = ({ name = "", problem }: { name?: string; problem?: RoomNameError["reason"] }) => (
    <Shell title="Dictastorm">
        <main class="narrow">
            <h1>Dictastorm</h1>
            <p>Dictate an event storming Model, one Statement at a time. Start a Room for your group.</p>
            <form method="post" action="/rooms">
                <label for="room-name">Room name</label>
                <input
                    id="room-name"
                    name="name"
                    value={name}
                    required
                    maxlength={ROOM_NAME_MAX}
                    autocomplete="off"
                    autofocus
                    aria-invalid={problem ? "true" : undefined}
                    aria-describedby={problem ? "room-name-problem" : undefined}
                />
                <button type="submit">Start a Room</button>
                {problem && (
                    <p id="room-name-problem" class="error">
                        {PROBLEM[problem]}
                    </p>
                )}
            </form>
        </main>
    </Shell>
);

/** What a full page load shows when Dictastorm is broken, e.g. without its database. */
export const ErrorPage = ({ message }: { message: string }) => (
    <Shell title="Dictastorm">
        <main class="narrow">
            <h1>Dictastorm</h1>
            <p class="error">{message}</p>
        </main>
    </Shell>
);

interface WallProps {
    room: Room;
    wall: Wall;
    /** The Models hanging on the Wall, in the order they hang. */
    modelsOnWall: ModelOnWallData[];
    /** Every Model taken off the Wall, newest first. */
    takenOff?: ModelTakenOff[];
}

interface ModelsOnWallProps extends WallProps {
    /** The Model just taken off, for the message with Undo. */
    tookOff?: Pick<ModelTakenOff, "number" | "title">;
    /** Shows the fold of the Models taken off open, after Hang back from it. */
    foldOpen?: boolean;
}

const wallRef = (room: Room, wall: Wall) => ({ room: room.id, wall: wall.number });

/** A Wall: the Room's name as its heading, New Model, and the Models hanging on it. */
export const WallPage = ({ room, wall, modelsOnWall, takenOff = [] }: WallProps) => (
    <Shell title={`${room.name} – Dictastorm`} htmx>
        <header>
            <h1>{room.name}</h1>
            {/* A plain form, so the browser follows the redirect to the new Model. */}
            <form method="post" action={modelsOnWallUrl(wallRef(room, wall))}>
                <button type="submit">New Model</button>
            </form>
        </header>
        <main>
            <ModelsOnWall room={room} wall={wall} modelsOnWall={modelsOnWall} takenOff={takenOff} />
        </main>
    </Shell>
);

/**
 * What the Wall shows of its Models, as a short string that changes whenever any of it does: each
 * Model's number, version, Title and Statement count, and its drawings, and the Models taken off.
 */
export function wallFingerprint(modelsOnWall: ModelOnWallData[], takenOff: ModelTakenOff[] = []): string {
    const shown = modelsOnWall.map((m) => [
        m.number,
        m.version,
        m.model.title,
        m.statementCount,
        VIEWS.map((view) => m.drawings[view].unwrapOr(null)),
    ]);
    const gone = takenOff.map((m) => [m.number, m.title]);
    return Bun.hash(JSON.stringify(gone.length ? [shown, gone] : shown)).toString(36);
}

/**
 * The Models hanging on the Wall. They poll every 5 s while the tab is visible, so that each
 * Modeler sees what the others dictate. Each poll sends back the fingerprint of what is shown;
 * while it is unchanged the answer is 204, and htmx swaps nothing. A thumbnail's URL changes only
 * with its drawing, so after a change the browser fetches only the thumbnails that changed.
 */
export const ModelsOnWall = ({ room, wall, modelsOnWall, takenOff = [], tookOff, foldOpen }: ModelsOnWallProps) => (
    <div
        id="models-on-wall"
        hx-get={modelsOnWallUrl(wallRef(room, wall))}
        hx-vals={JSON.stringify({ fingerprint: wallFingerprint(modelsOnWall, takenOff) })}
        hx-trigger="every 5s [document.visibilityState === 'visible']"
        hx-swap="outerHTML"
    >
        {tookOff && (
            <p class="took-off" role="status">
                “{tookOff.title ?? "Untitled"}” taken off {wall.name}.{" "}
                <HangBack room={room} model={tookOff.number}>
                    Undo
                </HangBack>
            </p>
        )}
        {modelsOnWall.length === 0 ? (
            <p class="empty">No Model hangs on this Wall yet.</p>
        ) : (
            <ul>
                {modelsOnWall.map((m) => (
                    <ModelOnWall room={room} modelOnWall={m} />
                ))}
            </ul>
        )}
        {takenOff.length > 0 && (
            <details class="taken-off" open={foldOpen}>
                <summary>Taken off ({takenOff.length})</summary>
                <ul>
                    {takenOff.map((m) => (
                        <li>
                            <a
                                class={m.title ? undefined : "untitled"}
                                href={modelUrl({ room: room.id, model: m.number })}
                            >
                                {m.title ?? "Untitled"}
                            </a>{" "}
                            <HangBack room={room} model={m.number} fromFold>
                                Hang back
                            </HangBack>
                        </li>
                    ))}
                </ul>
            </details>
        )}
    </div>
);

/**
 * Hangs a Model taken off back where it hung, and answers with its Wall. From the fold, the
 * answer keeps the fold open.
 */
const HangBack = ({
    room,
    model,
    fromFold = false,
    children,
}: {
    room: Room;
    model: number;
    fromFold?: boolean;
    children: unknown;
}) => (
    <button
        hx-post={hangBackUrl({ room: room.id, model })}
        hx-target="#models-on-wall"
        hx-swap="outerHTML"
        hx-vals={fromFold ? JSON.stringify({ from: "fold" }) : undefined}
        type="button"
    >
        {children}
    </button>
);

/** One Model: its Title, how many Statements it has, and both Views in small. */
const ModelOnWall = ({ room, modelOnWall }: { room: Room; modelOnWall: ModelOnWallData }) => {
    const url = modelUrl({ room: room.id, model: modelOnWall.number });
    const title = modelOnWall.model.title;
    const count = modelOnWall.statementCount;
    return (
        <li class="model-on-wall">
            <a class={title ? "title" : "title untitled"} href={url}>
                {title ?? "Untitled"}
            </a>
            <p class="count">
                {count} {count === 1 ? "Statement" : "Statements"}
            </p>
            <div class="views">
                {VIEWS.map((view) => (
                    <Thumbnail model={modelOnWall} url={url} view={view} drawing={modelOnWall.drawings[view]} />
                ))}
            </div>
            <button
                class="take-off"
                hx-post={takeOffUrl({ room: room.id, model: modelOnWall.number })}
                hx-target="#models-on-wall"
                hx-swap="outerHTML"
                type="button"
            >
                Take off
            </button>
        </li>
    );
};

const VIEW_NAMES: Record<View, string> = {
    time: "Time-based View",
    responsibility: "Responsibility-based View",
};

/**
 * One View in small: the hint of an empty View, the stored SVG scaled down, "Drawing…" while
 * there is none, or "Can't draw" after a failure with no good SVG to show.
 */
const Thumbnail = ({
    model,
    url,
    view,
    drawing,
}: {
    model: ModelOnWallData;
    url: string;
    view: View;
    drawing: Option<DrawingOnWall>;
}) => {
    const hint = diagramHint(model.model, view);
    const shown = drawing.unwrapOr(null);
    return (
        <a class="thumbnail" data-view={view} href={`${url}?view=${view}`} title={VIEW_NAMES[view]}>
            {hint ? (
                <p class="hint">{hint}</p>
            ) : shown?.hasSvg ? (
                <img src={`${url}/views/${view}.svg?v=${shown.version}`} alt={VIEW_NAMES[view]} />
            ) : shown?.error ? (
                <p class="drawing">Can't draw</p>
            ) : (
                <p class="drawing">Drawing…</p>
            )}
        </a>
    );
};

const STYLE = `
* { box-sizing: border-box; }
body { font-family: system-ui, sans-serif; color: #222; margin: 0; }
main.narrow { max-width: 36rem; margin: 15vh auto; padding: 0 16px; }
h1 { font-size: 1.5rem; }
form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
label { flex-basis: 100%; font-size: .875rem; }
input { flex: 1; font: inherit; padding: 6px 8px; border: 1px solid #ccc; border-radius: 4px; }
button { font: inherit; padding: 6px 12px; border: 1px solid #5B8DB8; border-radius: 4px; background: #5B8DB8; color: #fff; cursor: pointer; }
:focus-visible { outline: 2px solid #5B8DB8; outline-offset: 2px; }
.error { color: #b00020; flex-basis: 100%; }
header { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 24px; border-bottom: 1px solid #dcdcdc; }
header h1 { margin: 0; }
#models-on-wall { padding: 24px; }
#models-on-wall ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(22rem, 1fr)); gap: 24px; margin: 0; padding: 0; list-style: none; }
.model-on-wall { padding: 12px; border: 1px solid #dcdcdc; border-radius: 6px; box-shadow: 0 2px 8px rgb(0 0 0 / .06); }
.model-on-wall .title { font-weight: 600; color: inherit; text-decoration: none; }
.model-on-wall .title:hover { text-decoration: underline; }
.model-on-wall .title.untitled { color: #6b6b6b; font-style: italic; }
.model-on-wall .count { margin: 2px 0 8px; font-size: .8rem; color: #6b6b6b; }
.views { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
/* The full SVG, scaled down to fit. */
.thumbnail { display: flex; align-items: center; justify-content: center; height: 9rem; padding: 4px; border: 1px solid #eee; border-radius: 4px; color: #6b6b6b; text-decoration: none; overflow: hidden; }
.thumbnail:hover { border-color: #5B8DB8; }
.thumbnail img { max-width: 100%; max-height: 100%; object-fit: contain; }
.thumbnail p { margin: 0; font-size: .8rem; text-align: center; }
.thumbnail .hint { font-size: .7rem; }
.empty { color: #6b6b6b; }
/* Take off shows on hover, and on focus for the keyboard. */
.model-on-wall { position: relative; }
.model-on-wall .take-off { position: absolute; top: 8px; right: 8px; padding: 2px 8px; font-size: .8rem; border-color: #b0b0b0; background: #fff; color: #444; opacity: 0; }
.model-on-wall:hover .take-off, .model-on-wall .take-off:focus-visible { opacity: 1; }
.took-off { margin: 0 0 16px; }
.took-off button, .taken-off button { padding: 2px 8px; font-size: .8rem; }
.taken-off { margin-top: 24px; color: #6b6b6b; }
.taken-off summary { cursor: pointer; }
#models-on-wall .taken-off ul { display: block; margin: 8px 0 0; }
.taken-off li { padding: 4px 0; }
.taken-off a { color: inherit; }
.taken-off a.untitled { font-style: italic; }
`;
