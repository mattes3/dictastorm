// The landing page, where a Modeler starts a Room; a Wall, where a Room's Models hang like
// paintings; and the plain error page. Pure, like page.tsx: the web adapter does the I/O.

import { raw } from "hono/html";
import type { Option } from "ts-results-es";
import type { Painting as PaintingData } from "../../application/model-service";
import type { DrawingOnWall } from "../../domain/repositories";
import { ROOM_NAME_MAX, type Room, type RoomNameError, type Wall } from "../../domain/room";
import { VIEWS, type View } from "../../domain/views";
import { diagramHint } from "./page";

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
    paintings: PaintingData[];
}

const wallUrl = (room: Room, wall: Wall) => `/rooms/${room.id}/walls/${wall.number}`;
const modelUrl = (room: Room, model: number) => `/rooms/${room.id}/models/${model}`;

/** A Wall: the Room's name as its heading, New Model, and the paintings. */
export const WallPage = ({ room, wall, paintings }: WallProps) => (
    <Shell title={`${room.name} – Dictastorm`} htmx>
        <header>
            <h1>{room.name}</h1>
            {/* A plain form, so the browser follows the redirect to the new Model. */}
            <form method="post" action={`${wallUrl(room, wall)}/models`}>
                <button type="submit">New Model</button>
            </form>
        </header>
        <main>
            <Paintings room={room} wall={wall} paintings={paintings} />
        </main>
    </Shell>
);

/**
 * The paintings. They poll every 5 s while the tab is visible, so that each Modeler sees what
 * the others dictate. A thumbnail's URL changes only with its drawing, so the browser fetches
 * only the thumbnails that changed.
 */
export const Paintings = ({ room, wall, paintings }: WallProps) => (
    <div
        id="paintings"
        hx-get={`${wallUrl(room, wall)}/paintings`}
        hx-trigger="every 5s [document.visibilityState === 'visible']"
        hx-swap="outerHTML"
    >
        {paintings.length === 0 ? (
            <p class="empty">No Model hangs on this Wall yet.</p>
        ) : (
            <ul>
                {paintings.map((p) => (
                    <Painting room={room} painting={p} />
                ))}
            </ul>
        )}
    </div>
);

/** One Model: its Title, how many Statements were processed, and both Views in small. */
const Painting = ({ room, painting }: { room: Room; painting: PaintingData }) => {
    const url = modelUrl(room, painting.number);
    const title = painting.model.title;
    return (
        <li class="painting">
            <a class={title ? "title" : "title untitled"} href={url}>
                {title ?? "Untitled"}
            </a>
            <p class="count">
                {painting.processed} {painting.processed === 1 ? "Statement" : "Statements"}
            </p>
            <div class="views">
                {VIEWS.map((view) => (
                    <Thumbnail painting={painting} url={url} view={view} drawing={painting.drawings[view]} />
                ))}
            </div>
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
    painting,
    url,
    view,
    drawing,
}: {
    painting: PaintingData;
    url: string;
    view: View;
    drawing: Option<DrawingOnWall>;
}) => {
    const hint = diagramHint(painting.model, view);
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
#paintings { padding: 24px; }
#paintings ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(22rem, 1fr)); gap: 24px; margin: 0; padding: 0; list-style: none; }
.painting { padding: 12px; border: 1px solid #dcdcdc; border-radius: 6px; box-shadow: 0 2px 8px rgb(0 0 0 / .06); }
.painting .title { font-weight: 600; color: inherit; text-decoration: none; }
.painting .title:hover { text-decoration: underline; }
.painting .title.untitled { color: #6b6b6b; font-style: italic; }
.painting .count { margin: 2px 0 8px; font-size: .8rem; color: #6b6b6b; }
.views { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
/* The full SVG, scaled down to fit. */
.thumbnail { display: flex; align-items: center; justify-content: center; height: 9rem; padding: 4px; border: 1px solid #eee; border-radius: 4px; color: #6b6b6b; text-decoration: none; overflow: hidden; }
.thumbnail:hover { border-color: #5B8DB8; }
.thumbnail img { max-width: 100%; max-height: 100%; object-fit: contain; }
.thumbnail p { margin: 0; font-size: .8rem; text-align: center; }
.thumbnail .hint { font-size: .7rem; }
.empty { color: #6b6b6b; }
`;
