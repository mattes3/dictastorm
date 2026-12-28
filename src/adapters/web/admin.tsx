// The admin pages (#113): the login, the list of Rooms, one Room, and the failed
// and stuck Statements. Pure, like page.tsx. They show
// names, numbers and dates only: no Room ID, no text of a Statement, no diagram, and no link into a
// Room (ADR 0020). They load no script, and Plausible never tracks them.

import { raw } from "hono/html";
import type { ErasingAsked } from "../../application/admin-service";
import { titleToType } from "../../domain/erasing-models";
import type { FailedOrStuck } from "../../domain/failed-and-stuck";
import type { ActivityOrder, ModelOverview, RoomOverview } from "../../domain/room-overview";
import {
    adminEraseModelUrl,
    adminFailedAndStuckUrl,
    adminLoginUrl,
    adminLogoutUrl,
    adminRemoveApiKeyUrl,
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

const amount = (count: number, what: string) => `${count} ${what}${count === 1 ? "" : "s"}`;

/** When something last happened in the Room, or why nobody can say. */
const LastActivity = ({ room }: { room: RoomOverview }) => {
    if (room.lastActivity)
        return (
            <>
                Last activity{" "}
                <time datetime={room.lastActivity.toISOString()}>{MINUTE.format(room.lastActivity)} UTC</time>
            </>
        );
    return <>{room.statementCount === 0 ? "no Statements yet" : "no activity since before this version"}</>;
};

/** A Room's numbers and dates, the same in the list and on its page. */
const RoomNumbers = ({ room }: { room: RoomOverview }) => (
    <>
        <p>
            {amount(room.modelCount, "Model")} · {amount(room.statementCount, "Statement")}
        </p>
        <p>
            <LastActivity room={room} />
        </p>
        <p>
            Created <time datetime={room.createdAt.toISOString()}>{DAY.format(room.createdAt)}</time>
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

/** The first page: the Rooms in the order asked for, with the search for a name. */
export const AdminRoomsPage = ({
    rooms,
    order,
    search,
    failedAndStuck,
}: {
    rooms: RoomOverview[];
    order: ActivityOrder;
    search: string;
    failedAndStuck: FailedOrStuck[];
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
        {rooms.length === 0 ? (
            <p>{search ? `No Room has “${search}” in its name.` : "There is no Room yet."}</p>
        ) : (
            <ul class="rooms">
                {rooms.map((room) => (
                    <li>
                        <h2>
                            <a href={adminRoomUrl(room.number)}>{room.name}</a>
                        </h2>
                        <RoomNumbers room={room} />
                    </li>
                ))}
            </ul>
        )}
    </AdminShell>
);

/** One Room: its numbers, its Models by Title, and what the Admin can do. */
export const AdminRoomPage = ({ room, models }: { room: RoomOverview; models: ModelOverview[] }) => (
    <AdminShell title={room.name}>
        <h1>{room.name}</h1>
        <RoomNumbers room={room} />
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
                        <span class={m.title ? undefined : "untitled"}>{m.title ?? "Untitled"}</span>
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

/** Asks before a Model is erased: says what will be lost, and wants its Title typed. */
export const AdminEraseModelPage = ({
    room,
    model,
    isWrongTitle = false,
}: ErasingAsked & { isWrongTitle?: boolean }) => (
    <AdminShell title="Erase Model">
        <h1>Erase Model</h1>
        <p>
            In the Room “{room.name}”, the Model “{titleToType(model.title)}” and its{" "}
            {amount(model.statementCount, "Statement")} will be lost for good.
        </p>
        {model.referring.length > 0 && (
            <p>
                These Models refer to it and will show the Original as removed:{" "}
                {model.referring.map((m) => `“${m.name}”`).join(", ")}.
            </p>
        )}
        <form method="post" action={adminEraseModelUrl(room.number, model.number)} class="confirm">
            <label for="title">Type “{titleToType(model.title)}” to erase it</label>
            <input
                id="title"
                type="text"
                name="title"
                autocomplete="off"
                required
                aria-invalid={isWrongTitle ? "true" : undefined}
                aria-describedby={isWrongTitle ? "title-refused" : undefined}
            />
            {isWrongTitle && (
                <p id="title-refused" class="error">
                    That is not the Title.
                </p>
            )}
            <button type="submit" class="danger">
                Erase Model
            </button>
            <a href={adminRoomUrl(room.number)} class="action">
                Cancel
            </a>
        </form>
    </AdminShell>
);

/** Asks before a Room's API Key is removed. */
export const AdminRemoveApiKeyPage = ({ room }: { room: RoomOverview }) => (
    <AdminShell title="Remove API Key">
        <h1>Remove API Key</h1>
        <p>Remove the API Key of “{room.name}”? Its Statements fail until a Modeler pastes another one.</p>
        <form method="post" action={adminRemoveApiKeyUrl(room.number)} class="confirm">
            <button type="submit" class="danger">
                Remove API Key
            </button>
            <a href={adminRoomUrl(room.number)} class="action">
                Cancel
            </a>
        </form>
    </AdminShell>
);

/** What the list says of a Statement: the kind of its Failure, never the Failure's own words, or that it is stuck. */
const WHY: Record<FailedOrStuck["why"], string> = {
    noApiKey: "Failed: the Room has no API Key",
    apiKeyRefused: "Failed: Claude refused the API Key",
    outOfCredit: "Failed: the organization behind the API Key can't pay",
    claudeBusy: "Failed: Claude is busy",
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
                        <p class={title ? undefined : "untitled"}>{title ?? "Untitled"}</p>
                        <p>
                            {WHY[why]} · since{" "}
                            {since ? (
                                <time datetime={since.toISOString()}>{MINUTE.format(since)} UTC</time>
                            ) : (
                                "before this version"
                            )}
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
.danger { border-color: #b00020; background: #b00020; }
.action { display: inline-flex; align-items: center; min-height: 44px; }
.search { display: flex; gap: 8px; }
.search input[type="search"] { flex: 1; }
.orders { display: flex; flex-wrap: wrap; gap: 0 16px; margin: 8px 0; }
.orders a[aria-current] { color: inherit; font-weight: 600; text-decoration: none; }
ul { margin: 0; padding: 0; list-style: none; }
.rooms li { padding: 4px 0 12px; border-top: 1px solid #dcdcdc; }
.rooms h2 { margin: 0; }
main p { margin: 2px 0; }
.models li { display: flex; justify-content: space-between; align-items: center; gap: 12px; min-height: 44px; border-top: 1px solid #dcdcdc; }
.untitled { font-style: italic; }
.taken-off { flex: none; color: #6b6b6b; font-size: .875rem; }
`;
