// PROTOTYPE, throw away. Answers "The Room's own chrome" (issue #32, map #15):
// three variants of the Room's controls on the Wall page and the Model page, switchable via `?variant=`.
// Run: `bun run prototype:room-chrome`, then open http://localhost:3002/.
// Stub Room in memory; nothing is saved, no Claude. The Model page is the real `Page` with the chrome added.

import { Hono } from "hono";
import { raw } from "hono/html";
import HTMX from "htmx.org/dist/htmx.min.js" with { type: "text" };
import { diagramHint, Page, type View, viewPuml } from "./page";
import SCRIPT from "./page.client.js" with { type: "text" };
import { renderSvg } from "./plantuml";
import type { State, Statement } from "./state";
import { loadState } from "./store";

const PORT = 3002;
const ROOM = "Qk3v9xYb7TzR2mLp8sWc1A";
const VARIANTS = { A: "Breadcrumb bar", B: "Room rail", C: "Room dialog" } as const;
type Variant = keyof typeof VARIANTS;
type KeyState = "none" | "set" | "refused";
type Order = "alphabetic" | "oldest first" | "newest first";

// ---------- the stub Room ----------

interface StubModel {
    id: number;
    title: string | null;
    statements: number;
    created: number;
}
interface StubWall {
    id: number;
    name: string;
    order: Order;
    models: number[];
}
interface TakenOff {
    model: number;
    wall: number;
    position: number;
    at: number;
}

const room = {
    name: "Payments workshop",
    nextModel: 8,
    walls: [
        { id: 1, name: "default", order: "alphabetic", models: [1, 2, 3, 4] },
        { id: 2, name: "Checkout", order: "alphabetic", models: [5, 6] },
        { id: 3, name: "Refunds", order: "newest first", models: [7] },
    ] as StubWall[],
    takenOff: [] as TakenOff[],
    key: "set" as KeyState,
};
const models = new Map<number, StubModel>(
    (
        [
            [1, "Ticket booking", 2],
            [2, "Refund a payment", 14],
            [3, null, 0],
            [4, "Monthly invoicing", 31],
            [5, "Cart checkout", 9],
            [6, "Fraud check", 5],
            [7, "Chargeback handling", 22],
        ] as const
    ).map(([id, title, statements]) => [id, { id, title, statements, created: id }]),
);

const KEY_HINT = "sk-ant-api03-R2D…igAA";
const wallOf = (model: number) => room.walls.find((w) => w.models.includes(model)) ?? room.walls[0]!;
const titleOf = (m: StubModel) => m.title ?? "Untitled Model";
const collator = new Intl.Collator(undefined, { sensitivity: "base" });
function sorted(wall: StubWall): StubModel[] {
    const ms = wall.models.map((n) => models.get(n)!);
    if (wall.order === "oldest first") return ms.sort((a, b) => a.created - b.created);
    if (wall.order === "newest first") return ms.sort((a, b) => b.created - a.created);
    return ms.sort((a, b) =>
        a.title && b.title
            ? collator.compare(a.title, b.title) || a.created - b.created
            : a.title
              ? -1
              : b.title
                ? 1
                : a.created - b.created,
    );
}
const wallUrl = (w: number) => `/rooms/${ROOM}/walls/${w}`;
const modelUrl = (m: number) => `/rooms/${ROOM}/models/${m}`;

// ---------- the chrome, per variant ----------

interface Ctx {
    variant: Variant;
    wall: StubWall;
    model: StubModel | null;
    /** A one-line message with Undo, after the last action. */
    toast: { text: string; undo: string } | null;
}

const KeyField = ({ autofocus = false }: { autofocus?: boolean }) => (
    <form method="post" action="/proto/key" class="key-form">
        <label>
            {room.key === "none" ? "Paste the Room's API Key" : "Replace the API Key"}
            <input name="key" placeholder="sk-ant-api03-…" autocomplete="off" autofocus={autofocus} />
        </label>
        <button type="submit">Save</button>
        <small>Checked with Claude before saving. Every Model in this Room uses it.</small>
        {room.key !== "none" && (
            <button type="submit" formaction="/proto/key/remove" class="danger">
                Remove the API Key
            </button>
        )}
    </form>
);

const KeyBadge = () =>
    room.key === "none" ? (
        <span class="badge bad">No API Key</span>
    ) : room.key === "refused" ? (
        <span class="badge bad" title="Claude refused it">
            API Key {KEY_HINT} refused
        </span>
    ) : (
        <span class="badge">
            API Key <code>{KEY_HINT}</code>
        </span>
    );

const CopyLink = () => (
    <button type="button" data-copy-link={`/rooms/${ROOM}`}>
        Copy invite link
    </button>
);

const Toast = ({ ctx }: { ctx: Ctx }) =>
    ctx.toast && (
        <p class="toast" role="status">
            {ctx.toast.text}
            <form method="post" action={ctx.toast.undo}>
                <button type="submit">Undo</button>
            </form>
        </p>
    );

const OrderSelect = ({ wall }: { wall: StubWall }) => (
    <form method="post" action={`/proto/walls/${wall.id}/order`} class="order">
        <label>
            Order{" "}
            <select name="order" onchange="this.form.submit()">
                {(["alphabetic", "oldest first", "newest first"] as Order[]).map((o) => (
                    <option selected={o === wall.order}>{o}</option>
                ))}
            </select>
        </label>
    </form>
);

const AddWall = () => (
    <form method="post" action="/proto/walls" class="inline-form">
        <input name="name" placeholder="New Wall's name" required maxlength={80} />
        <button type="submit">Add Wall</button>
    </form>
);

const Rename = ({ action, value, label }: { action: string; value: string; label: string }) => (
    <form method="post" action={action} class="inline-form">
        <input name="name" value={value} aria-label={label} required maxlength={80} />
        <button type="submit">Rename</button>
    </form>
);

// --- A: a breadcrumb bar on every page; popovers; only the last action can be undone ---

const ChromeA = ({ ctx }: { ctx: Ctx }) => (
    <div class="bar-a">
        <span class="brand">Dictastorm</span>
        <button type="button" popovertarget="a-room" class="crumb">
            {room.name} ✎
        </button>
        <span class="sep">/</span>
        <button type="button" popovertarget="a-walls" class="crumb">
            {ctx.wall.name} ▾
        </button>
        {ctx.model && (
            <>
                <span class="sep">/</span>
                <span class="crumb here">{titleOf(ctx.model)}</span>
            </>
        )}
        <span class="spacer" />
        <CopyLink />
        <button type="button" popovertarget="a-key" class="crumb">
            <KeyBadge /> ▾
        </button>
        <div popover id="a-room" class="pop">
            <Rename action="/proto/room/rename" value={room.name} label="Room name" />
        </div>
        <div popover id="a-walls" class="pop">
            <ul class="wall-list">
                {room.walls.map((w) => (
                    <li>
                        <a href={wallUrl(w.id)} aria-current={w.id === ctx.wall.id ? "page" : undefined}>
                            {w.name}
                        </a>{" "}
                        <span class="muted">{w.models.length}</span>
                    </li>
                ))}
            </ul>
            <hr />
            <Rename action={`/proto/walls/${ctx.wall.id}/rename`} value={ctx.wall.name} label="This Wall's name" />
            <AddWall />
        </div>
        <div popover id="a-key" class="pop" data-key-ui>
            <KeyField />
        </div>
    </div>
);

const WallA = ({ ctx }: { ctx: Ctx }) => (
    <main class="wall-page">
        <div class="wall-head">
            <h1>{ctx.wall.name}</h1>
            <OrderSelect wall={ctx.wall} />
        </div>
        <Toast ctx={ctx} />
        <Paintings wall={ctx.wall} newModel="frame" />
    </main>
);

// --- B: a rail on the left on every page; Walls and their Models in it; any taken-off Model can go back ---

const ChromeB = ({ ctx }: { ctx: Ctx }) => (
    <nav class="rail-b">
        <details class="room-name">
            <summary>
                <strong>{room.name}</strong> <span class="muted">✎</span>
            </summary>
            <Rename action="/proto/room/rename" value={room.name} label="Room name" />
        </details>
        <h2>Walls</h2>
        <ul class="walls">
            {room.walls.map((w) => (
                <li>
                    <a href={wallUrl(w.id)} aria-current={w.id === ctx.wall.id && !ctx.model ? "page" : undefined}>
                        {w.name} <span class="muted">{w.models.length}</span>
                    </a>
                    {w.id === ctx.wall.id && (
                        <ul class="models">
                            {sorted(w).map((m) => (
                                <li>
                                    <a href={modelUrl(m.id)} aria-current={m.id === ctx.model?.id ? "page" : undefined}>
                                        {titleOf(m)}
                                    </a>
                                </li>
                            ))}
                        </ul>
                    )}
                </li>
            ))}
        </ul>
        <details>
            <summary class="muted">+ Add Wall</summary>
            <AddWall />
        </details>
        <details>
            <summary class="muted">Taken off ({room.takenOff.length})</summary>
            {room.takenOff.length === 0 && <p class="muted">Nothing taken off.</p>}
            <ul class="taken-off">
                {room.takenOff.map((t) => (
                    <li>
                        <a href={modelUrl(t.model)}>{titleOf(models.get(t.model)!)}</a>{" "}
                        <span class="muted">from {room.walls.find((w) => w.id === t.wall)?.name}</span>
                        <form method="post" action={`/proto/models/${t.model}/hang-back`}>
                            <button type="submit">Hang back</button>
                        </form>
                    </li>
                ))}
            </ul>
        </details>
        <div class="rail-foot">
            <CopyLink />
            <details data-key-ui open={room.key !== "set"}>
                <summary>
                    <KeyBadge />
                </summary>
                <KeyField />
            </details>
        </div>
    </nav>
);

const WallB = ({ ctx }: { ctx: Ctx }) => (
    <main class="wall-page">
        <div class="wall-head">
            <h1>{ctx.wall.name}</h1>
            <form method="post" action={`/proto/walls/${ctx.wall.id}/order`} class="segmented">
                {(["alphabetic", "oldest first", "newest first"] as Order[]).map((o) => (
                    <button type="submit" name="order" value={o} aria-pressed={o === ctx.wall.order}>
                        {o}
                    </button>
                ))}
            </form>
            <details>
                <summary class="muted">Rename</summary>
                <Rename action={`/proto/walls/${ctx.wall.id}/rename`} value={ctx.wall.name} label="Wall name" />
            </details>
            <span class="spacer" />
            <form method="post" action={`/proto/walls/${ctx.wall.id}/models`}>
                <button type="submit" class="primary">
                    New Model
                </button>
            </form>
        </div>
        <Paintings wall={ctx.wall} newModel="none" />
    </main>
);

// --- C: almost no chrome; the Room's settings in one dialog; Walls as tabs; taken-off Models at the end of their Wall ---

const RoomDialog = () => (
    <dialog id="c-room" class="room-dialog">
        <form method="dialog" class="close">
            <button type="submit" aria-label="Close">
                ×
            </button>
        </form>
        <h2>Room</h2>
        <section>
            <h3>Name</h3>
            <Rename action="/proto/room/rename" value={room.name} label="Room name" />
        </section>
        <section>
            <h3>Invite</h3>
            <p>
                Whoever has the link may enter. <CopyLink />
            </p>
        </section>
        <section id="c-key" data-key-ui>
            <h3>
                API Key <KeyBadge />
            </h3>
            <KeyField />
        </section>
        <section>
            <h3>Walls</h3>
            {room.walls.map((w) => (
                <Rename action={`/proto/walls/${w.id}/rename`} value={w.name} label={`Name of Wall ${w.id}`} />
            ))}
            <AddWall />
        </section>
    </dialog>
);

const ChromeC = ({ ctx }: { ctx: Ctx }) =>
    ctx.model ? (
        <div class="bar-c">
            <a href={wallUrl(ctx.wall.id)}>← {ctx.wall.name}</a>
            <span class="muted">in</span>
            <button type="button" data-open-room>
                {room.name}
            </button>
            {room.key !== "set" && (
                <button type="button" data-paste-key class="badge-button">
                    <KeyBadge />
                </button>
            )}
            <RoomDialog />
        </div>
    ) : (
        <RoomDialog />
    );

const WallC = ({ ctx }: { ctx: Ctx }) => {
    const taken = room.takenOff.filter((t) => t.wall === ctx.wall.id);
    return (
        <main class="wall-page c">
            <div class="wall-head">
                <h1>
                    <button type="button" data-open-room class="room-title">
                        {room.name}
                    </button>
                </h1>
                <span class="spacer" />
                {room.key !== "set" && (
                    <button type="button" data-paste-key class="badge-button">
                        <KeyBadge />
                    </button>
                )}
                <button type="button" data-open-room>
                    Room…
                </button>
            </div>
            <nav class="wall-tabs">
                {room.walls.map((w) => (
                    <a href={wallUrl(w.id)} aria-current={w.id === ctx.wall.id ? "page" : undefined}>
                        {w.name} <span class="count">{w.models.length}</span>
                    </a>
                ))}
                <details class="add-tab">
                    <summary>+</summary>
                    <AddWall />
                </details>
                <span class="spacer" />
                <OrderSelect wall={ctx.wall} />
                <form method="post" action={`/proto/walls/${ctx.wall.id}/models`}>
                    <button type="submit" class="primary">
                        New Model
                    </button>
                </form>
            </nav>
            <Toast ctx={ctx} />
            <Paintings wall={ctx.wall} newModel="none" />
            {taken.length > 0 && (
                <section class="taken-off-c">
                    <h2 class="muted">Taken off this Wall</h2>
                    <ul>
                        {taken.map((t) => (
                            <li>
                                <a href={modelUrl(t.model)}>{titleOf(models.get(t.model)!)}</a>
                                <form method="post" action={`/proto/models/${t.model}/hang-back`}>
                                    <button type="submit">Hang back</button>
                                </form>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </main>
    );
};

// ---------- shared: the paintings ----------

const Paintings = ({ wall, newModel }: { wall: StubWall; newModel: "frame" | "none" }) => (
    <ul class="paintings">
        {sorted(wall).map((m) => (
            <li class="painting">
                <a href={modelUrl(m.id)} class="thumbs">
                    <img src="/proto/thumb/time.svg" alt="Time-based View" />
                    <img src="/proto/thumb/responsibility.svg" alt="Responsibility-based View" />
                </a>
                <a href={modelUrl(m.id)} class={m.title ? "title" : "title muted"}>
                    {titleOf(m)}
                </a>
                <span class="muted">
                    {m.statements} Statement{m.statements === 1 ? "" : "s"}
                </span>
                <form method="post" action={`/proto/models/${m.id}/take-off`} class="take-off">
                    <button type="submit" title="Take off the Wall">
                        Take off
                    </button>
                </form>
            </li>
        ))}
        {newModel === "frame" && (
            <li class="painting new">
                <form method="post" action={`/proto/walls/${wall.id}/models`}>
                    <button type="submit">+ New Model</button>
                </form>
            </li>
        )}
    </ul>
);

const CHROME = { A: ChromeA, B: ChromeB, C: ChromeC };
const WALL = { A: WallA, B: WallB, C: WallC };

// ---------- the switcher, outside the design ----------

const Switcher = ({ variant, path }: { variant: Variant; path: string }) => {
    const keys = Object.keys(VARIANTS) as Variant[];
    const i = keys.indexOf(variant);
    const at = (k: Variant) => `${path}?variant=${k}`;
    const prev = keys[(i + keys.length - 1) % keys.length]!;
    const next = keys[(i + 1) % keys.length]!;
    return (
        <div id="proto-switcher" data-prev={at(prev)} data-next={at(next)}>
            <a href={at(prev)}>←</a>
            <strong>
                {variant} ({VARIANTS[variant]})
            </strong>
            <a href={at(next)}>→</a>
            <span>│ API Key:</span>
            {(["none", "set", "refused"] as KeyState[]).map((k) => (
                <form method="post" action={`/proto/key-state/${k}`}>
                    <button type="submit" aria-pressed={room.key === k}>
                        {k}
                    </button>
                </form>
            ))}
        </div>
    );
};

const PROTO_SCRIPT = `
document.addEventListener("click", (e) => {
  const copy = e.target.closest("[data-copy-link]");
  if (copy) { navigator.clipboard.writeText(location.origin + copy.dataset.copyLink); copy.textContent = "Copied"; }
  if (e.target.closest("[data-open-room]")) document.getElementById("c-room")?.showModal();
  if (e.target.closest('a[href="#paste-key"], [data-paste-key]')) {
    e.preventDefault();
    const ui = document.querySelector("[data-key-ui]");
    if (!ui) return;
    if (ui.closest("dialog")) ui.closest("dialog").showModal();
    else if (ui.hasAttribute("popover")) ui.showPopover();
    else if (ui.tagName === "DETAILS") ui.open = true;
    ui.scrollIntoView({ block: "nearest" });
    ui.querySelector("input")?.focus();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select, [contenteditable]")) return;
  const s = document.getElementById("proto-switcher");
  if (e.key === "ArrowLeft") location.href = s.dataset.prev;
  if (e.key === "ArrowRight") location.href = s.dataset.next;
});
`;

const CHROME_STYLE = `
:root { --text: #222; --muted: #6b6b6b; --line: #dcdcdc; --surface: #fff; --accent: #5B8DB8; --danger: #b00020; }
.muted { color: var(--muted); }
.spacer { flex: 1; }
.badge { font-size: .8rem; padding: 1px 8px; border: 1px solid var(--line); border-radius: 10px; white-space: nowrap; }
.badge.bad { color: var(--danger); border-color: var(--danger); }
.badge code { font-size: .75rem; }
.pop { margin: 0; inset: auto; top: 40px; padding: 12px 16px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); box-shadow: 0 4px 16px rgb(0 0 0 / .1); min-width: 280px; }
#a-key { right: 16px; } #a-room, #a-walls { left: 120px; }
.key-form { display: grid; gap: 6px; font-size: .875rem; }
.key-form label { display: grid; gap: 4px; }
.key-form input, .inline-form input { font: inherit; padding: 4px 8px; border: 1px solid var(--line); border-radius: 4px; }
.key-form .danger { justify-self: start; }
.inline-form { display: flex; gap: 6px; margin: 6px 0; }
.inline-form input { flex: 1; }
button { font: inherit; font-size: .875rem; padding: 3px 10px; border: 1px solid var(--line); border-radius: 4px; background: var(--surface); color: var(--text); cursor: pointer; }
button.primary { background: var(--accent); color: #fff; border-color: var(--accent); }
button.danger { color: var(--danger); }
.toast { display: inline-flex; gap: 8px; align-items: center; margin: 8px 0; padding: 6px 12px; background: #f3f3f3; border-radius: 6px; font-size: .875rem; }
.toast form { display: inline; }
/* A */
.bar-a { flex: none; display: flex; align-items: center; gap: 6px; padding: 6px 16px; background: #2b2f36; color: #eee; font-size: .875rem; }
.bar-a .brand { font-weight: 700; margin-right: 8px; }
.bar-a .crumb { background: transparent; color: #eee; border-color: transparent; }
.bar-a .crumb:hover { border-color: #666; }
.bar-a .here { padding: 3px 10px; font-weight: 600; }
.bar-a .sep { color: #888; }
.bar-a > button[data-copy-link] { background: transparent; color: #eee; border-color: #666; }
.bar-a .badge { color: #eee; border-color: #888; } .bar-a .badge.bad { color: #ff8a9b; border-color: #ff8a9b; }
.wall-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.wall-list a[aria-current] { font-weight: 700; }
/* B */
body.v-B { flex-direction: row; }
body.v-B > .proto-page { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.rail-b { flex: none; width: 240px; overflow: auto; display: flex; flex-direction: column; gap: 6px; padding: 12px; background: #f6f6f4; border-right: 1px solid var(--line); font-size: .875rem; }
.rail-b h2 { font-size: .75rem; text-transform: uppercase; color: var(--muted); margin: 12px 0 0; }
.rail-b ul { list-style: none; margin: 0; padding: 0; }
.rail-b a { color: var(--text); text-decoration: none; display: block; padding: 2px 6px; border-radius: 4px; }
.rail-b a[aria-current] { background: color-mix(in srgb, var(--accent) 18%, transparent); font-weight: 600; }
.rail-b .models { padding-left: 12px; border-left: 2px solid var(--line); margin: 2px 0 6px 8px; }
.rail-b .taken-off li { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 4px 0; }
.rail-foot { margin-top: auto; display: grid; gap: 8px; border-top: 1px solid var(--line); padding-top: 8px; }
.segmented { display: inline-flex; } .segmented button { border-radius: 0; margin-left: -1px; } .segmented button[aria-pressed="true"] { background: #e8eef5; font-weight: 600; }
/* C */
.bar-c { flex: none; display: flex; align-items: center; gap: 8px; padding: 8px 16px 0; font-size: .875rem; }
.bar-c a { color: var(--accent); text-decoration: none; }
.bar-c button { border-color: transparent; padding: 1px 4px; }
.badge-button { border: none; padding: 0; background: transparent; } .badge-button:hover .badge { background: #fdecef; }
.room-title { font-size: 1.5rem; font-weight: 700; border-color: transparent; padding: 0; }
.wall-tabs { display: flex; align-items: center; gap: 4px; border-bottom: 1px solid var(--line); margin-bottom: 16px; }
.wall-tabs > a { padding: 6px 14px; border: 1px solid transparent; border-bottom: none; border-radius: 6px 6px 0 0; color: var(--muted); text-decoration: none; margin-bottom: -1px; }
.wall-tabs > a[aria-current] { border-color: var(--line); background: var(--surface); color: var(--text); font-weight: 600; }
.wall-tabs .count { font-size: .75rem; border: 1px solid var(--line); border-radius: 8px; padding: 0 6px; }
.add-tab summary { list-style: none; cursor: pointer; padding: 6px 10px; color: var(--muted); }
.add-tab[open] { position: relative; } .add-tab[open] form { position: absolute; z-index: 2; background: var(--surface); padding: 8px; border: 1px solid var(--line); border-radius: 6px; width: 300px; }
.room-dialog { width: min(520px, 92vw); border: 1px solid var(--line); border-radius: 8px; padding: 16px 20px; }
.room-dialog .close { position: absolute; right: 12px; top: 8px; } .room-dialog .close button { border: none; font-size: 1.2rem; }
.room-dialog h3 { font-size: .9rem; margin: 14px 0 4px; display: flex; gap: 8px; align-items: center; }
.taken-off-c { margin-top: 24px; } .taken-off-c h2 { font-size: .85rem; font-weight: 600; } .taken-off-c ul { list-style: none; padding: 0; display: flex; gap: 16px; flex-wrap: wrap; }
.taken-off-c li { display: flex; gap: 6px; align-items: center; opacity: .7; }
/* the Wall */
.wall-page { flex: 1; overflow: auto; padding: 16px 24px; }
.wall-head { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; flex-wrap: wrap; }
.wall-head h1 { margin: 0; font-size: 1.5rem; }
.paintings { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 24px; }
.painting { position: relative; display: grid; gap: 4px; padding: 10px; border: 6px solid #e9e4da; box-shadow: 0 2px 6px rgb(0 0 0 / .12); background: #fff; }
.painting .thumbs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; height: 120px; }
.painting img { width: 100%; height: 120px; object-fit: contain; border: 1px solid #eee; background: #fafafa; }
.painting .title { font-weight: 600; color: var(--text); text-decoration: none; }
.painting .take-off { position: absolute; top: 4px; right: 4px; opacity: 0; } .painting:hover .take-off { opacity: 1; }
.painting.new { display: flex; align-items: center; justify-content: center; min-height: 190px; border-style: dashed; box-shadow: none; }
#proto-switcher { position: fixed; left: 50%; bottom: 16px; transform: translateX(-50%); z-index: 99; display: flex; gap: 8px; align-items: center; padding: 6px 14px; border-radius: 20px; background: #111; color: #fff; font: 13px system-ui; box-shadow: 0 4px 16px rgb(0 0 0 / .4); }
#proto-switcher a { color: #fff; text-decoration: none; font-weight: 700; padding: 0 4px; }
#proto-switcher form { display: inline; } #proto-switcher button { font-size: 12px; padding: 1px 8px; background: #333; color: #fff; border-color: #555; }
#proto-switcher button[aria-pressed="true"] { background: #fff; color: #111; }
`;

// ---------- the pages ----------

const WallPage = ({ ctx, path }: { ctx: Ctx; path: string }) => {
    const Chrome = CHROME[ctx.variant];
    const Wall = WALL[ctx.variant];
    return (
        <>
            {raw("<!DOCTYPE html>")}
            <html lang="en">
                <head>
                    <meta charset="utf-8" />
                    <title>
                        {ctx.wall.name} · {room.name}
                    </title>
                    <style>
                        {raw(
                            `html,body{height:100%;margin:0} body{display:flex;flex-direction:column;font-family:system-ui,sans-serif;color:#222} .proto-page{display:flex;flex-direction:column;flex:1;min-height:0}${CHROME_STYLE}`,
                        )}
                    </style>
                </head>
                <body class={`v-${ctx.variant}`}>
                    {ctx.variant === "B" && <Chrome ctx={ctx} />}
                    <div class="proto-page">
                        {ctx.variant !== "B" && <Chrome ctx={ctx} />}
                        <Wall ctx={ctx} />
                    </div>
                    <Switcher variant={ctx.variant} path={path} />
                    <script>{raw(PROTO_SCRIPT)}</script>
                </body>
            </html>
        </>
    );
};

const FAILURES: Record<Exclude<KeyState, "set">, string> = {
    none: "This Room has no API Key. Paste one, and this Model goes on by itself.",
    refused: `Claude refused the API Key ${KEY_HINT}. Paste a new one, and this Model goes on by itself.`,
};

async function modelPage(ctx: Ctx, path: string): Promise<string> {
    const base = await loadState();
    const state: State = { model: { ...base.model }, statements: [...base.statements] };
    if (room.key !== "set") {
        const failed: Statement = {
            id: "proto-failed",
            text: "The cashier refunds the payment.",
            status: "failed",
            summary: null,
            error: FAILURES[room.key],
            modelBefore: null,
        };
        state.statements.push(failed);
    }
    const view: View = "time";
    const rendered = diagramHint(state, view) ? null : await renderSvg(viewPuml(state, view)).then((svg) => ({ svg }));
    let html = await (<Page state={state} view={view} rendered={rendered} />).toString();
    const Chrome = CHROME[ctx.variant];
    const chrome = await (<Chrome ctx={ctx} />).toString();
    const toast = ctx.variant === "A" && ctx.toast ? await (<Toast ctx={ctx} />).toString() : "";
    const switcher = await (<Switcher variant={ctx.variant} path={path} />).toString();
    html = html
        .replace("</head>", `<style>${CHROME_STYLE}</style></head>`)
        .replace(
            "<body>",
            ctx.variant === "B"
                ? `<body class="v-B">${chrome}<div class="proto-page">`
                : `<body class="v-${ctx.variant}">${chrome}`,
        )
        .replace(/(Paste (?:one|a new one))/, '<a href="#paste-key">$1</a>')
        .replace(
            '<button type="button" class="danger" hx-post="/new" hx-target="#statements" hx-swap="outerHTML">',
            `<button type="submit" class="danger" form="proto-new">`,
        )
        .replace(
            "</body>",
            `${ctx.variant === "B" ? "</div>" : ""}${toast}<form id="proto-new" method="post" action="/proto/walls/${ctx.wall.id}/models"></form>${switcher}<script>${PROTO_SCRIPT}</script></body>`,
        );
    return html;
}

// ---------- routes ----------

let toast: Ctx["toast"] = null;
const thumbs = new Map<View, string>();

const variantOf = (c: {
    req: { query: (k: string) => string | undefined; header: (k: string) => string | undefined };
}) => {
    const q = c.req.query("variant");
    if (q && q in VARIANTS) return q as Variant;
    const cookie = /proto-variant=([ABC])/.exec(c.req.header("Cookie") ?? "")?.[1];
    return (cookie as Variant) ?? "A";
};

const back = (c: { req: { header: (k: string) => string | undefined }; redirect: (u: string) => Response }) =>
    c.redirect(c.req.header("Referer") ?? wallUrl(1));

const app = new Hono()
    .use(async (c, next) => {
        await next();
        const q = c.req.query("variant");
        if (q && q in VARIANTS) c.header("Set-Cookie", `proto-variant=${q}; Path=/`, { append: true });
    })
    .get("/", (c) => c.redirect(`${wallUrl(1)}?variant=${variantOf(c)}`))
    .get("/htmx.min.js", (c) => c.body(HTMX, 200, { "Content-Type": "text/javascript" }))
    .get("/page.js", (c) => c.body(SCRIPT, 200, { "Content-Type": "text/javascript" }))
    .get("/rooms/:room/walls/:wall", (c) => {
        const wall = room.walls.find((w) => w.id === Number(c.req.param("wall")));
        if (!wall) return c.notFound();
        const ctx: Ctx = { variant: variantOf(c), wall, model: null, toast };
        toast = null;
        return c.html(<WallPage ctx={ctx} path={c.req.path} />);
    })
    .get("/rooms/:room/models/:model", async (c) => {
        const model = models.get(Number(c.req.param("model")));
        if (!model) return c.notFound();
        const ctx: Ctx = { variant: variantOf(c), wall: wallOf(model.id), model, toast };
        toast = null;
        return c.html(await modelPage(ctx, c.req.path));
    })
    .get("/proto/thumb/:view{.+\\.svg}", async (c) => {
        const view = c.req.param("view").replace(".svg", "") as View;
        if (!thumbs.has(view)) {
            const state = await loadState();
            const hint = diagramHint(state, view);
            thumbs.set(
                view,
                hint
                    ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120"><text x="100" y="64" text-anchor="middle" font-size="12" fill="#999">no Components yet</text></svg>`
                    : await renderSvg(viewPuml(state, view)),
            );
        }
        return c.body(thumbs.get(view)!, 200, { "Content-Type": "image/svg+xml" });
    })
    .post("/proto/key-state/:k", (c) => {
        room.key = c.req.param("k") as KeyState;
        return back(c);
    })
    .post("/proto/key", async (c) => {
        const key = String((await c.req.formData()).get("key") ?? "").trim();
        if (key) room.key = "set";
        return back(c);
    })
    .post("/proto/key/remove", (c) => {
        room.key = "none";
        return back(c);
    })
    .post("/proto/room/rename", async (c) => {
        const name = String((await c.req.formData()).get("name") ?? "").trim();
        if (name) room.name = name.slice(0, 80);
        return back(c);
    })
    .post("/proto/walls", async (c) => {
        const name = String((await c.req.formData()).get("name") ?? "").trim();
        if (!name || room.walls.some((w) => w.name.toLowerCase() === name.toLowerCase())) return back(c);
        const id = Math.max(...room.walls.map((w) => w.id)) + 1;
        room.walls.push({ id, name, order: "alphabetic", models: [] });
        return c.redirect(wallUrl(id));
    })
    .post("/proto/walls/:wall/rename", async (c) => {
        const wall = room.walls.find((w) => w.id === Number(c.req.param("wall")));
        const name = String((await c.req.formData()).get("name") ?? "").trim();
        if (wall && name) wall.name = name;
        return back(c);
    })
    .post("/proto/walls/:wall/order", async (c) => {
        const wall = room.walls.find((w) => w.id === Number(c.req.param("wall")));
        if (wall) wall.order = String((await c.req.formData()).get("order")) as Order;
        return back(c);
    })
    .post("/proto/walls/:wall/models", (c) => {
        const wall = room.walls.find((w) => w.id === Number(c.req.param("wall")))!;
        const id = room.nextModel++;
        models.set(id, { id, title: null, statements: 0, created: id });
        wall.models.push(id);
        toast = { text: `New Model hung on ${wall.name}.`, undo: `/proto/models/${id}/take-off?to=wall` };
        return c.redirect(modelUrl(id));
    })
    .post("/proto/models/:model/take-off", (c) => {
        const model = Number(c.req.param("model"));
        const wall = wallOf(model);
        const position = wall.models.indexOf(model);
        if (position < 0) return back(c);
        wall.models.splice(position, 1);
        room.takenOff.unshift({ model, wall: wall.id, position, at: Date.now() });
        toast = {
            text: `“${titleOf(models.get(model)!)}” taken off ${wall.name}.`,
            undo: `/proto/models/${model}/hang-back`,
        };
        return c.req.query("to") === "wall" ? c.redirect(wallUrl(wall.id)) : back(c);
    })
    .post("/proto/models/:model/hang-back", (c) => {
        const model = Number(c.req.param("model"));
        const i = room.takenOff.findIndex((t) => t.model === model);
        if (i < 0) return back(c);
        const [t] = room.takenOff.splice(i, 1);
        const wall = room.walls.find((w) => w.id === t!.wall)!;
        wall.models.splice(t!.position, 0, model);
        return back(c);
    });

if (process.env.NODE_ENV === "production") throw new Error("The Room chrome prototype never runs in production.");
Bun.serve({ port: PORT, fetch: app.fetch });
console.log(`Room chrome prototype: http://localhost:${PORT}/  (variants ${Object.keys(VARIANTS).join(", ")})`);
