import { describe, expect, test } from "bun:test";
import { None, Some } from "ts-results-es";
import type { BoundedContextInRoom } from "../../domain/bounded-contexts";
import type { Room, Wall } from "../../domain/room";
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
const WALLS: Wall[] = [
    { number: 1, name: "default", position: 1, order: "alphabetic" },
    { number: 3, name: "Ideas &", position: 2, order: "newestFirst" },
];
const CONTEXTS: BoundedContextInRoom[] = [
    { number: 1, name: "Default context", modelCount: 3 },
    { number: 2, name: "Ware <house>", modelCount: 0 },
];

/** An open Room, as a logged-in Modeler sees it. */
const ACCESS: ShownAccess = {
    isRestricted: false,
    inviteSecret: "SeCrEtSeCrEtSeCrEt-_09",
    invited: [],
    wouldLoseAccess: [],
    login: "loggedIn",
};

const body = (props: Partial<Parameters<typeof RoomDialogBody>[0]> = {}) =>
    String(<RoomDialogBody room={ROOM} walls={WALLS} boundedContexts={CONTEXTS} {...props} />);

/** The form that posts to `url`, cut out of the dialog. */
const formFor = (html: string, url: string) =>
    html.match(new RegExp(`<form[^>]* hx-post="${url}"[^]*?</form>`))?.[0] ?? "";

describe("the Room dialog", () => {
    test("is a dialog, closed, with a Close button and its sections in a body that requests swap", () => {
        const html = String(<RoomDialog room={ROOM} walls={WALLS} boundedContexts={CONTEXTS} />);
        expect(html).toStartWith('<dialog id="room-dialog"');
        expect(html).not.toContain(" open");
        expect(html).toMatch(/<form method="dialog"[^>]*><button[^>]*aria-label="Close"/);
        expect(html).toContain('<div id="room-dialog-body"');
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
        expect(html).toContain('<button type="button" data-copy-invite="/app/invite/SeCrEtSeCrEtSeCrEt-_09">Copy');
        expect(formFor(html, `/app/rooms/${ROOM.id}/invite-link`)).toContain(">New invite link</button>");
        expect(body()).not.toContain("data-copy-invite");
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

    test("says before the Room is restricted that the invite link goes on inviting, and what replaces it", () => {
        const form = formFor(body({ access: ACCESS }), `/app/rooms/${ROOM.id}/restrict`);
        expect(form).toContain("The invite link stays the same, so whoever has it can still be invited with it.");
        expect(form).toContain("“New invite link”");
    });

    test("renames each Wall, default included, in the order they stand", () => {
        const html = body();
        const first = formFor(html, `/app/rooms/${ROOM.id}/walls/1/name`);
        const ideas = formFor(html, `/app/rooms/${ROOM.id}/walls/3/name`);
        expect(first).toMatch(/value="default"/);
        expect(ideas).toMatch(/value="Ideas &amp;"/);
        expect(html.indexOf(first)).toBeLessThan(html.indexOf(ideas));
    });

    test("adds a Wall", () => {
        const form = formFor(body(), `/app/rooms/${ROOM.id}/walls`);
        expect(form).toMatch(/<input [^>]*name="name"[^>]*required/);
        expect(form).toContain(">Add Wall</button>");
    });

    test("says why a Room name was refused, beside it, and keeps what was typed", () => {
        const html = body({ refused: { what: "room", name: "  ", reason: "empty" } });
        const form = formFor(html, `/app/rooms/${ROOM.id}/name`);
        expect(form).toContain("Give the Room a name.");
        expect(form).toContain('value="  "');
        expect(form).toContain('aria-invalid="true"');
    });

    test("says why a Wall name was refused, beside that Wall, and keeps what was typed", () => {
        const html = body({ refused: { what: "wall", wall: 3, name: "DEFAULT", reason: "taken" } });
        const ideas = formFor(html, `/app/rooms/${ROOM.id}/walls/3/name`);
        expect(ideas).toContain("This Room has a Wall of that name already.");
        expect(ideas).toContain('value="DEFAULT"');
        expect(formFor(html, `/app/rooms/${ROOM.id}/walls/1/name`)).not.toContain("error");
    });

    test("says why a new Wall's name was refused", () => {
        const html = body({ refused: { what: "newWall", name: "x".repeat(81), reason: "tooLong" } });
        expect(formFor(html, `/app/rooms/${ROOM.id}/walls`)).toContain("A Wall name has at most 80 characters.");
    });
});

describe("the Room dialog's Bounded Contexts", () => {
    const URL = `/app/rooms/${ROOM.id}/bounded-contexts`;

    test("come below the Walls, each with a form to rename it, and with one to add another", () => {
        const html = body();
        expect(html.indexOf("<h3>Bounded Contexts</h3>")).toBeGreaterThan(html.indexOf("<h3>Walls</h3>"));
        expect(formFor(html, `${URL}/1/name`)).toMatch(/value="Default context"[^>]*maxlength="80"/);
        expect(formFor(html, `${URL}/2/name`)).toContain('value="Ware &lt;house&gt;"');
        expect(formFor(html, URL)).toContain(">Add Bounded Context</button>");
    });

    test("can be removed only without Models; otherwise the button is disabled, with their number beside it", () => {
        const html = body();
        const used = formFor(html, `${URL}/1/remove`);
        expect(used).toMatch(/<button [^>]*disabled/);
        expect(used).toContain("3 Models");
        const free = formFor(html, `${URL}/2/remove`);
        expect(free).not.toContain("disabled");
        expect(free).not.toContain("Model");
        const one = body({ boundedContexts: [{ ...CONTEXTS[0]!, modelCount: 1 }, CONTEXTS[1]!] });
        expect(formFor(one, `${URL}/1/remove`)).toMatch(/1 Model\b/);
    });

    test("can't be removed down to none", () => {
        const html = body({ boundedContexts: [CONTEXTS[1]!] });
        expect(formFor(html, `${URL}/2/remove`)).toMatch(/<button [^>]*disabled/);
    });

    test.each([
        ["empty", "Give the Bounded Context a name."],
        ["tooLong", "The name of a Bounded Context has at most 80 characters."],
        ["taken", "This Room has a Bounded Context of that name already."],
    ] as const)("say why a name was refused (%s), beside it, and keep what was typed", (reason, text) => {
        const renamed = body({ refused: { what: "boundedContext", boundedContext: 2, name: "Typed", reason } });
        expect(formFor(renamed, `${URL}/2/name`)).toContain(text);
        expect(formFor(renamed, `${URL}/2/name`)).toContain('value="Typed"');
        expect(formFor(renamed, `${URL}/1/name`)).not.toContain("error");
        const added = body({ refused: { what: "newBoundedContext", name: "Typed", reason } });
        expect(formFor(added, URL)).toContain(text);
    });

    test.each([
        ["hasModels", "A Bounded Context with Models can&#39;t be removed."],
        ["last", "A Room has at least one Bounded Context, so the last one stays."],
        ["gone", "Someone removed this Bounded Context at the same moment."],
    ] as const)("say why a change was not made (%s)", (reason, text) => {
        expect(body({ notChanged: reason })).toContain(text);
    });
});

describe("the Room dialog's Modules", () => {
    const URL = `/app/rooms/${ROOM.id}/bounded-contexts/2/modules`;
    const modules = [
        { number: 1, name: "Storage" },
        { number: 4, name: "In & out" },
    ];
    const boundedContexts = [CONTEXTS[0]!, { ...CONTEXTS[1]!, modules }];

    test("come below the name of their Bounded Context, each with forms to rename and remove it, and one to add another", () => {
        const html = body({ boundedContexts });
        expect(formFor(html, `${URL}/1/name`)).toMatch(/value="Storage"[^>]*maxlength="80"/);
        expect(formFor(html, `${URL}/4/name`)).toContain('value="In &amp; out"');
        expect(formFor(html, `${URL}/4/remove`)).toContain('aria-label="Remove Module In &amp; out"');
        expect(formFor(html, URL)).toContain(">Add Module</button>");
        const [first, storage] = ["bounded-contexts/1/modules", `${URL}/1/name`].map((url) => html.indexOf(url));
        expect(first).toBeLessThan(html.indexOf("bounded-contexts/2/name"));
        expect(storage).toBeGreaterThan(html.indexOf("bounded-contexts/2/name"));
    });

    test.each([
        ["empty", "Give the Module a name."],
        ["tooLong", "The name of a Module has at most 80 characters."],
        ["taken", "This Bounded Context has a Module of that name already."],
    ] as const)("say why a name was refused (%s), beside it, and keep what was typed", (reason, text) => {
        const renamed = body({ boundedContexts, refused: { what: "module", module: 4, name: "Typed", reason } });
        expect(formFor(renamed, `${URL}/4/name`)).toContain(text);
        expect(formFor(renamed, `${URL}/4/name`)).toContain('value="Typed"');
        expect(formFor(renamed, `${URL}/1/name`)).not.toContain("error");
        const added = body({
            boundedContexts,
            refused: { what: "newModule", boundedContext: 2, name: "Typed", reason },
        });
        expect(formFor(added, URL)).toContain(text);
        expect(formFor(added, URL.replace("/2/", "/1/"))).not.toContain("error");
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
