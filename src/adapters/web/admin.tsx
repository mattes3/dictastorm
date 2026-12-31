// The admin pages (#113): the login, the list of Rooms, one Room, and the failed
// and stuck Statements. Pure, like page.tsx. They show
// names, numbers and dates only: no Room ID, no text of a Statement, no diagram, and no link into a
// Room (ADR 0020). They load no script, and Plausible never tracks them.

import { raw } from "hono/html";
import type { ErasingAsked } from "../../application/admin-service";
import { shownTitle } from "../../domain/erasing-models";
import type { FailedOrStuck } from "../../domain/failed-and-stuck";
import { dueAt, ERASED_AFTER_DAYS, erasedAt, isDue } from "../../domain/room";
import { type ActivityOrder, closedRooms, type ModelOverview, type RoomOverview } from "../../domain/room-overview";
import {
    adminCloseRoomUrl,
    adminEraseModelUrl,
    adminEraseRoomUrl,
    adminFailedAndStuckUrl,
    adminLiftRestrictionUrl,
    adminLoginUrl,
    adminLogoutUrl,
    adminRemoveApiKeyUrl,
    adminReopenRoomUrl,
    adminRoomsUrl,
    adminRoomUrl,
    adminUrl,
} from "./urls";

/** An admin page, made for a phone first. */
const AdminShell = ({
    title,
    isLoggedIn = true,
    children,
}: {
    title: string;
    isLoggedIn?: boolean;
    children: unknown;
}) => (
    <>
        {raw("<!DOCTYPE html>")}
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                <meta name="viewport" content="width=device-width, initial-scale=1" />
                <meta name="robots" content="noindex" />
                <title>{`${title} – Dictastorm Admin`}</title>
                <style>{raw(STYLE)}</style>
            </head>
            <body>
                {isLoggedIn && (
                    <header>
                        <a href={adminUrl}>Rooms</a>
                        <form method="post" action={adminLogoutUrl}>
                            <button type="submit">Log out</button>
                        </form>
                    </header>
                )}
                <main>{children}</main>
            </body>
        </html>
    </>
);

/** Asks for the secret. The hidden name gives a password manager something to keep the secret under. */
export const AdminLoginPage = ({ isRefused = false }: { isRefused?: boolean }) => (
    <AdminShell title="Log in" isLoggedIn={false}>
        <h1>Dictastorm Admin</h1>
        <form method="post" action={adminLoginUrl} class="login">
            <input type="text" name="username" value="Admin" autocomplete="username" readonly hidden />
            <label for="secret">Secret</label>
            <input
                id="secret"
                type="password"
                name="secret"
                autocomplete="current-password"
                required
                autofocus
                aria-invalid={isRefused ? "true" : undefined}
                aria-describedby={isRefused ? "secret-refused" : undefined}
            />
            {isRefused && (
                <p id="secret-refused" class="error">
                    That is not the secret.
                </p>
            )}
            <button type="submit">Log in</button>
        </form>
    </AdminShell>
);

/** What an admin page shows when Dictastorm is broken, e.g. without its database. */
export const AdminErrorPage = ({ message }: { message: string }) => (
    <AdminShell title="Error">
        <p class="error">{message}</p>
    </AdminShell>
);

const DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const MINUTE = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

/** A day, as text and for a machine. */
const Day = ({ at }: { at: Date }) => <time datetime={at.toISOString()}>{DAY.format(at)}</time>;

/** A day and its time, in UTC, as text and for a machine. */
const Minute = ({ at }: { at: Date }) => <time datetime={at.toISOString()}>{MINUTE.format(at)} UTC</time>;

/** A Model's Title, or that it has none. */
const Title = ({ title }: { title: string | null }) => (
    <span class={title === null ? "untitled" : undefined}>{shownTitle(title)}</span>
);

const amount = (count: number, what: string) => `${count} ${what}${count === 1 ? "" : "s"}`;

/** When something last happened in the Room, or why nobody can say. */
const LastActivity = ({ room }: { room: RoomOverview }) => {
    if (room.lastActivity)
        return (
            <>
                Last activity <Minute at={room.lastActivity} />
            </>
        );
    return <>{room.statementCount === 0 ? "no Statements yet" : "no activity since before this version"}</>;
};

/** A Room's numbers and dates, the same in the list and on its page. */
const RoomNumbers = ({ room, now }: { room: RoomOverview; now: Date }) => (
    <>
        {room.closedAt && (
            <p class="closed">
                Closed <Day at={room.closedAt} /> · will be erased on <Day at={erasedAt(room.closedAt, now)} />
            </p>
        )}
        {room.restricted && <p>Restricted to invited Modelers</p>}
        <p>
            {amount(room.modelCount, "Model")} · {amount(room.statementCount, "Statement")}
        </p>
        <p>
            <LastActivity room={room} />
        </p>
        <p>
            Created <Day at={room.createdAt} />
        </p>
    </>
);

const ORDERS: readonly { order: ActivityOrder; name: string }[] = [
    { order: "longestWithout", name: "Longest without activity first" },
    { order: "newest", name: "Newest activity first" },
];

const NOTHING_FAILED = "Nothing failed or stuck";

/** How many Statements failed and how many are stuck, in one line that opens their list. */
const FailedAndStuckLine = ({ failedAndStuck }: { failedAndStuck: FailedOrStuck[] }) => {
    const stuck = failedAndStuck.filter((s) => s.why === "stuck").length;
    return (
        <p>
            {failedAndStuck.length === 0 ? (
                NOTHING_FAILED
            ) : (
                <a href={adminFailedAndStuckUrl}>{`${failedAndStuck.length - stuck} failed, ${stuck} stuck`}</a>
            )}
        </p>
    );
};

/** Rooms with their numbers, or `none` when there is none to list. */
const RoomList = ({ rooms, none, now }: { rooms: RoomOverview[]; none?: string; now: Date }) =>
    rooms.length === 0 ? (
        <p>{none}</p>
    ) : (
        <ul class="rooms">
            {rooms.map((room) => (
                <li>
                    <h2>
                        <a href={adminRoomUrl(room.number)}>{room.name}</a>
                    </h2>
                    <RoomNumbers room={room} now={now} />
                </li>
            ))}
        </ul>
    );

/** What the list says when no Room of those found is open. */
function noOpenRoom(found: RoomOverview[], search: string): string {
    if (found.length > 0) return "No open Room.";
    return search ? `No Room has “${search}” in its name.` : "There is no Room yet.";
}

/** The first page: the Rooms in the order asked for, with the search for a name, and the closed ones at the foot. */
export const AdminRoomsPage = ({
    rooms,
    order,
    search,
    failedAndStuck,
    now,
}: {
    rooms: RoomOverview[];
    order: ActivityOrder;
    search: string;
    failedAndStuck: FailedOrStuck[];
    now: Date;
}) => (
    <AdminShell title="Rooms">
        <FailedAndStuckLine failedAndStuck={failedAndStuck} />
        <h1>Rooms</h1>
        <form method="get" action={adminUrl} class="search">
            {order === "newest" && <input type="hidden" name="order" value="newest" />}
            <input type="search" name="search" value={search} aria-label="Room name" placeholder="Room name" />
            <button type="submit">Search</button>
        </form>
        <nav class="orders" aria-label="Order">
            {ORDERS.map((o) => (
                <a
                    href={adminRoomsUrl({ order: o.order, search })}
                    aria-current={o.order === order ? "true" : undefined}
                >
                    {o.name}
                </a>
            ))}
        </nav>
        <RoomList rooms={rooms.filter((r) => !r.closedAt)} none={noOpenRoom(rooms, search)} now={now} />
        {closedRooms(rooms).length > 0 && (
            <>
                <h2>Closed Rooms</h2>
                <RoomList rooms={closedRooms(rooms)} now={now} />
            </>
        )}
    </AdminShell>
);

/** What the Admin can do with a closed Room: erase it, and reopen it until it is due for erasing. */
const ClosedRoomActions = ({ room, closedAt, now }: { room: RoomOverview; closedAt: Date; now: Date }) => {
    const canReopen = !isDue(closedAt, now);
    return (
        <>
            <p>
                {canReopen ? (
                    <>
                        Can be reopened until <Minute at={dueAt(closedAt)} />
                    </>
                ) : (
                    `Can't be reopened any more, because it was closed for ${ERASED_AFTER_DAYS} days`
                )}
            </p>
            <div class="actions">
                {canReopen && (
                    <form method="post" action={adminReopenRoomUrl(room.number)}>
                        <button type="submit">Reopen</button>
                    </form>
                )}
                <a href={adminEraseRoomUrl(room.number)} class="action">
                    Erase now…
                </a>
            </div>
        </>
    );
};

/** One Room: its numbers, its Models by Title, and what the Admin can do at `now`. */
export const AdminRoomPage = ({ room, models, now }: { room: RoomOverview; models: ModelOverview[]; now: Date }) => (
    <AdminShell title={room.name}>
        <h1>{room.name}</h1>
        <RoomNumbers room={room} now={now} />
        {room.closedAt ? (
            <ClosedRoomActions room={room} closedAt={room.closedAt} now={now} />
        ) : (
            <p>
                <a href={adminCloseRoomUrl(room.number)} class="action">
                    Close Room…
                </a>
            </p>
        )}
        {room.restricted && (
            <p>
                <a href={adminLiftRestrictionUrl(room.number)} class="action">
                    Lift Restriction…
                </a>
            </p>
        )}
        {room.hasApiKey && (
            <p>
                <a href={adminRemoveApiKeyUrl(room.number)} class="action">
                    Remove API Key…
                </a>
            </p>
        )}
        <h2>Models</h2>
        {models.length === 0 ? (
            <p>No Models</p>
        ) : (
            <ul class="models">
                {models.map((m) => (
                    <li>
                        <Title title={m.title} />
                        {m.takenOff && (
                            <span class="taken-off">
                                taken off{" "}
                                <a href={adminEraseModelUrl(room.number, m.number)} class="action">
                                    Erase Model…
                                </a>
                            </span>
                        )}
                    </li>
                ))}
            </ul>
        )}
    </AdminShell>
);

/** The form of a page that asks the Admin before it does something; for good only once `typed` is typed. */
const Confirm = ({
    action,
    button,
    room,
    typed,
}: {
    action: string;
    button: string;
    room: RoomOverview;
    /** The field's name, what to type into it, and why what was typed is refused, if it is. */
    typed?: { field: string; toType: string; refused?: string };
}) => (
    <form method="post" action={action} class="confirm">
        {typed && (
            <>
                <label for={typed.field}>Type “{typed.toType}” to erase it</label>
                <input
                    id={typed.field}
                    type="text"
                    name={typed.field}
                    autocomplete="off"
                    required
                    aria-invalid={typed.refused ? "true" : undefined}
                    aria-describedby={typed.refused ? `${typed.field}-refused` : undefined}
                />
                {typed.refused && (
                    <p id={`${typed.field}-refused`} class="error">
                        {typed.refused}
                    </p>
                )}
            </>
        )}
        <button type="submit" class="danger">
            {button}
        </button>
        <a href={adminRoomUrl(room.number)} class="action">
            Cancel
        </a>
    </form>
);

/** Asks before a Model is erased: says what will be lost, and wants its Title typed. */
export const AdminEraseModelPage = ({
    room,
    model,
    isWrongTitle = false,
}: ErasingAsked & { isWrongTitle?: boolean }) => (
    <AdminShell title="Erase Model">
        <h1>Erase Model</h1>
        <p>
            In the Room “{room.name}”, the Model “{shownTitle(model.title)}” and its{" "}
            {amount(model.statementCount, "Statement")} will be lost for good.
        </p>
        {model.referring.length > 0 && (
            <p>
                These Models refer to it and will show the Original as removed:{" "}
                {model.referring.map((m) => `“${m.name}”`).join(", ")}.
            </p>
        )}
        <Confirm
            action={adminEraseModelUrl(room.number, model.number)}
            button="Erase Model"
            room={room}
            typed={{
                field: "title",
                toType: shownTitle(model.title),
                refused: isWrongTitle ? "That is not the Title." : undefined,
            }}
        />
    </AdminShell>
);

/** Asks before a Room's API Key is removed. */
export const AdminRemoveApiKeyPage = ({ room }: { room: RoomOverview }) => (
    <AdminShell title="Remove API Key">
        <h1>Remove API Key</h1>
        <p>Remove the API Key of “{room.name}”? Its Statements fail until a Modeler pastes another one.</p>
        <Confirm action={adminRemoveApiKeyUrl(room.number)} button="Remove API Key" room={room} />
    </AdminShell>
);

/** Asks before a Room's restriction is lifted. */
export const AdminLiftRestrictionPage = ({ room }: { room: RoomOverview }) => (
    <AdminShell title="Lift Restriction">
        <h1>Lift Restriction</h1>
        <p>
            Only invited Modelers may enter “{room.name}”. Lift the restriction? Then whoever has a link into the Room
            may enter it again. Do this only if no invited Modeler can get in any more.
        </p>
        <Confirm action={adminLiftRestrictionUrl(room.number)} button="Lift Restriction" room={room} />
    </AdminShell>
);

/** Asks before a Room is closed. */
export const AdminCloseRoomPage = ({ room }: { room: RoomOverview }) => (
    <AdminShell title="Close Room">
        <h1>Close Room</h1>
        <p>
            Close “{room.name}”? Nobody can enter it any more, and its API Key is deleted. You can reopen it for{" "}
            {ERASED_AFTER_DAYS} days. After that, it is erased within a day.
        </p>
        <Confirm action={adminCloseRoomUrl(room.number)} button="Close Room" room={room} />
    </AdminShell>
);

/** Asks before a closed Room is erased: says what will be lost, and wants its name typed. */
export const AdminEraseRoomPage = ({ room, isWrongName = false }: { room: RoomOverview; isWrongName?: boolean }) => (
    <AdminShell title="Erase Room">
        <h1>Erase Room</h1>
        <p>
            “{room.name}” will be lost for good: {amount(room.wallCount, "Wall")}, {amount(room.modelCount, "Model")},{" "}
            {amount(room.statementCount, "Statement")}.
        </p>
        <Confirm
            action={adminEraseRoomUrl(room.number)}
            button="Erase now"
            room={room}
            typed={{
                field: "name",
                toType: room.name,
                refused: isWrongName ? "That is not the Room’s name." : undefined,
            }}
        />
    </AdminShell>
);

/** What the list says of a Statement: the kind of its Failure, never the Failure's own words, or that it is stuck. */
const WHY: Record<FailedOrStuck["why"], string> = {
    noApiKey: "Failed: the Room has no API Key",
    apiKeyRefused: "Failed: Claude refused the API Key",
    outOfCredit: "Failed: the organization behind the API Key can't pay",
    claudeBusy: "Failed: Claude is busy",
    roomClosed: "Failed: the Room was closed meanwhile",
    statement: "Failed: the Statement's own reason",
    stuck: "Stuck",
};

/** The failed and stuck Statements of all Rooms, to look at only. */
export const AdminFailedAndStuckPage = ({ failedAndStuck }: { failedAndStuck: FailedOrStuck[] }) => (
    <AdminShell title="Failed and stuck">
        <h1>Failed and stuck Statements</h1>
        {failedAndStuck.length === 0 ? (
            <p>{NOTHING_FAILED}</p>
        ) : (
            <ul class="rooms">
                {failedAndStuck.map(({ room, title, why, since }) => (
                    <li>
                        <h2>
                            <a href={adminRoomUrl(room.number)}>{room.name}</a>
                        </h2>
                        <p>
                            <Title title={title} />
                        </p>
                        <p>
                            {WHY[why]} · since {since ? <Minute at={since} /> : "before this version"}
                        </p>
                    </li>
                ))}
            </ul>
        )}
    </AdminShell>
);

/** Inputs have at least 16px, or a phone zooms in on them; what is tapped is at least 44px high. */
const STYLE = `
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; line-height: 1.4; color: #222; overflow-wrap: anywhere; }
main { max-width: 40rem; margin: 0 auto; padding: 8px 16px 32px; }
header { display: flex; justify-content: space-between; align-items: center; max-width: 40rem; margin: 0 auto; padding: 8px 16px; }
h1 { margin: 8px 0 16px; font-size: 1.5rem; }
h2 { margin: 24px 0 8px; font-size: 1.1rem; }
a { color: #2f6690; }
header a, h2 a, main p a, .orders a { display: inline-flex; align-items: center; min-height: 44px; }
input, button { min-height: 44px; font: inherit; border-radius: 4px; }
input { min-width: 0; padding: 6px 10px; border: 1px solid #ccc; }
button { padding: 6px 16px; border: 1px solid #2f6690; background: #2f6690; color: #fff; cursor: pointer; }
header button { background: #fff; color: #2f6690; }
:focus-visible { outline: 2px solid #5B8DB8; outline-offset: 2px; }
.error { margin: 0; color: #b00020; }
.login { display: grid; gap: 8px; }
.confirm { display: grid; gap: 8px; margin-top: 16px; justify-items: start; }
.confirm input { width: 100%; }
.actions { display: flex; flex-wrap: wrap; gap: 0 16px; margin: 8px 0; }
.closed { color: #b00020; }
.danger { border-color: #b00020; background: #b00020; }
.action { display: inline-flex; align-items: center; min-height: 44px; }
.search { display: flex; gap: 8px; }
.search input[type="search"] { flex: 1; }
.orders { display: flex; flex-wrap: wrap; gap: 0 16px; margin: 8px 0; }
.orders a[aria-current] { color: inherit; font-weight: 600; text-decoration: none; }
ul { margin: 0; padding: 0; list-style: none; }
.rooms li { padding: 8px 0 12px; border-top: 1px solid #dcdcdc; }
.rooms h2 { margin: 0; }
main p { margin: 2px 0; }
time { white-space: nowrap; }
.models li { display: flex; justify-content: space-between; align-items: center; gap: 12px; min-height: 44px; padding: 4px 0; border-top: 1px solid #dcdcdc; }
.untitled { font-style: italic; }
.taken-off { flex: none; color: #6b6b6b; font-size: .875rem; }
`;
