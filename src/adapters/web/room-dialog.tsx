// The Room dialog (#32): the Room's name, its invite link and who may enter, its read-only link, its API Key, its Walls and its Bounded Contexts with
// their Modules, in one dialog that the Wall page and the Model page both open. Pure, like page.tsx and wall.tsx: the
// web adapter does the I/O. Its script, room.client.js, opens it and copies the links.

import type { Option } from "ts-results-es";
import type { InvitedModeler, RoomAccess } from "../../application/invitations";
import type { ProposeError } from "../../application/ports";
import {
    BOUNDED_CONTEXT_NAME_MAX,
    type BoundedContextInRoom,
    type BoundedContextNameError,
    mayRemove,
    type NameProblem,
    type NotRemovable,
} from "../../domain/bounded-contexts";
import type { NotRemoved } from "../../domain/invitations";
import {
    type ApiKeyError,
    ROOM_NAME_MAX,
    type Room,
    type RoomNameError,
    WALL_NAME_MAX,
    type Wall,
    type WallNameError,
} from "../../domain/room";
import { counted } from "./counted";
import { day } from "./dates";
import { Dialog } from "./dialog";
import type { LoginState } from "./login";
import {
    apiKeyRemoveUrl,
    apiKeyUrl,
    boundedContextNameUrl,
    boundedContextRemoveUrl,
    boundedContextsUrl,
    createReadOnlyLinkUrl,
    inviteUrl,
    liftRestrictionUrl,
    loginUrl,
    moduleNameUrl,
    moduleRemoveUrl,
    modulesUrl,
    newInviteLinkUrl,
    readOnlyUrl,
    removeInvitedUrl,
    removeReadOnlyLinkUrl,
    replaceReadOnlyLinkUrl,
    restrictUrl,
    roomDialogUrl,
    roomNameUrl,
    roomUrl,
    wallNameUrl,
    wallsUrl,
} from "./urls";

export const ROOM_NAME_REFUSED: Record<RoomNameError["reason"], string> = {
    empty: "Give the Room a name.",
    tooLong: `A Room name has at most ${ROOM_NAME_MAX} characters.`,
};

export const WALL_NAME_REFUSED: Record<WallNameError["reason"], string> = {
    empty: "Give the Wall a name.",
    tooLong: `A Wall name has at most ${WALL_NAME_MAX} characters.`,
    taken: "This Room has a Wall of that name already.",
};

export const BOUNDED_CONTEXT_NAME_REFUSED: Record<BoundedContextNameError["reason"], string> = {
    empty: "Give the Bounded Context a name.",
    tooLong: `The name of a Bounded Context has at most ${BOUNDED_CONTEXT_NAME_MAX} characters.`,
    taken: "This Room has a Bounded Context of that name already.",
};

export const MODULE_NAME_REFUSED: Record<NameProblem, string> = {
    empty: "Give the Module a name.",
    tooLong: `The name of a Module has at most ${BOUNDED_CONTEXT_NAME_MAX} characters.`,
    taken: "This Bounded Context has a Module of that name already.",
};

/**
 * Why a Bounded Context was not removed, or, if it is gone, why it was not renamed, chosen or given a Module either;
 * or that a Module of it is gone.
 */
export type BoundedContextNotChanged = NotRemovable["reason"] | "gone" | "moduleGone";

export const BOUNDED_CONTEXT_NOT_CHANGED: Record<BoundedContextNotChanged, string> = {
    hasModels: "A Bounded Context with Models can't be removed.",
    last: "A Room has at least one Bounded Context, so the last one stays.",
    gone: "Someone removed this Bounded Context at the same moment.",
    moduleGone: "Someone removed this Module at the same moment.",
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
    /** Where login is switched off, nothing speaks of restricting. */
    login: LoginState;
}

/** A name the dialog refused: whose it was, what was typed, and why. */
export type RefusedName =
    | { what: "room"; name: string; reason: RoomNameError["reason"] }
    | { what: "wall"; wall: number; name: string; reason: WallNameError["reason"] }
    | { what: "newWall"; name: string; reason: WallNameError["reason"] }
    | { what: "boundedContext"; boundedContext: number; name: string; reason: BoundedContextNameError["reason"] }
    | { what: "newBoundedContext"; name: string; reason: BoundedContextNameError["reason"] }
    | { what: "module"; module: number; name: string; reason: NameProblem }
    | { what: "newModule"; boundedContext: number; name: string; reason: NameProblem };

export interface RoomDialogProps {
    room: Room;
    /** The Room's Walls, in the order they stand. */
    walls: Wall[];
    /** The Room's Bounded Contexts, ordered by number, each with its Modules. */
    boundedContexts: BoundedContextInRoom[];
    /** Who may enter. A full page doesn't have it, because the dialog fetches its body when it opens. */
    access?: ShownAccess;
    refused?: RefusedName;
    /** Why who may enter was not changed. */
    accessNotChanged?: AccessNotChanged;
    /** Whether the invite link was just replaced. Nothing else in the dialog would show it. */
    isInviteLinkNew?: boolean;
    /** Whether the read-only link was just replaced, in the same way. */
    isReadOnlyLinkNew?: boolean;
    /** Why a pasted API Key was not kept. The key is never shown again: it never goes back to a browser (ADR 0004). */
    notKept?: ApiKeyNotKept;
    /** Why a Bounded Context or a Module was not removed or renamed. */
    notChanged?: BoundedContextNotChanged;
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

/** The dialog's sections: Name, Invite, Read-only link, API Key, Walls and Bounded Contexts. */
export const RoomDialogBody = ({
    room,
    walls,
    boundedContexts,
    access,
    accessNotChanged,
    isInviteLinkNew,
    isReadOnlyLinkNew,
    refused,
    notKept,
    notChanged,
}: RoomDialogProps) => (
    <div id="room-dialog-body">
        <h2 id="room-dialog-title">Room</h2>
        <section>
            <h3>Name</h3>
            <NameForm
                id="room-dialog-name"
                url={roomNameUrl(room.id)}
                label="Room name"
                name={room.name}
                maxlength={ROOM_NAME_MAX}
                button="Rename"
                refused={refused?.what === "room" ? { ...refused, text: ROOM_NAME_REFUSED[refused.reason] } : null}
            />
        </section>
        <section>
            <h3>Invite</h3>
            {access ? (
                <Access
                    room={room.id}
                    access={access}
                    notChanged={accessNotChanged}
                    isInviteLinkNew={isInviteLinkNew}
                />
            ) : (
                <p class="note">Loading…</p>
            )}
        </section>
        {access && (
            <section>
                <h3>Read-only link</h3>
                <ReadOnlyLink room={room.id} secret={access.readOnlySecret} isNew={isReadOnlyLinkNew} />
            </section>
        )}
        <ApiKeySection room={room} notKept={notKept ? API_KEY_NOT_KEPT[notKept] : null} />
        <section>
            <h3>Walls</h3>
            <ul>
                {walls.map((w) => (
                    <li>
                        <NameForm
                            id={`room-dialog-wall-${w.number}`}
                            url={wallNameUrl({ room: room.id, wall: w.number })}
                            label={`Name of Wall ${w.name}`}
                            name={w.name}
                            maxlength={WALL_NAME_MAX}
                            button="Rename"
                            refused={
                                refused?.what === "wall" && refused.wall === w.number
                                    ? { ...refused, text: WALL_NAME_REFUSED[refused.reason] }
                                    : null
                            }
                        />
                    </li>
                ))}
            </ul>
            <NameForm
                id="room-dialog-new-wall"
                url={wallsUrl(room.id)}
                label="New Wall's name"
                name=""
                maxlength={WALL_NAME_MAX}
                button="Add Wall"
                refused={refused?.what === "newWall" ? { ...refused, text: WALL_NAME_REFUSED[refused.reason] } : null}
            />
        </section>
        <BoundedContextsSection
            room={room}
            boundedContexts={boundedContexts}
            refused={refused}
            notChanged={notChanged}
        />
    </div>
);

/** What stands for a Modeler who has given no name yet. */
const NO_NAME = "Someone without a name";

/** The invite link, and where login is switched on, who is invited, and restricting the Room or lifting that (#151). */
const Access = ({
    room,
    access: { isRestricted, inviteSecret, readOnlySecret, invited, wouldLoseAccess, login },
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
                        {readOnlySecret.isSome() && " and removes the read-only link"}.
                    </p>
                )}
                <Restriction
                    room={room}
                    isRestricted={isRestricted}
                    wouldLoseAccess={wouldLoseAccess}
                    hasReadOnlyLink={readOnlySecret.isSome()}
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
    isLoggedIn,
}: Pick<RoomAccess, "isRestricted" | "wouldLoseAccess"> & {
    room: string;
    hasReadOnlyLink: boolean;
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
            <button type="submit">Restrict this Room</button>
        </form>
    );
};

/**
 * The Room's Bounded Contexts, each with a form to rename it and a button to remove it. The button is disabled
 * for the last one, and while Models belong to it; then their number stands beside it. Below come its Modules.
 */
const BoundedContextsSection = ({
    room,
    boundedContexts,
    refused,
    notChanged,
}: Pick<RoomDialogProps, "room" | "boundedContexts" | "refused" | "notChanged">) => (
    <section>
        <h3>Bounded Contexts</h3>
        <ul>
            {boundedContexts.map((b) => {
                const ref = { room: room.id, boundedContext: b.number };
                return (
                    <li class="bounded-context">
                        <NameForm
                            id={`room-dialog-bounded-context-${b.number}`}
                            url={boundedContextNameUrl(ref)}
                            label={`Name of Bounded Context ${b.name}`}
                            name={b.name}
                            maxlength={BOUNDED_CONTEXT_NAME_MAX}
                            button="Rename"
                            refused={
                                refused?.what === "boundedContext" && refused.boundedContext === b.number
                                    ? { ...refused, text: BOUNDED_CONTEXT_NAME_REFUSED[refused.reason] }
                                    : null
                            }
                        />
                        <form hx-post={boundedContextRemoveUrl(ref)} {...SWAPS_BODY}>
                            <button
                                type="submit"
                                aria-label={`Remove Bounded Context ${b.name}`}
                                disabled={mayRemove(b, boundedContexts).isErr()}
                            >
                                Remove
                            </button>
                            {counted(b.modelCount, "Model").map((count) => (
                                <span class="count">{count}</span>
                            ))}
                        </form>
                        <Modules room={room} boundedContext={b} refused={refused} />
                    </li>
                );
            })}
        </ul>
        {notChanged && <p class="error">{BOUNDED_CONTEXT_NOT_CHANGED[notChanged]}</p>}
        <NameForm
            id="room-dialog-new-bounded-context"
            url={boundedContextsUrl(room.id)}
            label="New Bounded Context's name"
            name=""
            maxlength={BOUNDED_CONTEXT_NAME_MAX}
            button="Add Bounded Context"
            refused={
                refused?.what === "newBoundedContext"
                    ? { ...refused, text: BOUNDED_CONTEXT_NAME_REFUSED[refused.reason] }
                    : null
            }
        />
    </section>
);

/** The Modules of a Bounded Context, each with a form to rename it and a button to remove it, and a form to add one. */
const Modules = ({
    room,
    boundedContext: { number, name, modules = [] },
    refused,
}: Pick<RoomDialogProps, "room" | "refused"> & { boundedContext: BoundedContextInRoom }) => {
    const context = { room: room.id, boundedContext: number };
    return (
        <div class="modules">
            {modules.length > 0 && (
                <ul aria-label={`Modules of ${name}`}>
                    {modules.map((m) => {
                        const ref = { ...context, module: m.number };
                        return (
                            <li class="module">
                                <NameForm
                                    id={`room-dialog-module-${m.number}`}
                                    url={moduleNameUrl(ref)}
                                    label={`Name of Module ${m.name}`}
                                    name={m.name}
                                    maxlength={BOUNDED_CONTEXT_NAME_MAX}
                                    button="Rename"
                                    refused={
                                        refused?.what === "module" && refused.module === m.number
                                            ? { ...refused, text: MODULE_NAME_REFUSED[refused.reason] }
                                            : null
                                    }
                                />
                                <form hx-post={moduleRemoveUrl(ref)} {...SWAPS_BODY}>
                                    <button type="submit" aria-label={`Remove Module ${m.name}`}>
                                        Remove
                                    </button>
                                </form>
                            </li>
                        );
                    })}
                </ul>
            )}
            <NameForm
                id={`room-dialog-new-module-${number}`}
                url={modulesUrl(context)}
                label={`New Module's name in ${name}`}
                name=""
                maxlength={BOUNDED_CONTEXT_NAME_MAX}
                button="Add Module"
                refused={
                    refused?.what === "newModule" && refused.boundedContext === number
                        ? { ...refused, text: MODULE_NAME_REFUSED[refused.reason] }
                        : null
                }
            />
        </div>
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

/** One name and its button. A refused name stays in the field, with why it was refused beside it. */
const NameForm = ({
    id,
    url,
    label,
    name,
    maxlength,
    button,
    refused,
}: {
    id: string;
    url: string;
    label: string;
    name: string;
    maxlength: number;
    button: string;
    refused: { name: string; text: string } | null;
}) => (
    <form hx-post={url} {...SWAPS_BODY}>
        <input
            id={id}
            name="name"
            value={refused ? refused.name : name}
            required
            maxlength={maxlength}
            autocomplete="off"
            aria-label={label}
            placeholder={name ? undefined : label}
            aria-invalid={refused ? "true" : undefined}
            aria-describedby={refused ? `${id}-refused` : undefined}
        />
        <button type="submit">{button}</button>
        {refused && (
            <p id={`${id}-refused`} class="error">
                {refused.text}
            </p>
        )}
    </form>
);

/** The dialog's look, the same on both pages. */
export const ROOM_DIALOG_STYLE = `
.room-button { font: inherit; padding: 0; border: none; background: none; color: inherit; cursor: pointer; text-align: left; }
.room-button:hover { text-decoration: underline; }
#room-dialog { width: min(520px, 92vw); }
#room-dialog h3 { margin: 16px 0 6px; font-size: .9rem; }
#room-dialog p { margin: 0; }
#room-dialog ul { margin: 0 0 8px; padding: 0; list-style: none; }
#room-dialog li + li { margin-top: 6px; }
#room-dialog form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
#room-dialog input { flex: 1; font: inherit; padding: 4px 8px; border: 1px solid #ccc; border-radius: 4px; }
#room-dialog form:not(.close) button { font: inherit; font-size: .875rem; padding: 4px 10px; border: 1px solid #5B8DB8; border-radius: 4px; background: #fff; color: #5B8DB8; cursor: pointer; }
#room-dialog form:not(.close) button:disabled { border-color: #ccc; color: #6b6b6b; cursor: default; }
#room-dialog .bounded-context, #room-dialog .module { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px; }
#room-dialog .bounded-context > form:first-child, #room-dialog .module > form:first-child { flex: 1; }
#room-dialog .bounded-context form + form { min-height: 2rem; }
#room-dialog .modules { flex-basis: 100%; padding-left: 24px; }
#room-dialog .invited { flex: 1; }
#room-dialog .note { color: #6b6b6b; font-size: .875rem; }
#room-dialog form .note { flex-basis: 100%; }
#room-dialog section > p + form, #room-dialog section > form + form, #room-dialog section > form + p, #room-dialog section > p + p { margin-top: 6px; }
#room-dialog .count { color: #6b6b6b; font-size: .875rem; }
#room-dialog .error { flex-basis: 100%; color: #b00020; font-size: .875rem; }
[data-copy-link].copied { color: #222; }
.no-api-key { font: inherit; font-size: .75rem; font-weight: 600; vertical-align: middle; padding: 2px 8px; border: none; border-radius: 10px; background: #b00020; color: #fff; cursor: pointer; }
#room-dialog .no-api-key-text { color: #b00020; font-weight: 600; }
`;
