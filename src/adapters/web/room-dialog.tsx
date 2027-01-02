// The Room dialog (#32), which the Wall page and the Model page both open. It has two tabs: General, with the Room's
// name and its API Key, and Access, with its invite link, who may enter, its read-only link and its agents. Pure, like page.tsx
// and wall.tsx: the web adapter does the I/O. Its script, room.client.js, opens it, switches its tabs and copies the links.

import type { Option } from "ts-results-es";
import type { InvitedModeler, RoomAccess } from "../../application/invitations";
import type { ProposeError } from "../../application/ports";
import type { NotRemoved } from "../../domain/invitations";
import { type ApiKeyError, ROOM_NAME_MAX, type Room, type RoomNameError } from "../../domain/room";
import { Agents, type AgentsProps } from "./agents";
import { day } from "./dates";
import { Dialog } from "./dialog";
import type { LoginState } from "./login";
import {
    apiKeyRemoveUrl,
    apiKeyUrl,
    createReadOnlyLinkUrl,
    inviteUrl,
    liftRestrictionUrl,
    loginUrl,
    newInviteLinkUrl,
    readOnlyUrl,
    removeInvitedUrl,
    removeReadOnlyLinkUrl,
    replaceReadOnlyLinkUrl,
    restrictUrl,
    roomDialogUrl,
    roomNameUrl,
    roomUrl,
} from "./urls";

export const ROOM_NAME_REFUSED: Record<RoomNameError["reason"], string> = {
    empty: "Give the Room a name.",
    tooLong: `A Room name has at most ${ROOM_NAME_MAX} characters.`,
};

/**
 * Why a pasted API Key was not kept: it was empty, Claude did not take it, or Models of the Room
 * kept changing while it was set.
 */
export type ApiKeyNotKept = ApiKeyError["reason"] | ProposeError["kind"] | "versionConflict";

export const API_KEY_NOT_KEPT: Record<ApiKeyNotKept, string> = {
    empty: "Paste an API Key.",
    apiKeyRefused: "Claude refused this API Key. The old one stays.",
    outOfCredit: "The organization behind this API Key can't pay for Claude right now. The old one stays.",
    claudeBusy:
        "Claude can't be reached right now, so the API Key was not checked. The old one stays. Try again in a moment.",
    statement: "Claude could not check this API Key. The old one stays.",
    versionConflict: "Someone changed a Model of this Room at the same moment. The old API Key stays. Try again.",
};

/** Why who may enter the Room was not changed. */
export type AccessNotChanged = NotRemoved["reason"] | "notLoggedIn";

const ACCESS_NOT_CHANGED: Record<AccessNotChanged, string> = {
    roomIsOpen: "Someone lifted the restriction at the same moment, so nobody was removed.",
    yourself: "You can't remove yourself. Another invited Modeler can.",
    notLoggedIn: "Log in to restrict the Room.",
};

/** Who may enter the Room, as the Modeler who opened the dialog may see and change it. */
export interface ShownAccess extends RoomAccess {
    /** Where login is switched off, nothing speaks of restricting or of agents. */
    login: LoginState;
    agents?: Omit<AgentsProps, "room" | "login">;
}

/** A Room name that was refused: what was typed, and why. */
export interface RefusedRoomName {
    name: string;
    reason: RoomNameError["reason"];
}

/** The dialog's tabs: "general" has the Room's name and API Key, "access" its links and who may enter. */
export type RoomDialogTab = "general" | "access";

const TAB_NAMES: Record<RoomDialogTab, string> = { general: "General", access: "Access" };

export interface RoomDialogProps {
    room: Room;
    /** The open tab. A change answers with the one it was made on. */
    tab?: RoomDialogTab;
    /** Who may enter. A full page doesn't have it, because the dialog fetches its body when it opens. */
    access?: ShownAccess;
    refused?: RefusedRoomName;
    /** Why who may enter was not changed. */
    accessNotChanged?: AccessNotChanged;
    /** Whether the invite link was just replaced. Nothing else in the dialog would show it. */
    isInviteLinkNew?: boolean;
    /** Whether the read-only link was just replaced, in the same way. */
    isReadOnlyLinkNew?: boolean;
    /** Why a pasted API Key was not kept. The key is never shown again: it never goes back to a browser (ADR 0004). */
    notKept?: ApiKeyNotKept;
}

/** The Room's name as a button that opens the Room dialog, fetching its body fresh. */
export const RoomButton = ({ room, children }: { room: Room; children?: unknown }) => (
    <button
        type="button"
        class="room-button"
        data-open-room
        hx-get={roomDialogUrl(room.id)}
        hx-target="#room-dialog-body"
        hx-swap="outerHTML"
    >
        {children ?? room.name}
    </button>
);

/** The id of the field an API Key is pasted into; the badge opens the dialog with the cursor there. */
export const API_KEY_FIELD = "room-dialog-api-key";

/**
 * A button that opens the Room dialog at the API Key section, with the cursor in its paste field:
 * the badge, and "Paste one" in a key failure's message (#32).
 */
export const OpensApiKey = ({
    room,
    class: className,
    children,
}: {
    room: string;
    class: string;
    children: unknown;
}) => (
    <button
        type="button"
        class={className}
        data-open-room
        data-open-api-key
        hx-get={roomDialogUrl(room)}
        hx-target="#room-dialog-body"
        hx-swap="outerHTML"
    >
        {children}
    </button>
);

/**
 * The Room's name, which opens the Room dialog. Without an API Key, or with one Claude refused, a
 * red badge beside it says so, and opens the dialog at the API Key section.
 */
export const RoomName = ({ room }: { room: Room }) => {
    const badge =
        room.apiKey.hint === null ? "No API Key" : room.apiKey.refused ? `API Key ${room.apiKey.hint} refused` : null;
    return (
        <>
            <RoomButton room={room} />
            {badge && (
                <>
                    {" "}
                    <OpensApiKey room={room.id} class="no-api-key">
                        {badge}
                    </OpensApiKey>
                </>
            )}
        </>
    );
};

/** The dialog, closed. The Close button stays while requests swap the body. */
export const RoomDialog = (props: RoomDialogProps) => (
    <Dialog id="room-dialog">
        <RoomDialogBody {...props} />
    </Dialog>
);

/** Each form in the dialog answers with the dialog's body again: with the new names, or saying why not. */
const SWAPS_BODY = { "hx-target": "#room-dialog-body", "hx-swap": "outerHTML" };

/** One tab of the dialog, which shows its panel. Only the open one is in the Tab order; the arrow keys reach the other. */
const TabButton = ({ tab, open, disabled }: { tab: RoomDialogTab; open: RoomDialogTab; disabled?: boolean }) => (
    <button
        type="button"
        role="tab"
        id={`room-dialog-tab-${tab}`}
        aria-controls={`room-dialog-${tab}`}
        aria-selected={tab === open ? "true" : "false"}
        tabindex={tab === open ? undefined : -1}
        disabled={disabled}
    >
        {TAB_NAMES[tab]}
    </button>
);

const TabPanel = ({ tab, open, children }: { tab: RoomDialogTab; open: RoomDialogTab; children: unknown }) => (
    <div role="tabpanel" id={`room-dialog-${tab}`} aria-labelledby={`room-dialog-tab-${tab}`} hidden={tab !== open}>
        {children}
    </div>
);

/** The dialog's tabs: General with Name and API Key, and Access with Invite, Read-only link and Agents. */
export const RoomDialogBody = ({
    room,
    tab = "general",
    access,
    accessNotChanged,
    isInviteLinkNew,
    isReadOnlyLinkNew,
    refused,
    notKept,
}: RoomDialogProps) => (
    <div id="room-dialog-body">
        <h2 id="room-dialog-title">Room</h2>
        <div class="room-tabs" role="tablist" aria-labelledby="room-dialog-title">
            <TabButton tab="general" open={tab} />
            {/* Until the dialog's body is fetched, there is nothing to show on it. */}
            <TabButton tab="access" open={tab} disabled={!access} />
        </div>
        <TabPanel tab="general" open={tab}>
            <section>
                <h3>Name</h3>
                <NameForm room={room} refused={refused} />
            </section>
            <ApiKeySection room={room} notKept={notKept ? API_KEY_NOT_KEPT[notKept] : null} />
        </TabPanel>
        <TabPanel tab="access" open={tab}>
            {access && (
                <>
                    <section>
                        <h3>Invite</h3>
                        <Access
                            room={room.id}
                            access={access}
                            notChanged={accessNotChanged}
                            isInviteLinkNew={isInviteLinkNew}
                        />
                    </section>
                    <section>
                        <h3>Read-only link</h3>
                        <ReadOnlyLink room={room.id} secret={access.readOnlySecret} isNew={isReadOnlyLinkNew} />
                    </section>
                    {access.agents && access.login !== "switchedOff" && (
                        <section>
                            <h3>Agents</h3>
                            <Agents room={room.id} login={access.login} {...access.agents} swaps={SWAPS_BODY} />
                        </section>
                    )}
                </>
            )}
        </TabPanel>
    </div>
);

/** What stands for a Modeler who has given no name yet. */
const NO_NAME = "Someone without a name";

/** The invite link, and where login is switched on, who is invited, and restricting the Room or lifting that (#151). */
const Access = ({
    room,
    access: { isRestricted, inviteSecret, readOnlySecret, invited, wouldLoseAccess, login, agents },
    notChanged,
    isInviteLinkNew,
}: {
    room: string;
    access: ShownAccess;
    notChanged?: AccessNotChanged;
    isInviteLinkNew?: boolean;
}) => (
    <>
        <p>
            {isRestricted
                ? "This Room is restricted: only invited Modelers may enter. Whoever opens the invite link and logs in is invited."
                : "Whoever has a link into this Room may enter."}
        </p>
        <form hx-post={newInviteLinkUrl(room)} {...SWAPS_BODY}>
            <button type="button" data-copy-link={inviteUrl(inviteSecret)}>
                Copy invite link
            </button>
            <button type="submit" title="The old invite link stops working">
                New invite link
            </button>
            {isInviteLinkNew && (
                <p class="note" role="status">
                    This is a new invite link. The old one no longer works.
                </p>
            )}
        </form>
        {login !== "switchedOff" && (
            <>
                {invited.length === 0 ? (
                    <p>Nobody is invited yet. Whoever opens the invite link while logged in is.</p>
                ) : (
                    <>
                        <p>Invited:</p>
                        <ul>
                            {invited.map((modeler) => (
                                <Invited room={room} modeler={modeler} isRestricted={isRestricted} />
                            ))}
                        </ul>
                    </>
                )}
                {isRestricted && (
                    <p class="note">
                        Removing somebody also makes a new invite link
                        {readOnlySecret.isSome() && " and removes the read-only link"}.{" "}
                        {agents && "Their agents are removed too."}
                    </p>
                )}
                <Restriction
                    room={room}
                    isRestricted={isRestricted}
                    wouldLoseAccess={wouldLoseAccess}
                    hasReadOnlyLink={readOnlySecret.isSome()}
                    hasAgents={agents !== undefined && agents.agents.length > 0}
                    isLoggedIn={login === "loggedIn"}
                />
            </>
        )}
        {notChanged && <p class="error">{ACCESS_NOT_CHANGED[notChanged]}</p>}
    </>
);

/** The read-only link, or that there is none, with what it allows (#159). Whoever may enter the Room can change it. */
const ReadOnlyLink = ({ room, secret, isNew }: { room: string; secret: Option<string>; isNew?: boolean }) =>
    secret.isNone() ? (
        <>
            <p>Whoever follows a read-only link sees all Walls and Models of this Room, but can't change anything.</p>
            <form hx-post={createReadOnlyLinkUrl(room)} {...SWAPS_BODY}>
                <button type="submit">Create read-only link</button>
            </form>
        </>
    ) : (
        <>
            <p>
                Anyone who has the read-only link can read this Room without being invited. They see all Walls and
                Models, but can't change anything.
            </p>
            <form hx-post={replaceReadOnlyLinkUrl(room)} {...SWAPS_BODY}>
                <button type="button" data-copy-link={readOnlyUrl(secret.value)}>
                    Copy read-only link
                </button>
                <button type="submit" title="The old read-only link stops working">
                    New read-only link
                </button>
                {isNew && (
                    <p class="note" role="status">
                        This is a new read-only link. The old one no longer works.
                    </p>
                )}
            </form>
            <form hx-post={removeReadOnlyLinkUrl(room)} {...SWAPS_BODY}>
                <button type="submit">Remove read-only link</button>
            </form>
        </>
    );

/** An invited Modeler with the date of the invitation, which tells two of the same name apart. */
const Invited = ({
    room,
    modeler: { number, name, at, isYou },
    isRestricted,
}: {
    room: string;
    modeler: InvitedModeler;
    isRestricted: boolean;
}) => (
    <li>
        <form hx-post={removeInvitedUrl(room, number)} {...SWAPS_BODY}>
            <span class="invited">
                {name.unwrapOr(NO_NAME)}
                {isYou && " (you)"} <span class="count">since {day(at)}</span>
            </span>
            {isRestricted && !isYou && (
                <button type="submit" aria-label={`Remove ${name.unwrapOr(NO_NAME)}`}>
                    Remove
                </button>
            )}
        </form>
    </li>
);

/** Restricts the Room, after saying who loses access by that, or lifts the restriction. */
const Restriction = ({
    room,
    isRestricted,
    wouldLoseAccess,
    hasReadOnlyLink,
    hasAgents,
    isLoggedIn,
}: Pick<RoomAccess, "isRestricted" | "wouldLoseAccess"> & {
    room: string;
    hasReadOnlyLink: boolean;
    hasAgents: boolean;
    isLoggedIn: boolean;
}) => {
    if (isRestricted)
        return (
            <form hx-post={liftRestrictionUrl(room)} {...SWAPS_BODY}>
                <button type="submit">Lift the restriction</button>
            </form>
        );
    if (!isLoggedIn)
        return (
            <p>
                <a href={loginUrl(roomUrl(room))}>Log in</a> to restrict this Room to invited Modelers.
            </p>
        );
    return (
        <form hx-post={restrictUrl(room)} {...SWAPS_BODY}>
            <p>
                If you restrict this Room, only invited Modelers may enter, and you are one of them. Whoever isn't
                logged in would lose access
                {wouldLoseAccess.length > 0 &&
                    `, and so would these visitors: ${wouldLoseAccess.map((name) => name.unwrapOr(NO_NAME)).join(", ")}`}
                .
            </p>
            <p>
                The invite link will be replaced, and the old one will stop working. Send the new one to whoever should
                still get in.
            </p>
            {hasReadOnlyLink && (
                <p>
                    The read-only link will be removed, because somebody who should stay out may have copied it. You can
                    create a new one afterwards.
                </p>
            )}
            {hasAgents && <p>The agents of Modelers who aren't invited will be removed.</p>}
            <button type="submit">Restrict this Room</button>
        </form>
    );
};

/**
 * The Room's API Key: its hint or "No API Key", a field to paste a new one into, and Remove the API
 * Key. Any Modeler may replace or remove it (ADR 0004). The field never shows a key.
 */
const ApiKeySection = ({ room, notKept }: { room: Room; notKept: string | null }) => (
    <section id="room-dialog-api-key-section">
        <h3>API Key</h3>
        <p>
            {room.apiKey.hint === null ? (
                <span class="no-api-key-text">No API Key</span>
            ) : (
                <code>{room.apiKey.hint}</code>
            )}
        </p>
        {room.apiKey.deletedAt && <p>The API Key was deleted after 30 days without use.</p>}
        <form hx-post={apiKeyUrl(room.id)} {...SWAPS_BODY}>
            <input
                id={API_KEY_FIELD}
                name="apiKey"
                type="password"
                required
                autocomplete="off"
                aria-label="API Key"
                placeholder="Paste an API Key"
                aria-invalid={notKept ? "true" : undefined}
                aria-describedby={notKept ? `${API_KEY_FIELD}-not-kept` : undefined}
            />
            <button type="submit">Save</button>
            {notKept && (
                <p id={`${API_KEY_FIELD}-not-kept`} class="error">
                    {notKept}
                </p>
            )}
        </form>
        {room.apiKey.hint !== null && (
            <form hx-post={apiKeyRemoveUrl(room.id)} {...SWAPS_BODY}>
                <button type="submit">Remove the API Key</button>
            </form>
        )}
    </section>
);

/** The Room's name and its button. A refused name stays in the field, with why it was refused beside it. */
const NameForm = ({ room, refused }: { room: Room; refused?: RefusedRoomName }) => (
    <form hx-post={roomNameUrl(room.id)} {...SWAPS_BODY}>
        <input
            id="room-dialog-name"
            name="name"
            value={refused ? refused.name : room.name}
            required
            maxlength={ROOM_NAME_MAX}
            autocomplete="off"
            aria-label="Room name"
            aria-invalid={refused ? "true" : undefined}
            aria-describedby={refused ? "room-dialog-name-refused" : undefined}
        />
        <button type="submit">Rename</button>
        {refused && (
            <p id="room-dialog-name-refused" class="error">
                {ROOM_NAME_REFUSED[refused.reason]}
            </p>
        )}
    </form>
);

/** The dialog's look, the same on both pages. */
export const ROOM_DIALOG_STYLE = `
.room-button { font: inherit; padding: 0; border: none; background: none; color: inherit; cursor: pointer; text-align: left; }
.room-button:hover { text-decoration: underline; }
#room-dialog { width: min(520px, 92vw); }
#room-dialog .room-tabs { display: flex; border-bottom: 1px solid #dcdcdc; }
#room-dialog .room-tabs button { font: inherit; padding: 6px 12px; border: none; border-bottom: 2px solid transparent; border-radius: 0; background: none; color: inherit; cursor: pointer; }
#room-dialog .room-tabs button:hover { border-bottom-color: #dcdcdc; }
#room-dialog .room-tabs button[aria-selected="true"] { border-bottom-color: #5B8DB8; font-weight: 600; }
#room-dialog .room-tabs button:disabled { color: #6b6b6b; cursor: default; }
#room-dialog h3 { margin: 16px 0 6px; font-size: .9rem; }
#room-dialog p { margin: 0; }
#room-dialog ul { margin: 0 0 8px; padding: 0; list-style: none; }
#room-dialog li + li { margin-top: 6px; }
#room-dialog form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
#room-dialog input { flex: 1; font: inherit; padding: 4px 8px; border: 1px solid #ccc; border-radius: 4px; }
#room-dialog form:not(.close) button { font: inherit; font-size: .875rem; padding: 4px 10px; border: 1px solid #5B8DB8; border-radius: 4px; background: #fff; color: #5B8DB8; cursor: pointer; }
#room-dialog form:not(.close) button:disabled { border-color: #ccc; color: #6b6b6b; cursor: default; }
#room-dialog .invited { flex: 1; }
#room-dialog code { overflow-wrap: anywhere; }
#room-dialog .note { color: #6b6b6b; font-size: .875rem; }
#room-dialog form .note { flex-basis: 100%; }
#room-dialog section > p + form, #room-dialog section > form + form, #room-dialog section > form + p, #room-dialog section > p + p { margin-top: 6px; }
#room-dialog .count { color: #6b6b6b; font-size: .875rem; }
#room-dialog .error { flex-basis: 100%; color: #b00020; font-size: .875rem; }
[data-copy-link].copied { color: #222; }
.no-api-key { font: inherit; font-size: .75rem; font-weight: 600; vertical-align: middle; padding: 2px 8px; border: none; border-radius: 10px; background: #b00020; color: #fff; cursor: pointer; }
#room-dialog .no-api-key-text { color: #b00020; font-weight: 600; }
`;
