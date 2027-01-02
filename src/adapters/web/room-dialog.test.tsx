import { describe, expect, test } from "bun:test";
import { None, Some } from "ts-results-es";
import type { Room } from "../../domain/room";
import { RoomButton, RoomDialog, RoomDialogBody, RoomName, type ShownAccess } from "./room-dialog";

const ROOM: Room = {
    id: "AbCdEfGhIjKlMnOpQr-_09",
    name: "Pizza <Shop>",
    nextWall: 4,
    closedAt: null,
    restricted: false,
    nextModel: 3,
    nextBoundedContext: 3,
    nextModule: 1,
    apiKey: { hint: "sk-ant-api03-R2D…igAA", deletedAt: null, refused: false },
};
/** An open Room, as a logged-in Modeler sees it. */
const ACCESS: ShownAccess = {
    isRestricted: false,
    inviteSecret: "SeCrEtSeCrEtSeCrEt-_09",
    readOnlySecret: None,
    invited: [],
    wouldLoseAccess: [],
    login: "loggedIn",
};

const body = (props: Partial<Parameters<typeof RoomDialogBody>[0]> = {}) =>
    String(<RoomDialogBody room={ROOM} {...props} />);

/** The form that posts to `url`, cut out of the dialog. */
const formFor = (html: string, url: string) =>
    html.match(new RegExp(`<form[^>]* hx-post="${url}"[^]*?</form>`))?.[0] ?? "";

describe("the Room dialog", () => {
    test("is a dialog, closed, with a Close button and its sections in a body that requests swap", () => {
        const html = String(<RoomDialog room={ROOM} />);
        expect(html).toStartWith('<dialog id="room-dialog"');
        expect(html).not.toContain(" open");
        expect(html).toMatch(/<form method="dialog"[^>]*><button[^>]*aria-label="Close"/);
        expect(html).toContain('<div id="room-dialog-body"');
    });

    /** The panel of a tab, cut out of the dialog: what it has up to the next panel. */
    const panel = (html: string, tab: string) =>
        html.split('<div role="tabpanel" ').find((part) => part.startsWith(`id="room-dialog-${tab}"`)) ?? "";
    const headings = (html: string) => [...html.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);

    test("has the name and the API Key on its first tab, and the links on its second", () => {
        const html = body({ access: ACCESS });
        expect(headings(panel(html, "general"))).toEqual(["Name", "API Key"]);
        expect(headings(panel(html, "access"))).toEqual(["Invite", "Read-only link"]);
    });

    test("has nothing about Walls, Bounded Contexts and Modules, which are changed on their own pages", () => {
        const html = body({ access: ACCESS });
        expect(headings(html)).toHaveLength(4);
        expect(html).not.toMatch(/\/walls|Bounded Context|Module|bounded-context/);
    });

    test("opens on the first tab, or on the one that a change was made on", () => {
        const shown = (props = {}) => {
            const html = body({ access: ACCESS, ...props });
            return {
                selected: html.match(/id="room-dialog-tab-(\w+)"[^>]*aria-selected="true"/)?.[1],
                hidden: html.match(/<div role="tabpanel" id="room-dialog-(\w+)"[^>]* hidden/)?.[1],
            };
        };
        expect(shown()).toEqual({ selected: "general", hidden: "access" });
        expect(shown({ tab: "access" })).toEqual({ selected: "access", hidden: "general" });
    });

    test("can't open its second tab until its body is fetched", () => {
        const tab = (html: string) => html.match(/<button[^>]*id="room-dialog-tab-access"[^>]*>/)?.[0];
        expect(tab(body())).toContain("disabled");
        expect(tab(body({ access: ACCESS }))).not.toContain("disabled");
    });

    test("renames the Room in its Name section, showing the name as it is, escaped", () => {
        const form = formFor(body(), `/app/rooms/${ROOM.id}/name`);
        expect(form).toContain('hx-target="#room-dialog-body"');
        expect(form).toContain('hx-swap="outerHTML"');
        expect(form).toMatch(/<input [^>]*name="name"[^>]*value="Pizza &lt;Shop&gt;"[^>]*maxlength="80"/);
        expect(form).toContain(">Rename</button>");
    });

    test("copies and replaces the invite link, which has a secret of its own, but not in a full page", () => {
        const html = body({ access: ACCESS });
        expect(html).toContain("Whoever has a link into this Room may enter.");
        expect(html).toContain('<button type="button" data-copy-link="/app/invite/SeCrEtSeCrEtSeCrEt-_09">Copy');
        expect(formFor(html, `/app/rooms/${ROOM.id}/invite-link`)).toContain(">New invite link</button>");
        expect(body()).not.toContain("data-copy-link");
    });

    test("says beside the buttons that the invite link was replaced, only right after that", () => {
        const form = (props = {}) => formFor(body({ access: ACCESS, ...props }), `/app/rooms/${ROOM.id}/invite-link`);
        const said = '<p class="note" role="status">This is a new invite link. The old one no longer works.</p>';
        expect(form({ isInviteLinkNew: true })).toContain(said);
        expect(form()).not.toContain('role="status"');
    });

    test("tells two invited Modelers of the same name apart by the date, and removes only others", () => {
        const invited = [
            { number: 4, name: Some("Ann <A>"), at: new Date(Date.UTC(2026, 11, 8, 23, 30)), isYou: true },
            { number: 7, name: Some("Ann <A>"), at: new Date(Date.UTC(2026, 11, 9, 0, 30)), isYou: false },
            { number: 9, name: None, at: new Date(Date.UTC(2026, 11, 9)), isYou: false },
        ];
        const html = body({ access: { ...ACCESS, invited, isRestricted: true } });
        expect(html).toContain("only invited Modelers may enter");
        const remove = (number: number) => formFor(html, `/app/rooms/${ROOM.id}/invited/${number}/remove`);
        expect(remove(4)).toContain("Ann &lt;A&gt; (you)");
        expect(remove(4)).toContain("December 8, 2026");
        expect(remove(4)).not.toContain("<button");
        expect(remove(7)).toContain("December 9, 2026");
        expect(remove(7)).toContain('aria-label="Remove Ann &lt;A&gt;"');
        expect(remove(9)).toContain("Someone without a name");
        expect(formFor(html, `/app/rooms/${ROOM.id}/lift-restriction`)).toContain("Lift the restriction");
        // In an open Room, removing somebody would keep nobody out.
        expect(body({ access: { ...ACCESS, invited } })).not.toContain("Remove Ann");
    });

    test("says who would lose access before the Room is restricted", () => {
        const html = body({ access: { ...ACCESS, wouldLoseAccess: [Some("Ben"), None] } });
        const form = formFor(html, `/app/rooms/${ROOM.id}/restrict`);
        expect(form).toContain(
            "logged in would lose access, and so would these visitors: Ben, Someone without a name.",
        );
        const nobodyKnown = formFor(body({ access: ACCESS }), `/app/rooms/${ROOM.id}/restrict`);
        expect(nobodyKnown).toContain("logged in would lose access.");
        for (const accessNotChanged of ["yourself", "roomIsOpen", "notLoggedIn"] as const) {
            expect(body({ access: ACCESS, accessNotChanged })).toContain('<p class="error">');
        }
    });

    test("says before the Room is restricted that the invite link will be replaced", () => {
        const form = formFor(body({ access: ACCESS }), `/app/rooms/${ROOM.id}/restrict`);
        expect(form).toContain("The invite link will be replaced, and the old one will stop working.");
    });

    test("says why a Room name was refused, beside it, and keeps what was typed", () => {
        const html = body({ refused: { name: "  ", reason: "empty" } });
        const form = formFor(html, `/app/rooms/${ROOM.id}/name`);
        expect(form).toContain("Give the Room a name.");
        expect(form).toContain('value="  "');
        expect(form).toContain('aria-invalid="true"');
    });
});

describe("the Room dialog's API Key section", () => {
    const KEY = "sk-ant-api03-R2D-the-rest-of-the-key-igAA";
    const NO_KEY: Room = { ...ROOM, apiKey: { ...ROOM.apiKey, hint: null } };

    test("shows the API Key only as its hint, and offers to replace or remove it", () => {
        const html = body();
        expect(html).toContain("sk-ant-api03-R2D…igAA");
        const save = formFor(html, `/app/rooms/${ROOM.id}/api-key`);
        expect(save).toMatch(/<input [^>]*id="room-dialog-api-key"[^>]*name="apiKey"/);
        expect(save).toContain(">Save</button>");
        expect(formFor(html, `/app/rooms/${ROOM.id}/api-key/remove`)).toContain(">Remove the API Key</button>");
    });

    test("without an API Key says so, and offers nothing to remove", () => {
        const html = body({ room: NO_KEY });
        expect(html).toContain("No API Key");
        expect(formFor(html, `/app/rooms/${ROOM.id}/api-key`)).toContain(">Save</button>");
        expect(formFor(html, `/app/rooms/${ROOM.id}/api-key/remove`)).toBe("");
    });

    test("says in one line when the API Key was deleted after 30 days without use", () => {
        const html = body({
            room: { ...NO_KEY, apiKey: { ...NO_KEY.apiKey, deletedAt: new Date("2026-12-08T10:00:00Z") } },
        });
        expect(html).toContain("The API Key was deleted after 30 days without use.");
        expect(body({ room: NO_KEY })).not.toContain("deleted");
    });

    test("says why a pasted key was refused, without ever showing the key", () => {
        const html = body({ notKept: "apiKeyRefused" });
        const save = formFor(html, `/app/rooms/${ROOM.id}/api-key`);
        expect(save).toContain("Claude refused this API Key. The old one stays.");
        expect(save).toContain('aria-invalid="true"');
        expect(html).not.toContain(KEY);
    });

    test("says a pasted key's organization can't pay, as the Failure does", () => {
        const save = formFor(body({ notKept: "outOfCredit" }), `/app/rooms/${ROOM.id}/api-key`);
        expect(save).toContain(
            "The organization behind this API Key can&#39;t pay for Claude right now. The old one stays.",
        );
    });
});

describe("the Room's name", () => {
    test("with an API Key is the button alone", () => {
        expect(String(<RoomName room={ROOM} />)).toBe(String(<RoomButton room={ROOM} />));
    });

    test("without an API Key has a badge that says so and opens the Room dialog at the API Key", () => {
        const html = String(<RoomName room={{ ...ROOM, apiKey: { ...ROOM.apiKey, hint: null } }} />);
        expect(html).toMatch(/<button type="button" class="no-api-key"[^>]* data-open-room[^>]* data-open-api-key/);
        expect(html).toContain(`hx-get="/app/rooms/${ROOM.id}/dialog"`);
        expect(html).toContain(">No API Key</button>");
    });

    test("with an API Key Claude refused has a badge that names it and opens the Room dialog at the API Key", () => {
        const html = String(<RoomName room={{ ...ROOM, apiKey: { ...ROOM.apiKey, refused: true } }} />);
        expect(html).toMatch(/<button type="button" class="no-api-key"[^>]* data-open-room[^>]* data-open-api-key/);
        expect(html).toContain(`>API Key ${ROOM.apiKey.hint} refused</button>`);
    });
});

describe("the Room's name as a button", () => {
    test("opens the Room dialog, fetching its body fresh", () => {
        const html = String(<RoomButton room={ROOM} />);
        expect(html).toMatch(/^<button type="button"[^>]* data-open-room/);
        expect(html).toContain(`hx-get="/app/rooms/${ROOM.id}/dialog"`);
        expect(html).toContain('hx-target="#room-dialog-body"');
        expect(html).toContain(">Pizza &lt;Shop&gt;</button>");
    });
});

describe("the agents on the Access tab", () => {
    const AGENTS = [
        {
            id: "a1",
            name: "Anna's <laptop>",
            isConnected: true,
            isYours: true,
            address: "https://d.example/app/agents/a1",
        },
        {
            id: "a2",
            name: "Ben's Claude",
            isConnected: false,
            isYours: false,
            address: "https://d.example/app/agents/a2",
        },
    ];
    const shown = (agents: Partial<NonNullable<ShownAccess["agents"]>> = {}, access: Partial<ShownAccess> = {}) =>
        body({ tab: "access", access: { ...ACCESS, agents: { agents: AGENTS, ...agents }, ...access } });
    const removeUrl = (agent: string) => `/app/rooms/${ROOM.id}/agents/${agent}/remove`;

    test("are listed with Remove, and marked if they aren't connected yet", () => {
        const html = shown();
        expect(html).toContain("<h3>Agents</h3>");
        expect(formFor(html, removeUrl("a1"))).toContain("Anna&#39;s &lt;laptop&gt;");
        expect(formFor(html, removeUrl("a1"))).not.toContain("not connected yet");
        expect(formFor(html, removeUrl("a2"))).toContain("not connected yet");
    });

    test("have their Agent address to copy, for the Modeler who added them", () => {
        const html = shown();
        expect(formFor(html, removeUrl("a1"))).toContain(`data-copy-link="${AGENTS[0]?.address}"`);
        expect(formFor(html, removeUrl("a2"))).not.toContain("data-copy-link");
    });

    test("can be removed but not added without a login", () => {
        const html = shown({}, { login: "loggedOut" });
        expect(formFor(html, removeUrl("a2"))).toContain("Remove");
        expect(formFor(html, `/app/rooms/${ROOM.id}/agents`)).toBe("");
        expect(html).toContain("to add an agent");
    });

    test("are in what the dialog says before the Room is restricted, if there are any", () => {
        const warning = "The agents of Modelers who aren&#39;t invited will be removed.";
        expect(shown()).toContain(warning);
        expect(shown({ agents: [] })).not.toContain(warning);
    });
});
