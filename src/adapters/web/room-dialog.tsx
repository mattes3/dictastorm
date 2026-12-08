// The Room dialog (#32): the Room's name, its invite link, its API Key and its Walls, in one
// dialog that the Wall page and the Model page both open. Pure, like page.tsx and wall.tsx: the
// web adapter does the I/O. Its script, room.client.js, opens it and copies the invite link.

import type { ProposeErrorKind } from "../../application/ports";
import {
    type ApiKeyError,
    ROOM_NAME_MAX,
    type Room,
    type RoomNameError,
    WALL_NAME_MAX,
    type Wall,
    type WallNameError,
} from "../../domain/room";
import { apiKeyRemoveUrl, apiKeyUrl, roomDialogUrl, roomNameUrl, roomUrl, wallNameUrl, wallsUrl } from "./urls";

export const ROOM_NAME_PROBLEM: Record<RoomNameError["reason"], string> = {
    empty: "Give the Room a name.",
    tooLong: `A Room name has at most ${ROOM_NAME_MAX} characters.`,
};

export const WALL_NAME_PROBLEM: Record<WallNameError["reason"], string> = {
    empty: "Give the Wall a name.",
    tooLong: `A Wall name has at most ${WALL_NAME_MAX} characters.`,
    taken: "This Room has a Wall of that name already.",
};

/**
 * Why a pasted API Key was not kept: it was empty, Claude did not take it, or Models of the Room
 * kept changing while it was set.
 */
export type ApiKeyProblem = ApiKeyError["reason"] | ProposeErrorKind | "versionConflict";

export const API_KEY_PROBLEM: Record<ApiKeyProblem, string> = {
    empty: "Paste an API Key.",
    noApiKey: "Paste an API Key.",
    apiKeyRefused: "Claude refused this API Key. The old one stays.",
    outOfCredit: "This API Key is out of credit. The old one stays.",
    claudeBusy:
        "Claude can't be reached right now, so the API Key was not checked. The old one stays. Try again in a moment.",
    statement: "Claude could not check this API Key. The old one stays.",
    versionConflict: "Someone changed a Model of this Room at the same moment. The old API Key stays. Try again.",
};

/**
 * A name or API Key the dialog refused: whose it was, what was typed, and why. A refused API Key
 * is never shown again: the full key never goes back to a browser (ADR 0004).
 */
export type RefusedName =
    | { what: "room"; name: string; problem: RoomNameError["reason"] }
    | { what: "wall"; wall: number; name: string; problem: WallNameError["reason"] }
    | { what: "newWall"; name: string; problem: WallNameError["reason"] }
    | { what: "apiKey"; problem: ApiKeyProblem };

export interface RoomDialogProps {
    room: Room;
    /** The Room's Walls, in the order they stand. */
    walls: Wall[];
    refused?: RefusedName;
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
    <dialog id="room-dialog" aria-labelledby="room-dialog-title">
        <form method="dialog" class="close">
            <button type="submit" aria-label="Close">
                ×
            </button>
        </form>
        <RoomDialogBody {...props} />
    </dialog>
);

/** Each form in the dialog answers with the dialog's body again: with the new names, or saying why not. */
const SWAPS_BODY = { "hx-target": "#room-dialog-body", "hx-swap": "outerHTML" };

/** The dialog's sections: Name, Invite, API Key and Walls. */
export const RoomDialogBody = ({ room, walls, refused }: RoomDialogProps) => (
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
                refused={refused?.what === "room" ? { ...refused, text: ROOM_NAME_PROBLEM[refused.problem] } : null}
            />
        </section>
        <section>
            <h3>Invite</h3>
            <p>
                Whoever has the link may enter.{" "}
                <button type="button" data-copy-invite={roomUrl(room.id)}>
                    Copy invite link
                </button>
            </p>
        </section>
        <ApiKeySection room={room} refused={refused?.what === "apiKey" ? API_KEY_PROBLEM[refused.problem] : null} />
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
                                    ? { ...refused, text: WALL_NAME_PROBLEM[refused.problem] }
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
                refused={refused?.what === "newWall" ? { ...refused, text: WALL_NAME_PROBLEM[refused.problem] } : null}
            />
        </section>
    </div>
);

/**
 * The Room's API Key: its hint or "No API Key", a field to paste a new one into, and Remove the API
 * Key. Any Modeler may replace or remove it (ADR 0004). The field never shows a key.
 */
const ApiKeySection = ({ room, refused }: { room: Room; refused: string | null }) => (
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
                aria-invalid={refused ? "true" : undefined}
                aria-describedby={refused ? `${API_KEY_FIELD}-problem` : undefined}
            />
            <button type="submit">Save</button>
            {refused && (
                <p id={`${API_KEY_FIELD}-problem`} class="error">
                    {refused}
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
            aria-describedby={refused ? `${id}-problem` : undefined}
        />
        <button type="submit">{button}</button>
        {refused && (
            <p id={`${id}-problem`} class="error">
                {refused.text}
            </p>
        )}
    </form>
);

/** The dialog's look, the same on both pages. */
export const ROOM_DIALOG_STYLE = `
.room-button { font: inherit; padding: 0; border: none; background: none; color: inherit; cursor: pointer; text-align: left; }
.room-button:hover { text-decoration: underline; }
#room-dialog { width: min(520px, 92vw); padding: 16px 20px; border: 1px solid #dcdcdc; border-radius: 8px; color: #222; box-shadow: 0 8px 32px rgb(0 0 0 / .18); }
#room-dialog::backdrop { background: rgb(0 0 0 / .15); }
#room-dialog .close { position: absolute; top: 8px; right: 12px; }
#room-dialog .close button { padding: 0 6px; border: none; background: none; color: #6b6b6b; font-size: 1.25rem; }
#room-dialog h2 { margin: 0 0 4px; font-size: 1.1rem; }
#room-dialog h3 { margin: 16px 0 6px; font-size: .9rem; }
#room-dialog p { margin: 0; }
#room-dialog ul { margin: 0 0 8px; padding: 0; list-style: none; }
#room-dialog li + li { margin-top: 6px; }
#room-dialog form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
#room-dialog input { flex: 1; font: inherit; padding: 4px 8px; border: 1px solid #ccc; border-radius: 4px; }
#room-dialog form:not(.close) button { font: inherit; font-size: .875rem; padding: 4px 10px; border: 1px solid #5B8DB8; border-radius: 4px; background: #fff; color: #5B8DB8; cursor: pointer; }
#room-dialog .error { flex-basis: 100%; color: #b00020; font-size: .875rem; }
[data-copy-invite].copied { color: #222; }
.no-api-key { font: inherit; font-size: .75rem; font-weight: 600; vertical-align: middle; padding: 2px 8px; border: none; border-radius: 10px; background: #b00020; color: #fff; cursor: pointer; }
#room-dialog .no-api-key-text { color: #b00020; font-weight: 600; }
`;
