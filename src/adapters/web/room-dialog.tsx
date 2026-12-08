// The Room dialog (#32): the Room's name, its invite link and its Walls, in one dialog that the
// Wall page and the Model page both open. Pure, like page.tsx and wall.tsx: the web adapter does
// the I/O. Its script, room.client.js, opens it and copies the invite link.

import {
    ROOM_NAME_MAX,
    type Room,
    type RoomNameError,
    WALL_NAME_MAX,
    type Wall,
    type WallNameError,
} from "../../domain/room";
import { roomDialogUrl, roomNameUrl, roomUrl, wallNameUrl, wallsUrl } from "./urls";

export const ROOM_NAME_PROBLEM: Record<RoomNameError["reason"], string> = {
    empty: "Give the Room a name.",
    tooLong: `A Room name has at most ${ROOM_NAME_MAX} characters.`,
};

export const WALL_NAME_PROBLEM: Record<WallNameError["reason"], string> = {
    empty: "Give the Wall a name.",
    tooLong: `A Wall name has at most ${WALL_NAME_MAX} characters.`,
    taken: "This Room has a Wall of that name already.",
};

/** A name the dialog refused: whose it was, what was typed, and why. */
export type RefusedName =
    | { what: "room"; name: string; problem: RoomNameError["reason"] }
    | { what: "wall"; wall: number; name: string; problem: WallNameError["reason"] }
    | { what: "newWall"; name: string; problem: WallNameError["reason"] };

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

/** The dialog's sections: Name, Invite and Walls. The API Key section comes with its own slice. */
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
`;
