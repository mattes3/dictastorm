// The landing page, where a Modeler starts a Room, and the plain error page. Pure, like page.tsx.

import { raw } from "hono/html";
import { ROOM_NAME_MAX, type RoomNameError } from "../../domain/room";

const PROBLEM: Record<RoomNameError["reason"], string> = {
    empty: "Give the Room a name.",
    tooLong: `A Room name has at most ${ROOM_NAME_MAX} characters.`,
};

const Shell = ({ title, children }: { title: string; children: unknown }) => (
    <>
        {raw("<!DOCTYPE html>")}
        <html lang="en">
            <head>
                <meta charset="utf-8" />
                <title>{title}</title>
                <style>{raw(STYLE)}</style>
            </head>
            <body>{children}</body>
        </html>
    </>
);

/** Starts a Room: its name, then a plain form post, so the browser follows to its first Model. */
export const Landing = ({ name = "", problem }: { name?: string; problem?: RoomNameError["reason"] }) => (
    <Shell title="Dictastorm">
        <main>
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
        <main>
            <h1>Dictastorm</h1>
            <p class="error">{message}</p>
        </main>
    </Shell>
);

const STYLE = `
body { font-family: system-ui, sans-serif; color: #222; margin: 0; }
main { max-width: 36rem; margin: 15vh auto; padding: 0 16px; }
h1 { font-size: 1.5rem; }
form { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
label { flex-basis: 100%; font-size: .875rem; }
input { flex: 1; font: inherit; padding: 6px 8px; border: 1px solid #ccc; border-radius: 4px; }
button { font: inherit; padding: 6px 12px; border: 1px solid #5B8DB8; border-radius: 4px; background: #5B8DB8; color: #fff; cursor: pointer; }
:focus-visible { outline: 2px solid #5B8DB8; outline-offset: 2px; }
.error { color: #b00020; flex-basis: 100%; }
`;
