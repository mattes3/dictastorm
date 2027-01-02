// The landing page, where a Modeler starts a Room; a Wall, where a Room's Models hang side by
// side; and the plain error page. Pure, like page.tsx: the web adapter does the I/O.

import { raw } from "hono/html";
import type { Option } from "ts-results-es";
import type { LoggedInModeler } from "../../application/ports";
import type { ModelCounts, ModelOnWall as ModelOnWallData } from "../../application/room-service";
import type { BoundedContextInRoom } from "../../domain/bounded-contexts";
import type { DrawingOnWall, ModelTakenOff, WallInRoom } from "../../domain/repositories";
import {
    dueAt,
    erasedAt,
    isDue,
    ROOM_NAME_MAX,
    type Room,
    type RoomNameError,
    WALL_NAME_MAX,
    WALL_ORDERS,
    type Wall,
    type WallNameError,
    type WallOrder,
} from "../../domain/room";
import { VIEW_NAMES, VIEWS, type View } from "../../domain/views";
import type { VisitedRoom, WayBack } from "../../domain/visits";
import { counted } from "./counted";
import { day } from "./dates";
import { DIALOG_STYLE } from "./dialog";
import type { LoginState } from "./login";
import { diagramHint } from "./page";
import { Plausible, type Tracked } from "./plausible";
import { ROOM_DIALOG_STYLE, ROOM_NAME_REFUSED, RoomButton, RoomDialog, RoomName } from "./room-dialog";
import {
    APP,
    boundedContextsUrl,
    deleteLoginUrl,
    hangBackUrl,
    loginNameUrl,
    loginUrl,
    logoutUrl,
    modelBy,
    modelsOnWallBy,
    modelsOnWallUrl,
    openInviteUrl,
    readOnlyUrl,
    roomsUrl,
    roomUrl,
    scriptUrl,
    takeOffUrl,
    takeOffVisitedUrl,
    type WayIn,
    wallBy,
    wallNameUrl,
    wallOrderUrl,
    wallsUrl,
} from "./urls";

/** A page; with `script`, it loads htmx and that script, and with `hasRoomDialog`, the script and the look of that. `style` adds its own look. */
export const Shell = ({
    title,
    script,
    style = "",
    hasRoomDialog = false,
    fitsPhone = false,
    plausibleScriptUrl,
    children,
}: {
    title: string;
    script?: "wall.js" | "bounded-contexts.js";
    style?: string;
    hasRoomDialog?: boolean;
    fitsPhone?: boolean;
    children: unknown;
} & Tracked) => (
    <>
        {raw("<!DOCTYPE html>")}
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                {fitsPhone && <meta name="viewport" content="width=device-width, initial-scale=1" />}
                <title>{title}</title>
                {script && <script src={scriptUrl("htmx.min.js")}></script>}
                {script && <script src={scriptUrl(script)} defer></script>}
                {hasRoomDialog && <script src={scriptUrl("room.js")} defer></script>}
                <style>{raw(STYLE + (hasRoomDialog ? DIALOG_STYLE + ROOM_DIALOG_STYLE : "") + style)}</style>
                <Plausible scriptUrl={plausibleScriptUrl} />
            </head>
            <body>{children}</body>
        </html>
    </>
);

/** Log in, or who is logged in and what they can do with their login (#149). Only they see their email address. */
const Login = ({ modeler }: { modeler: Option<LoggedInModeler> }) =>
    modeler.isNone() ? (
        <section class="login">
            <p>
                <a href={loginUrl()}>Log in</a> to have your name on every device. You need no login, except to restrict
                a Room, to enter a restricted one or to add an agent.
            </p>
        </section>
    ) : (
        <section class="login">
            <p>
                You are logged in
                {modeler.value.name.isSome() && (
                    <>
                        {" "}
                        as <strong>{modeler.value.name.value}</strong>
                    </>
                )}{" "}
                ({modeler.value.email}).
            </p>
            <form method="post" action={logoutUrl}>
                <button type="submit">Log out</button>
                <a href={loginNameUrl()}>Change your name</a>
                <a href={deleteLoginUrl}>Delete my login</a>
            </form>
        </section>
    );

/** Where the Room's name on the list leads, if there is a way back into the Room, and what the list says of it, if anything. */
function shownWayBack(wayBack: WayBack, closed: boolean): { href?: string; note?: string } {
    switch (wayBack.kind) {
        case "room":
            return { href: roomUrl(wayBack.room) };
        case "readOnlyLink":
            return { href: readOnlyUrl(wayBack.secret), note: "read-only" };
        case "needsInvite":
            return { note: closed ? "Restricted" : "Restricted: you need an invite link" };
        case "readOnlyLinkGone":
            return { note: "Read-only: the link that you used was replaced or removed" };
        default:
            return wayBack satisfies never;
    }
}

/** A Room's name on the list, and what there is to say about it. */
const VisitedName = ({ name, closed, wayBack }: VisitedRoom) => {
    const { href, note } = shownWayBack(wayBack, closed);
    return (
        <span class="name">
            {href ? <a href={href}>{name}</a> : name}
            {closed && " (closed)"}
            {note && (
                <>
                    {" "}
                    <span class="way-back">{note}</span>
                </>
            )}
        </span>
    );
};

/**
 * The Rooms that the logged-in Modeler visited, each with the name it had then (#150). A closed one is marked. Its
 * link still says until when it can be reopened. One that they can only read is marked "read-only" and leads to the
 * read-only link that they used (#160). One without a way back has no link and says why. While a restricted one is closed
 * too, an invite link wouldn't help either. Nothing here has the ID of a Room that they only read.
 */
const VisitedRooms = ({ rooms }: { rooms: VisitedRoom[] }) => (
    <section class="visited">
        <h2>Rooms you visited</h2>
        {rooms.length === 0 ? (
            <p class="empty">None yet. A Room that you enter or read while you are logged in is listed here.</p>
        ) : (
            <ul>
                {rooms.map((room) => (
                    <li>
                        <VisitedName {...room} />
                        <form method="post" action={takeOffVisitedUrl}>
                            <input type="hidden" name="entry" value={room.entry} />
                            <button type="submit" aria-label={`Take off the list: ${room.name}`}>
                                Take off the list
                            </button>
                        </form>
                    </li>
                ))}
            </ul>
        )}
    </section>
);

/**
 * Starts a Room: its name, then a plain form post, so the browser follows to its first Wall. `loggedIn` says who is
 * logged in. It is undefined where login is switched off, and then nothing here speaks of a login. `visited` are the
 * Rooms that the logged-in Modeler visited, and undefined if nobody is logged in.
 */
export const Landing = ({
    name = "",
    reason,
    loggedIn,
    visited,
    plausibleScriptUrl,
}: {
    name?: string;
    reason?: RoomNameError["reason"];
    loggedIn?: Option<LoggedInModeler>;
    visited?: VisitedRoom[];
} & Tracked) => (
    <Shell title="Dictastorm" plausibleScriptUrl={plausibleScriptUrl}>
        <main class="narrow">
            <h1>Dictastorm</h1>
            <p>Dictate an event storming Model, one Statement at a time. Start a Room for your group.</p>
            <form method="post" action={roomsUrl}>
                <label for="room-name">Room name</label>
                <input
                    id="room-name"
                    name="name"
                    value={name}
                    required
                    maxlength={ROOM_NAME_MAX}
                    autocomplete="off"
                    autofocus
                    aria-invalid={reason ? "true" : undefined}
                    aria-describedby={reason ? "room-name-refused" : undefined}
                />
                <button type="submit">Start a Room</button>
                {reason && (
                    <p id="room-name-refused" class="error">
                        {ROOM_NAME_REFUSED[reason]}
                    </p>
                )}
            </form>
            {visited && <VisitedRooms rooms={visited} />}
            {loggedIn && <Login modeler={loggedIn} />}
        </main>
    </Shell>
);

/** What a full page load shows when Dictastorm is broken, e.g. without its database. */
export const ErrorPage = ({ message, plausibleScriptUrl }: { message: string } & Tracked) => (
    <Shell title="Dictastorm" plausibleScriptUrl={plausibleScriptUrl}>
        <main class="narrow">
            <h1>Dictastorm</h1>
            <p class="error">{message}</p>
        </main>
    </Shell>
);

const MINUTE = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" });

/** What every link of a closed Room shows at `now`, without the Room's name (#115). */
export const ClosedRoomPage = ({ closedAt, now, plausibleScriptUrl }: { closedAt: Date; now: Date } & Tracked) => (
    <Shell title="Closed Room – Dictastorm" fitsPhone plausibleScriptUrl={plausibleScriptUrl}>
        <main class="narrow">
            <h1>This Room is closed</h1>
            <p>{`The Admin closed this Room on ${day(closedAt)}. It will be erased on ${day(erasedAt(closedAt, now))}.`}</p>
            <p>
                {isDue(closedAt, now)
                    ? "It can't be reopened any more."
                    : `The Admin can reopen it until ${MINUTE.format(dueAt(closedAt))} UTC.`}
            </p>
        </main>
    </Shell>
);

/** The way on from a page that leads into no Room. */
const ToStartPage = () => (
    <p>
        <a href={APP}>Go to the start page</a>
    </p>
);

/**
 * What every link into a restricted Room shows to whoever may not enter, without the Room's name (#151). `from` is the
 * page that they come back to after logging in.
 */
export const RestrictedRoomPage = ({
    login,
    from,
    plausibleScriptUrl,
}: { login: LoginState; from?: string } & Tracked) => (
    <Shell title="Restricted Room – Dictastorm" fitsPhone plausibleScriptUrl={plausibleScriptUrl}>
        <main class="narrow">
            <h1>This Room is restricted</h1>
            <p>Only invited Modelers may enter. You need an invite link: ask somebody who works in the Room for it.</p>
            {login === "switchedOff" ? (
                <p>On this installation, invite links let nobody into a restricted Room. Ask the Admin to open it.</p>
            ) : (
                login === "loggedOut" && (
                    <p>
                        Are you invited already? Then <a href={loginUrl(from)}>log in</a>.
                    </p>
                )
            )}
            <ToStartPage />
        </main>
    </Shell>
);

/**
 * What the invite link of a restricted Room shows to whoever isn't logged in. No page about an invite link loads
 * Plausible, which would send its URL on.
 */
export const LogInToEnterPage = () => (
    <Shell title="You are invited – Dictastorm" fitsPhone>
        <main class="narrow">
            <h1>You are invited to a Room</h1>
            <p>
                The Room is restricted to invited Modelers. <a href={loginUrl(openInviteUrl)}>Log in</a> first, so that
                Dictastorm recognises you. Then you enter the Room. The others there see your name, but not your email
                address.
            </p>
        </main>
    </Shell>
);

/** What an invite link shows that was replaced, or whose Room was erased. */
export const NoInviteLinkPage = () => (
    <Shell title="Invite link – Dictastorm" fitsPhone>
        <main class="narrow">
            <h1>This invite link doesn't work</h1>
            <p>
                It was replaced by a new one, or the Room is gone. Ask somebody who works in the Room for its invite
                link as it is now. If you have just got one, open it once more.
            </p>
            <ToStartPage />
        </main>
    </Shell>
);

/** What a read-only link shows that was replaced or removed, or whose Room was erased (#159). */
export const NoReadOnlyLinkPage = ({ plausibleScriptUrl }: Tracked) => (
    <Shell title="Read-only link – Dictastorm" fitsPhone plausibleScriptUrl={plausibleScriptUrl}>
        <main class="narrow">
            <h1>This read-only link doesn't work</h1>
            <p>
                It was replaced or removed, or the Room is gone. Ask whoever gave it to you for the link as it is now.
            </p>
            <ToStartPage />
        </main>
    </Shell>
);

interface WallProps {
    /** How the page got into the Room. By the read-only link, it has nothing to change the Room with. */
    way: WayIn;
    room: Room;
    wall: Wall;
    /** The Room's Walls, in the order they stand, each with how many Models hang on it. */
    walls: WallInRoom[];
    /** The Room's Bounded Contexts, ordered by number. */
    boundedContexts: BoundedContextInRoom[];
    /** The Models hanging on the Wall, in the Wall's order. */
    modelsOnWall: ModelOnWallData[];
    /** Every Model taken off the Wall, newest first. */
    takenOff?: ModelTakenOff[];
}

interface ModelsOnWallProps extends WallProps {
    /** The Model just taken off, for the message with Undo. */
    tookOff?: Pick<ModelTakenOff, "number" | "title">;
}

const WALL_NAME_REFUSED: Record<WallNameError["reason"], string> = {
    empty: "Give the Wall a name.",
    tooLong: `A Wall name has at most ${WALL_NAME_MAX} characters.`,
    taken: "This Room has a Wall of that name already.",
};

/** A Wall name that was refused: whether for this Wall or a new one, what was typed, and why. */
export interface RefusedWallName {
    what: "wall" | "newWall";
    name: string;
    reason: WallNameError["reason"];
}

const wallRef = (room: Room, wall: Wall) => ({ room: room.id, wall: wall.number });

const ORDER_NAMES: Record<WallOrder, string> = {
    alphabetic: "Alphabetic",
    oldestFirst: "Oldest first",
    newestFirst: "Newest first",
};

/**
 * A Wall: the Room's name as its heading, which opens the Room dialog, as does Room… at the right, beside the
 * link to its Bounded Contexts; under it the Walls as tabs, the Wall's order and New
 * Model; then the Models hanging on it. By the read-only link, only the name, the tabs and the Models are there.
 */
export const WallPage = ({
    refused,
    plausibleScriptUrl,
    ...props
}: WallProps & Tracked & { refused?: RefusedWallName }) => {
    const { way, room, wall } = props;
    return (
        <Shell
            title={`${room.name} – Dictastorm`}
            script="wall.js"
            hasRoomDialog={!way.isReadOnly}
            plausibleScriptUrl={plausibleScriptUrl}
        >
            <header>
                <RoomHeading way={way} room={room} />
                {!way.isReadOnly && (
                    <>
                        <a class="bounded-contexts" href={boundedContextsUrl(room.id)}>
                            Bounded Contexts
                        </a>
                        <RoomButton room={room}>Room…</RoomButton>
                    </>
                )}
            </header>
            {!way.isReadOnly && <RoomDialog room={room} />}
            <nav class="wall-bar" aria-label="Walls">
                <WallTabs {...props} />
                {!way.isReadOnly && <ChangeWall room={room} wall={wall} refused={refused} />}
            </nav>
            <main>
                <ModelsOnWall {...props} />
            </main>
        </Shell>
    );
};

/** What changes the Wall, beside its tabs: its name, adding another one, its order and New Model. */
const ChangeWall = ({ room, wall, refused }: { room: Room; wall: Wall; refused?: RefusedWallName }) => (
    <>
        <AsksWallName
            id="rename-wall"
            icon="✎"
            label="Rename this Wall"
            action={wallNameUrl(wallRef(room, wall))}
            name={wall.name}
            button="Rename"
            refused={refused?.what === "wall" ? refused : undefined}
        />
        <AsksWallName
            id="add-wall"
            icon="+"
            label="Add a Wall"
            action={wallsUrl(room.id)}
            name=""
            button="Add Wall"
            refused={refused?.what === "newWall" ? refused : undefined}
        >
            {/* The Wall to show again if the name is refused. */}
            <input type="hidden" name="from" value={String(wall.number)} />
        </AsksWallName>
        <form
            class="wall-order"
            method="post"
            action={wallOrderUrl(wallRef(room, wall))}
            hx-post={wallOrderUrl(wallRef(room, wall))}
            hx-trigger="change"
            hx-target="#models-on-wall"
            hx-swap="outerMorph"
        >
            <label for="wall-order">Order</label>
            <OrderSelect wall={wall} />
        </form>
        {/* A plain form, so the browser follows the redirect to the new Model. */}
        <form method="post" action={modelsOnWallUrl(wallRef(room, wall))}>
            <button type="submit">New Model</button>
        </form>
    </>
);

/** The Room's name, which opens the Room dialog, with the badge when the Room has no API Key. For a reader, only the name. */
const RoomHeading = ({ way, room, oob = false }: Pick<WallProps, "way" | "room"> & { oob?: boolean }) => (
    <h1 id="room-heading" hx-swap-oob={oob ? "true" : undefined}>
        {way.isReadOnly ? room.name : <RoomName room={room} />}
    </h1>
);

/** The Room's Walls as tabs, this one marked, each with its number of Models. */
const WallTabs = ({ way, wall, walls, oob = false }: Pick<WallProps, "way" | "wall" | "walls"> & { oob?: boolean }) => (
    <ul id="wall-tabs" class="tabs" hx-swap-oob={oob ? "true" : undefined}>
        {walls.map((w) => (
            <li>
                <a href={wallBy(way, w.number)} aria-current={w.number === wall.number ? "page" : undefined}>
                    {w.name} <span class="count">{w.modelCount}</span>
                </a>
            </li>
        ))}
    </ul>
);

/**
 * ✎ and the + tab: each opens a field for a Wall's name, a plain form post that leads to that Wall. They share a
 * `name`, so that the browser closes one when the other opens.
 */
const AsksWallName = ({
    id,
    icon,
    label,
    action,
    name,
    button,
    refused,
    children,
}: {
    id: string;
    icon: string;
    label: string;
    action: string;
    name: string;
    button: string;
    refused?: RefusedWallName;
    children?: unknown;
}) => (
    <details class="asks-wall-name" name="asks-wall-name" open={refused !== undefined}>
        <summary title={label} aria-label={label}>
            {icon}
        </summary>
        <form method="post" action={action}>
            {children}
            <input
                id={id}
                name="name"
                value={refused?.name ?? name}
                required
                maxlength={WALL_NAME_MAX}
                autocomplete="off"
                aria-label="Wall name"
                aria-invalid={refused ? "true" : undefined}
                aria-describedby={refused ? `${id}-refused` : undefined}
            />
            <button type="submit">{button}</button>
            {refused && (
                <p id={`${id}-refused`} class="error">
                    {WALL_NAME_REFUSED[refused.reason]}
                </p>
            )}
        </form>
    </details>
);

const OrderSelect = ({ wall, oob = false }: { wall: Wall; oob?: boolean }) => (
    <select id="wall-order" name="order" hx-swap-oob={oob ? "true" : undefined}>
        {WALL_ORDERS.map((order) => (
            <option value={order} selected={order === wall.order}>
                {ORDER_NAMES[order]}
            </option>
        ))}
    </select>
);

/**
 * What a Wall's poll and a change of its order bring: its Models, and out of band the Room's name,
 * its tabs and order, so that every Modeler sees what another one changed.
 */
export const WallUpdate = (props: ModelsOnWallProps) => (
    <>
        <ModelsOnWall {...props} />
        <RoomHeading way={props.way} room={props.room} oob />
        <WallTabs {...props} oob />
        {!props.way.isReadOnly && <OrderSelect wall={props.wall} oob />}
    </>
);

/**
 * What the Wall shows, as a short string that changes whenever any of it does: the Room's name and
 * whether it has an API Key; each Model's
 * number, version, Title, the name of its Bounded Context if that is shown, Statement count, its line of counts and its drawings, in the order they hang; the Wall's
 * order; the Room's Walls with their names and numbers of Models; and the Models taken off.
 */
export function wallFingerprint({
    room,
    modelsOnWall,
    wall,
    walls,
    boundedContexts,
    takenOff = [],
}: Omit<WallProps, "way">): string {
    const shown = modelsOnWall.map((m) => [
        m.number,
        m.version,
        m.model.title,
        shownContext(m, boundedContexts),
        m.statementCount,
        countsLine(m),
        VIEWS.map((view) => m.drawings[view].unwrapOr(null)),
    ]);
    const tabs = walls.map((w) => [w.number, w.name, w.modelCount]);
    const listedTakenOff = takenOff.map((m) => [m.number, m.title]);
    const hasApiKey = room.apiKey.hint !== null;
    return Bun.hash(
        JSON.stringify([room.name, hasApiKey, room.apiKey.refused, shown, wall.order, tabs, listedTakenOff]),
    ).toString(36);
}

/** The name of the Model's Bounded Context, which its Wall shows unless the Room has only one. */
const shownContext = (m: ModelOnWallData, inRoom: BoundedContextInRoom[]): string | null =>
    inRoom.length > 1 ? m.boundedContext.name : null;

/** "5 Components · 3 Gaps · 1 Hot Spot", without zeros; empty if there is nothing to count, or if nobody has counted yet. */
const countsLine = ({ counts }: { counts?: ModelCounts }): string =>
    counts === undefined
        ? ""
        : [
              ...counted(counts.components, "Component"),
              ...counted(counts.gaps, "Gap"),
              ...counted(counts.hotSpots, "Hot Spot"),
          ].join(" · ");

/**
 * The Models hanging on the Wall. A full page shows them without their counts, and its first poll
 * follows as soon as it is loaded. They poll every 5 s while the tab is visible, so that each
 * Modeler sees what the others dictate, and at once after a change in the Room dialog. Each poll sends back the fingerprint of what is shown;
 * while it is unchanged the answer is 204, and htmx swaps nothing. A thumbnail's URL changes only
 * with its drawing's content, so after a change the browser fetches only the thumbnails that changed.
 */
export const ModelsOnWall = ({ tookOff, ...shown }: ModelsOnWallProps) => {
    const { way, room, wall, boundedContexts, modelsOnWall, takenOff = [] } = shown;
    return (
        <div
            id="models-on-wall"
            hx-get={modelsOnWallBy(way, wall.number)}
            hx-vals={JSON.stringify({ fingerprint: wallFingerprint(shown) })}
            hx-trigger={`${modelsOnWall.some((m) => !m.counts) ? "load, " : ""}every 5s [document.visibilityState === 'visible'], roomChanged from:body`}
            hx-swap="outerMorph"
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
                        <ModelOnWall
                            way={way}
                            room={room}
                            modelOnWall={m}
                            boundedContext={shownContext(m, boundedContexts)}
                        />
                    ))}
                </ul>
            )}
            {takenOff.length > 0 && (
                // Closed; the Wall's script keeps it open in the browser that opened it.
                <details class="taken-off">
                    <summary>Taken off ({takenOff.length})</summary>
                    <ul>
                        {takenOff.map((m) => (
                            <li>
                                <a class={m.title ? undefined : "untitled"} href={modelBy(way, m.number)}>
                                    {m.title ?? "Untitled"}
                                </a>{" "}
                                {!way.isReadOnly && (
                                    <HangBack room={room} model={m.number}>
                                        Hang back
                                    </HangBack>
                                )}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
        </div>
    );
};

/** Hangs a Model taken off back where it hung, and answers with its Wall. */
const HangBack = ({ room, model, children }: { room: Room; model: number; children: unknown }) => (
    <button
        hx-post={hangBackUrl({ room: room.id, model })}
        hx-target="#models-on-wall"
        hx-swap="outerMorph"
        type="button"
    >
        {children}
    </button>
);

/** One Model: its Title, its Bounded Context, how many Statements it has, its line of counts, and both Views in small. */
const ModelOnWall = ({
    way,
    room,
    modelOnWall,
    boundedContext,
}: {
    way: WayIn;
    room: Room;
    modelOnWall: ModelOnWallData;
    boundedContext: string | null;
}) => {
    const url = modelBy(way, modelOnWall.number);
    const title = modelOnWall.model.title;
    const count = modelOnWall.statementCount;
    const line = countsLine(modelOnWall);
    return (
        // With the ID, htmx's morphing moves a Model on the Wall instead of rewriting another one's.
        <li id={`model-${modelOnWall.number}`} class="model-on-wall">
            <a class={title ? "title" : "title untitled"} href={url}>
                {title ?? "Untitled"}
            </a>
            {boundedContext !== null && <p class="bounded-context">{boundedContext}</p>}
            <p class="count">
                {count} {count === 1 ? "Statement" : "Statements"}
            </p>
            {line && <p class="counts">{line}</p>}
            <div class="views">
                {VIEWS.map((view) => (
                    <Thumbnail
                        model={modelOnWall}
                        url={url}
                        view={view}
                        drawing={modelOnWall.drawings[view]}
                        isReadOnly={way.isReadOnly}
                    />
                ))}
            </div>
            {!way.isReadOnly && (
                <button
                    class="take-off"
                    hx-post={takeOffUrl({ room: room.id, model: modelOnWall.number })}
                    hx-target="#models-on-wall"
                    hx-swap="outerMorph"
                    type="button"
                >
                    Take off
                </button>
            )}
        </li>
    );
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
    isReadOnly,
}: {
    model: ModelOnWallData;
    url: string;
    view: View;
    drawing: Option<DrawingOnWall>;
    isReadOnly: boolean;
}) => {
    const hint = diagramHint(model.model, view, { isReadOnly });
    const shown = drawing.unwrapOr(null);
    return (
        <a class="thumbnail" data-view={view} href={`${url}?view=${view}`} title={VIEW_NAMES[view]}>
            {hint ? (
                <p class="hint">{hint}</p>
            ) : shown?.hash ? (
                <img src={`${url}/views/${view}.svg?v=${shown.hash}`} alt={VIEW_NAMES[view]} />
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
.visited { margin-top: 32px; }
.visited h2 { font-size: 1.1rem; }
.visited ul { margin: 0; padding: 0; list-style: none; }
.visited li { display: flex; align-items: baseline; gap: 12px; padding: 4px 0; }
.visited .name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.way-back { color: #6b6b6b; font-size: .875rem; }
.visited button { padding: 2px 8px; font-size: .8rem; border-color: #b0b0b0; background: #fff; color: #444; }
.login { margin-top: 32px; padding-top: 8px; border-top: 1px solid #dcdcdc; }
.login form { align-items: baseline; }
header { display: flex; align-items: center; gap: 12px; padding: 12px 24px 4px; }
header h1 { margin: 0; }
header > .room-button, header > .bounded-contexts { padding: 4px 10px; border: 1px solid #ccc; border-radius: 4px; font-size: .875rem; }
header > .bounded-contexts { margin-left: auto; color: inherit; text-decoration: none; white-space: nowrap; }
header > .bounded-contexts:hover { text-decoration: underline; }
.wall-bar { display: flex; align-items: center; gap: 12px; padding: 0 24px; border-bottom: 1px solid #dcdcdc; }
.tabs { display: flex; flex-wrap: wrap; margin: 0; padding: 0; list-style: none; }
.tabs a { display: block; padding: 8px 12px; color: inherit; text-decoration: none; border-bottom: 2px solid transparent; }
.tabs a:hover { border-bottom-color: #dcdcdc; }
.tabs a[aria-current="page"] { border-bottom-color: #5B8DB8; font-weight: 600; }
.tabs .count { padding: 0 6px; border-radius: 8px; background: #eee; color: #6b6b6b; font-size: .75rem; font-weight: normal; }
.asks-wall-name { position: relative; }
.asks-wall-name summary { padding: 8px 12px; list-style: none; cursor: pointer; font-weight: 600; }
.asks-wall-name summary::-webkit-details-marker { display: none; }
.asks-wall-name form { position: absolute; z-index: 1; top: 100%; left: 0; width: 22rem; padding: 12px; border: 1px solid #dcdcdc; border-radius: 6px; background: #fff; box-shadow: 0 2px 8px rgb(0 0 0 / .12); }
.wall-order { margin-left: auto; flex-wrap: nowrap; }
.wall-order label { flex-basis: auto; }
select { font: inherit; padding: 4px 6px; border: 1px solid #ccc; border-radius: 4px; }
#models-on-wall { padding: 24px; }
#models-on-wall ul { display: grid; grid-template-columns: repeat(auto-fill, minmax(22rem, 1fr)); gap: 24px; margin: 0; padding: 0; list-style: none; }
.model-on-wall { padding: 12px; border: 1px solid #dcdcdc; border-radius: 6px; box-shadow: 0 2px 8px rgb(0 0 0 / .06); }
.model-on-wall .title { font-weight: 600; color: inherit; text-decoration: none; }
.model-on-wall .title:hover { text-decoration: underline; }
.model-on-wall .title.untitled { color: #6b6b6b; font-style: italic; }
.model-on-wall .count, .model-on-wall .counts, .model-on-wall .bounded-context { margin: 2px 0 0; font-size: .8rem; color: #6b6b6b; }
.views { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px; }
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
