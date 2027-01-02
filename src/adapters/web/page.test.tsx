import { describe, expect, test } from "bun:test";
import { None, type Option, Some } from "ts-results-es";
import { applyChanges, type Change, emptyModel } from "../../domain/model";
import type { Drawing } from "../../domain/repositories";
import type { Room } from "../../domain/room";
import {
    askIn,
    complete,
    emptyState,
    fail,
    nextToProcess,
    submit as queue,
    removeHotSpotIn,
    type State,
    startProcessing,
} from "../../domain/state";
import { diagramPuml, drawingSource, type View } from "../../domain/views";
import { openOf } from "./diagram-link";
import { type Answered, Dictation, diagramHint, diagramKey, Fragment, Main, NameField, Page, pumlFile } from "./page";
import PAGE_SCRIPT from "./page.client.js" with { type: "text" };
import ROOM_SCRIPT from "./room.client.js" with { type: "text" };

/** The Model's version the pages are drawn from, and a drawing of the Model at that version. */
const VERSION = 7;
const SVG_TEXT = "<svg><g>the diagram</g></svg>";
const DRAWN: Drawing = { version: VERSION, hash: "h7", svg: SVG_TEXT, error: null };
const SVG = Some(DRAWN);

/** The Model's URL, which every request of the page hangs under. */
const BASE = "/app/rooms/AbCdEfGhIjKlMnOpQr-_09/models/3";
/** Where New posts: the Model's own Wall. */
const NEW_MODEL = "/app/rooms/AbCdEfGhIjKlMnOpQr-_09/walls/1/models";
/** The Model's Wall and Room, for the line above the field. */
const WALL = { url: "/app/rooms/AbCdEfGhIjKlMnOpQr-_09/walls/1", name: "default" };
/** The Model's Room and its Walls, for the Room dialog. */
const ROOM: Room = {
    id: "AbCdEfGhIjKlMnOpQr-_09",
    name: "Pizza <Shop>",
    nextWall: 3,
    closedAt: null,
    restricted: false,
    nextModel: 4,
    nextBoundedContext: 3,
    nextModule: 1,
    apiKey: { hint: "sk-ant-api03-R2D…igAA", deletedAt: null, refused: false },
};
/** The Room's only Bounded Context, which the Model belongs to. */
const IN_CONTEXT = {
    boundedContext: 1,
    boundedContexts: [{ number: 1, name: "Default context", modelCount: 2 }],
};
const AT = { base: BASE, newModel: NEW_MODEL, isReadOnly: false, wall: WALL, room: ROOM, ...IN_CONTEXT };

let statementIds = 0;
/** Dictates a Statement, as Modeler Ann unless another is named. */
const submit = (state: State, text: string, modeler = "Ann") =>
    queue(state, { id: `s${++statementIds}`, text, modeler });

/** The whole page, as the server sends it to a browser whose Modeler is Ann, unless another or none is given. */
const pageHtml = (state: State, view: View, drawing: Option<Drawing>, modeler: Option<string> = Some("Ann")) =>
    String(<Page {...AT} state={state} version={VERSION} open={{ view }} drawing={drawing} modeler={modeler} />);

/** The main area, and with `withToolbar` the button bar, as a fragment response sends them. */
const mainHtml = (state: State, view: View, drawing: Option<Drawing>, withToolbar: boolean) =>
    String(
        <Main {...AT} state={state} version={VERSION} open={{ view }} drawing={drawing} withToolbar={withToolbar} />,
    );

/** A response to polling, from a page showing the diagram `sentKey`. */
const fragmentHtml = (state: State, view: View, sentKey: string | null, drawing: Option<Drawing> = SVG) =>
    String(
        <Fragment
            {...AT}
            state={state}
            version={VERSION}
            open={{ view }}
            sentKey={sentKey}
            drawing={drawing}
            answers="polling"
        />,
    );

const withModel = (state: State, changes: Change[]): State => ({
    ...state,
    model: applyChanges(state.model, changes),
});

/** Submits a Statement and processes it with the given changes. */
function processed(state: State, text: string, changes: Change[], summary: string): State {
    const s = submit(state, text);
    const next = nextToProcess(s)!;
    return complete(startProcessing(s, next.id), next.id, applyChanges(s.model, changes), summary);
}

const oneEvent = processed(
    emptyState(),
    "the ticket gets booked",
    [
        {
            op: "add_element",
            id: "booked",
            kind: "domain_event",
            label: "Ticket Booked",
        },
    ],
    "Added Domain Event Ticket Booked",
);

const withComponent = withModel(oneEvent, [{ op: "add_element", id: "cart", kind: "component", label: "Cart" }]);

/** The opening tag of the first element with this id, e.g. `<main id="main" …>`. */
const tagWithId = (html: string, id: string) => html.match(new RegExp(`<[a-z]+ id="${id}"[^>]*>`))?.[0] ?? "";

/** The opening tag of the button with this label (which may be followed by its shortcut). */
const button = (html: string, label: string) =>
    html.match(new RegExp(`<button((?!<button)[^>])*>${label}(?=<)`))?.[0] ?? "";

describe("Plausible on the Model page", () => {
    test("loads its script when it has a URL, and polling never brings it", () => {
        const url = "https://plausible.io/js/pa-test.js";
        const html = String(
            <Page
                {...AT}
                state={emptyState()}
                version={VERSION}
                open={{ view: "time" }}
                drawing={None}
                modeler={None}
                plausibleScriptUrl={url}
            />,
        );
        expect(html.slice(0, html.indexOf("</head>"))).toContain(`<script async="" src="${url}"></script>`);
        expect(pageHtml(emptyState(), "time", None)).not.toContain("plausible");
        expect(fragmentHtml(emptyState(), "time", null)).not.toContain("plausible");
    });
});

describe("the open View", () => {
    test("comes from the request's own URL", () => {
        expect(openOf("http://localhost/?view=responsibility", null).view).toBe("responsibility");
        expect(openOf("http://localhost/main?view=time", "http://localhost/?view=responsibility").view).toBe("time");
    });

    test("comes from the page an HTMX request was sent from, when the request has none", () => {
        expect(openOf("http://localhost/undo", "http://localhost/?view=responsibility").view).toBe("responsibility");
    });

    test("is the Time-based View otherwise, and for an unknown value", () => {
        expect(openOf("http://localhost/", null).view).toBe("time");
        expect(openOf("http://localhost/?view=nonsense", "http://localhost/?view=other").view).toBe("time");
    });

    test("is marked in the tabs", () => {
        const html = mainHtml(withComponent, "responsibility", SVG, false);
        expect(html).toMatch(
            new RegExp(`<a href="${BASE}\\?view=responsibility"[^>]*aria-current="page"[^>]*>Responsibility-based`),
        );
        expect(html).toMatch(new RegExp(`<a href="${BASE}\\?view=time"(?![^>]*aria-current)[^>]*>Time-based`));
    });
});

describe("the diagram area", () => {
    test("shows the stored drawing", () => {
        expect(mainHtml(oneEvent, "time", SVG, false)).toContain(SVG_TEXT);
    });

    test("shows “Drawing…” while the Model has no drawing yet", () => {
        const html = mainHtml(oneEvent, "time", None, false);
        expect(html).toContain('<p class="drawing">Drawing…</p>');
        expect(html).not.toContain("<svg><g>");
    });

    test("shows “Drawing…” while the drawing is of a Model that had nothing to draw", () => {
        const html = mainHtml(oneEvent, "time", Some({ ...DRAWN, hash: null, svg: null }), false);
        expect(html).toContain('<p class="drawing">Drawing…</p>');
    });

    test("shows why drawing failed, in full and escaped, when there is no SVG", () => {
        const failed = Some({ version: VERSION, hash: null, svg: null, error: "PlantUML server: HTTP <500>" });
        const html = mainHtml(oneEvent, "time", failed, false);
        expect(html).toContain('<p class="error">PlantUML server: HTTP &lt;500&gt;</p>');
        expect(html).not.toContain("Drawing…");
    });

    test("keeps the last good SVG after a failed drawing, and shows why it failed", () => {
        const html = mainHtml(oneEvent, "time", Some({ ...DRAWN, error: "PlantUML server: timeout" }), false);
        expect(html).toContain('<p class="error">PlantUML server: timeout</p>');
        expect(html).toContain(SVG_TEXT);
    });

    test("asks for a first Statement while the Model is empty", () => {
        expect(diagramHint(emptyModel(), "time")).toBe("The Model is empty. Dictate a first Statement.");
        expect(mainHtml(emptyState(), "time", None, false)).toContain(
            '<p class="hint">The Model is empty. Dictate a first Statement.</p>',
        );
    });

    test("has a diagram, not a hint, once the Model has a Title or an Element", () => {
        expect(diagramHint(oneEvent.model, "time")).toBeNull();
        expect(
            diagramHint(withModel(emptyState(), [{ op: "set_title", title: "Ticket Booking" }]).model, "time"),
        ).toBeNull();
    });

    test("in the Responsibility-based View asks for Components while there are none, also for an empty Model", () => {
        for (const state of [emptyState(), oneEvent]) {
            expect(diagramHint(state.model, "responsibility")).toStartWith(
                "The Time-based View has no Components yet.",
            );
            expect(mainHtml(state, "responsibility", None, false)).toContain("Add Components there first");
        }
        expect(diagramHint(withComponent.model, "responsibility")).toBeNull();
    });
});

describe("polling", () => {
    const polls = (state: State) => tagWithId(fragmentHtml(state, "time", null), "statements").includes("every 1s");
    const pollsSlowly = (state: State) =>
        tagWithId(fragmentHtml(state, "time", null), "statements").includes(
            "every 5s [document.visibilityState === &#39;visible&#39;], roomChanged from:body",
        );

    test("runs while a Statement is queued or being processed", () => {
        const queued = submit(oneEvent, "the customer cancels");
        expect(polls(queued)).toBe(true);
        expect(polls(startProcessing(queued, nextToProcess(queued)!.id))).toBe(true);
    });

    test("slows down to every 5 s, while the page is visible, when every Statement is processed or the queue waits behind a failed one", () => {
        const queued = submit(oneEvent, "this fails");
        const failed = fail(queued, nextToProcess(queued)!.id, { kind: "statement", reason: "Claude refused" });
        for (const state of [emptyState(), oneEvent, failed]) {
            expect(polls(state)).toBe(false);
            expect(pollsSlowly(state)).toBe(true);
        }
        expect(pollsSlowly(queued)).toBe(false);
    });

    test("changes only what differs in what is visible, so that nothing flickers", () => {
        expect(tagWithId(pageHtml(oneEvent, "time", SVG), "statements")).toContain('hx-swap="outerMorph"');
        const html = fragmentHtml(oneEvent, "time", diagramKey(oneEvent, "time", SVG));
        for (const id of ["where", "status-line", "toolbar", "tabs"]) {
            expect(tagWithId(html, id)).toContain('hx-swap-oob="outerMorph"');
        }
        // The page script watches for new nodes here.
        expect(tagWithId(html, "outline")).toContain('hx-swap-oob="true"');
    });

    test("leaves the zoom level alone, which the page script shows", () => {
        expect(tagWithId(pageHtml(oneEvent, "time", SVG), "zoom-level")).toContain("hx-morph-skip-children");
    });

    test("fetches and replaces the Statements, not the main area", () => {
        const html = pageHtml(submit(oneEvent, "the customer cancels"), "time", SVG);
        expect(tagWithId(html, "statements")).toContain(`hx-get="${BASE}/statements"`);
        expect(tagWithId(html, "main")).not.toContain("hx-get");
    });
});

describe("the diagram key", () => {
    test("follows the drawing's hash and the View", () => {
        expect(diagramKey(oneEvent, "time", SVG)).toBe(diagramKey(structuredClone(oneEvent), "time", SVG));
        expect(diagramKey(oneEvent, "time", SVG)).not.toBe(
            diagramKey(oneEvent, "time", Some({ ...DRAWN, hash: "h8" })),
        );
        expect(diagramKey(withComponent, "time", SVG)).not.toBe(diagramKey(withComponent, "responsibility", SVG));
    });

    test("stays when only the drawing's version changes, because it looks the same", () => {
        expect(diagramKey(oneEvent, "time", Some({ ...DRAWN, version: 8 }))).toBe(diagramKey(oneEvent, "time", SVG));
    });

    test("changes when a drawing of the same content fails, fails for another reason, or is good again", () => {
        const failed = (error: string) => diagramKey(oneEvent, "time", Some({ ...DRAWN, error }));
        expect(failed("timeout")).not.toBe(diagramKey(oneEvent, "time", SVG));
        expect(failed("timeout")).not.toBe(failed("HTTP 500"));
    });

    test("stays while the Model changes, until a new drawing comes", () => {
        expect(diagramKey(submit(oneEvent, "the customer cancels"), "time", SVG)).toBe(
            diagramKey(oneEvent, "time", SVG),
        );
    });

    test("is the hint's while the View shows a hint, whatever the drawing", () => {
        expect(diagramKey(emptyState(), "time", SVG)).toBe(diagramKey(emptyState(), "time", None));
        expect(diagramKey(emptyState(), "time", None)).not.toBe(diagramKey(emptyState(), "responsibility", None));
    });

    test("stays the same while there is no drawing, and changes when one comes", () => {
        expect(diagramKey(oneEvent, "time", None)).toBe(diagramKey(withComponent, "time", None));
        expect(diagramKey(oneEvent, "time", None)).not.toBe(diagramKey(oneEvent, "time", SVG));
    });

    test("is carried by the diagram the page shows", () => {
        expect(tagWithId(pageHtml(oneEvent, "time", SVG), "picture")).toContain(
            `data-diagram-key="${diagramKey(oneEvent, "time", SVG)}"`,
        );
    });
});

describe("a response to the page", () => {
    test("carries the diagram, out of band, when the page shows another one or none", () => {
        for (const sent of [null, "", "stale"]) {
            const html = fragmentHtml(oneEvent, "time", sent);
            expect(tagWithId(html, "picture")).toContain('hx-swap-oob="true"');
            expect(html).toContain(SVG_TEXT);
        }
    });

    test("leaves the diagram out when the page already shows it", () => {
        const html = fragmentHtml(oneEvent, "time", diagramKey(oneEvent, "time", SVG));
        expect(html).not.toContain('id="picture"');
    });

    test("always carries the Statements and the button bar", () => {
        const html = fragmentHtml(oneEvent, "time", diagramKey(oneEvent, "time", SVG));
        expect(html).toStartWith('<ol id="statements"');
        expect(tagWithId(html, "toolbar")).toContain('hx-swap-oob="outerMorph"');
    });

    test("is what the field, Undo, Retry and Remove ask for, in place of the Statements; the Room dialog and the Bounded Context answer themselves", () => {
        const queued = submit(oneEvent, "this fails");
        const failed = fail(queued, nextToProcess(queued)!.id, { kind: "statement", reason: "Claude refused" });
        const html = pageHtml(failed, "time", SVG)
            .replace(/<dialog id="room-dialog"[\s\S]*?<\/dialog>/, "")
            .replace(/<form id="bounded-context"[\s\S]*?<\/form>/, "");
        const requests = [...html.matchAll(/<(?:form|button)[^>]*hx-post="[^"]*"[^>]*>/g)].map((m) => m[0]);
        // Retry and Remove are offered twice: in the status line and in the side panel.
        expect(requests.length).toBe(6);
        for (const tag of requests) {
            expect(tag).toContain('hx-target="#statements"');
            expect(tag).toContain('hx-swap="outerMorph"');
        }
    });
});

/** The line above the field, cut out of the markup. */
const whereLine = (html: string) => html.match(/<p id="where"[\s\S]*?<\/p>/)?.[0] ?? "";

describe("the line above the field", () => {
    test("links back to the Model's Wall and names the Room, escaped, which opens the Room dialog", () => {
        const html = pageHtml(emptyState(), "time", None);
        expect(html).toMatch(
            new RegExp(
                `<p id="where"><a href="${WALL.url}">← default</a> in <button type="button" class="room-button" data-open-room[^>]*>Pizza &lt;Shop&gt;</button></p>`,
            ),
        );
        expect(html.indexOf('id="where"')).toBeLessThan(html.indexOf('id="statement"'));
    });

    test("without an API Key has the red badge beside the Room's name, also with each poll", () => {
        const where = whereLine(
            String(
                <Fragment
                    {...AT}
                    room={{ ...ROOM, apiKey: { ...ROOM.apiKey, hint: null } }}
                    state={emptyState()}
                    version={VERSION}
                    open={{ view: "time" }}
                    sentKey={null}
                    drawing={None}
                    answers="polling"
                />,
            ),
        );
        expect(where).toMatch(/>Pizza &lt;Shop&gt;<\/button> <button[^>]*class="no-api-key"[^>]*>No API Key<\/button>/);
        expect(pageHtml(emptyState(), "time", None)).not.toContain('class="no-api-key"');
    });

    test("comes with the Room dialog and its script", () => {
        const html = pageHtml(emptyState(), "time", None);
        expect(html).toContain('<dialog id="room-dialog"');
        expect(html).toContain('<script src="/app/room.js" defer=""></script>');
    });

    test("is not in the main area, which switching Views replaces", () => {
        expect(mainHtml(emptyState(), "time", None, true)).not.toContain('id="where"');
    });

    test("comes out of band with each poll, so that a renamed Room or Wall shows", () => {
        const renamed = String(
            <Fragment
                {...AT}
                wall={{ ...WALL, name: "Payments" }}
                room={{ ...ROOM, name: "Pizza Place" }}
                state={emptyState()}
                version={VERSION}
                open={{ view: "time" }}
                sentKey={null}
                drawing={None}
                answers="polling"
            />,
        );
        const where = tagWithId(renamed, "where");
        expect(where).toContain('hx-swap-oob="outerMorph"');
        expect(renamed).toContain("← Payments</a>");
        expect(renamed).toContain(">Pizza Place</button>");
    });
});

describe("the Title", () => {
    const titled = withModel(emptyState(), [{ op: "set_title", title: 'Ticket "Booking"' }]);
    const readersHtml = (state: State) =>
        String(
            <Page
                {...AT}
                isReadOnly
                state={state}
                version={VERSION}
                open={{ view: "time" }}
                drawing={SVG}
                modeler={None}
            />,
        );

    test("stands in an input field, escaped, which saves when it is changed", () => {
        const field = tagWithId(pageHtml(titled, "time", SVG), "model-title");
        expect(field).toStartWith("<input");
        expect(field).toContain('value="Ticket &quot;Booking&quot;"');
        expect(field).toContain(`hx-post="${BASE}/title"`);
        expect(field).toContain('hx-trigger="change"');
        expect(field).toContain('hx-target="#statements"');
    });

    test("without one, the field is empty and says “Untitled”", () => {
        const field = tagWithId(pageHtml(emptyState(), "time", None), "model-title");
        expect(field).toContain('value=""');
        expect(field).toContain('placeholder="Untitled"');
    });

    test("comes out of band with each poll, so that the others see a new one", () => {
        const field = tagWithId(fragmentHtml(titled, "time", null), "model-title");
        expect(field).toContain('hx-swap-oob="outerMorph"');
        expect(field).toContain('value="Ticket &quot;Booking&quot;"');
    });

    test("is plain text for a reader", () => {
        expect(readersHtml(titled)).toContain('<h1 id="model-title">Ticket &quot;Booking&quot;</h1>');
        expect(readersHtml(emptyState())).toContain('<h1 id="model-title" class="untitled">Untitled</h1>');
        expect(readersHtml(titled)).not.toContain(`${BASE}/title`);
    });
});

describe("the field", () => {
    test("is cleared once htmx has read the Statement from it", () => {
        // htmx 4 only reads `hx-on:` names; htmx 2's dash form is silently ignored.
        expect(pageHtml(emptyState(), "time", None)).toMatch(
            new RegExp(`<form [^>]*hx-post="${BASE}/statements"[^>]*hx-on::before:request="this\\.reset\\(\\)"`),
        );
    });

    test("says which Modeler dictates, escaped, with a control that changes the name", () => {
        const html = pageHtml(emptyState(), "time", None, Some("Ben <B>"));
        expect(html).toContain('<span class="you-are">you are: <span class="modeler">Ben &lt;B&gt;</span>');
        expect(html).toMatch(
            new RegExp(
                `<button [^>]*hx-get="${BASE}/modeler"[^>]*hx-target="#dictation"[^>]*aria-label="Change your name"`,
            ),
        );
    });

    test("takes a Statement from someone without a name, and doesn't ask for it yet", () => {
        const html = pageHtml(emptyState(), "time", None, None);
        expect(html).toContain('id="statement"');
        expect(html).not.toContain("you are:");
        expect(html).not.toContain('name="modeler"');
    });

    test("follows a response out of band once a name is given", () => {
        const html = String(<Dictation base={BASE} modeler={Some("Ben")} oob />);
        expect(tagWithId(html, "dictation")).toContain('hx-swap-oob="true"');
        expect(html).toContain("Ben");
    });
});

describe("the field asking for a name", () => {
    const asking = (text: string, name: string, reason: "empty" | "tooLong" | null = null) =>
        String(<NameField base={BASE} text={text} inside={null} name={name} reason={reason} />);

    test("asks for the name in place of the Statement, and keeps the Statement to send with it", () => {
        const html = asking("a pizza <gets> ordered", "");
        expect(tagWithId(html, "dictation")).toMatch(
            new RegExp(`hx-post="${BASE}/statements"[^>]*hx-target="#statements"[^>]*hx-swap="outerMorph"`),
        );
        expect(html).toMatch(/<input [^>]*name="modeler"[^>]*autofocus/);
        expect(html).toContain('<input type="hidden" name="text" value="a pizza &lt;gets&gt; ordered"');
        expect(html).toContain("What&#39;s your name?");
        expect(html).not.toContain('id="statement"');
    });

    test("offers the name in use when the Modeler changes it", () => {
        const html = asking("", "Ben <B>");
        expect(html).toMatch(/<input [^>]*name="modeler"[^>]*value="Ben &lt;B&gt;"/);
        expect(html).toContain("Change your name");
    });

    test("says why a name was refused", () => {
        expect(asking("x", "  ", "empty")).toContain("Give yourself a name.");
        expect(asking("x", "x".repeat(41), "tooLong")).toContain("A name has at most 40 characters.");
    });
});

describe("the button bar", () => {
    test("enables Undo when every Statement is processed", () => {
        expect(button(pageHtml(oneEvent, "time", SVG), "Undo")).not.toContain("disabled");
    });

    test("disables Undo with no Statements, or while one is queued", () => {
        expect(button(pageHtml(emptyState(), "time", None), "Undo")).toContain("disabled");
        expect(button(pageHtml(submit(oneEvent, "next"), "time", SVG), "Undo")).toContain("disabled");
    });

    test("opens a new, empty Model on the same Wall with New, without asking first", () => {
        const html = pageHtml(oneEvent, "time", SVG);
        expect(html).toMatch(
            new RegExp(
                `<form method="post" action="${NEW_MODEL}"[^>]*>\\s*<button type="submit"[^>]*data-new-model[^>]*>New`,
            ),
        );
        expect(button(html, "New")).not.toContain("hx-confirm");
    });

    test("fits the diagram to the diagram area, returns it to 100%, and shows the zoom level", () => {
        const html = pageHtml(oneEvent, "time", SVG);
        expect(button(html, "Fit")).toContain('data-zoom="fit"');
        expect(button(html, "100%")).toContain('data-zoom="1"');
        expect(html).toMatch(/<output id="zoom-level"[^>]*>100%<\/output>/);
    });

    test("follows a fragment out of band, so that Undo and the menu under Export… stay up to date", () => {
        expect(tagWithId(mainHtml(oneEvent, "time", SVG, true), "toolbar")).toContain('hx-swap-oob="outerMorph"');
        expect(mainHtml(oneEvent, "time", SVG, false)).not.toContain('id="toolbar"');
    });
});

describe("the menu under Export…", () => {
    /** The menu's entry with this name, from its opening tag to its end. */
    const entry = (html: string, name: string) =>
        html.match(
            new RegExp(`<button(?:(?!<button)[^>])*role="menuitem"[^>]*><strong>${name}</strong>.*?</button>`),
        )?.[0] ?? "";
    const isOff = (html: string, name: string) => / disabled[=" >]/.test(entry(html, name).split("<strong>")[0]!);

    test("opens with Export…, and says of each export in one sentence what it is for", () => {
        const html = pageHtml(oneEvent, "time", SVG);
        expect(button(html, "Export…")).toContain('popovertarget="export-menu"');
        expect(tagWithId(html, "export-menu")).toContain('role="menu"');
        expect(entry(html, "Blueprint")).toContain("One JSON file from which a coding agent builds the application.");
        expect(entry(html, "PlantUML")).toContain("The source of the open diagram, to draw or edit it elsewhere.");
        expect(entry(html, "Script")).toContain(
            "Every name and Statement of the Models you choose, to read or to help transcribe a video.",
        );
        expect(entry(html, "PDF")).toContain(
            "Both Views and the Statements of this Model, to pass on to people who weren&#39;t in the Room.",
        );
    });

    test("opens a dialog with PDF, which has Download but no Copy, and a place to say why there is none", () => {
        const html = pageHtml(oneEvent, "time", SVG);
        expect(entry(html, "PDF")).toContain('data-open-dialog="pdf-dialog"');
        const dialog = html.match(/<dialog id="pdf-dialog".*?<\/dialog>/)?.[0] ?? "";
        expect(dialog).toContain(`<a href="${BASE}/pdf" download="event-storming.pdf" data-export-file`);
        expect(dialog).not.toContain("Copy");
        expect(dialog).toMatch(/<p class="stopped" role="alert" hidden="" data-says-why[^>]*>[^<]+<\/p>/);
    });

    test("switches PDF off while the Model is empty, whatever View is open, also with polling", () => {
        expect(isOff(pageHtml(emptyState(), "time", None), "PDF")).toBe(true);
        expect(isOff(fragmentHtml(emptyState(), "time", null), "PDF")).toBe(true);
        expect(isOff(pageHtml(oneEvent, "responsibility", None), "PDF")).toBe(false);
    });

    test("opens the Script dialog with Script, which fetches its body fresh each time", () => {
        const html = pageHtml(oneEvent, "time", SVG);
        const script = entry(html, "Script");
        expect(script).toContain('data-open-dialog="script-dialog"');
        expect(script).toContain(`hx-get="${BASE}/script-dialog" hx-target="#script-dialog-body"`);
        expect(html).toMatch(
            /<dialog id="script-dialog"[\s\S]*?<div id="script-dialog-body"><\/div>[\s\S]*?<\/dialog>/,
        );
    });

    test("opens the Blueprint dialog with Blueprint, which fetches its body fresh each time", () => {
        const html = pageHtml(oneEvent, "time", SVG);
        const blueprint = entry(html, "Blueprint");
        expect(blueprint).toContain('data-open-dialog="blueprint-dialog"');
        expect(blueprint).toContain(`hx-get="${BASE}/export" hx-target="#blueprint-dialog-body"`);
        expect(html).toMatch(
            /<dialog id="blueprint-dialog"[\s\S]*?<div id="blueprint-dialog-body"><\/div>[\s\S]*?<\/dialog>/,
        );
    });

    test("opens a dialog with PlantUML, whose Download and Copy give the .puml of the open View", () => {
        for (const view of ["time", "responsibility"] as const) {
            const html = pageHtml(withComponent, view, SVG);
            expect(entry(html, "PlantUML")).toContain('data-open-dialog="plantuml-dialog"');
            const dialog = html.match(/<dialog id="plantuml-dialog".*?<\/dialog>/)?.[0] ?? "";
            expect(dialog).toMatch(
                new RegExp(`<a href="${BASE}/download\\?view=${view}" download="event-storming.puml" data-export-file`),
            );
            // Copy takes the link of Download.
            expect(button(dialog, "Copy")).toContain("data-copy-export");
        }
    });

    test("the PlantUML dialog follows the open diagram, with polling and when another one opens", () => {
        for (const html of [
            fragmentHtml(withComponent, "responsibility", null),
            mainHtml(withComponent, "responsibility", SVG, true),
        ]) {
            expect(tagWithId(html, "plantuml-file")).toContain('hx-swap-oob="outerMorph"');
            expect(html).toContain(`href="${BASE}/download?view=responsibility"`);
        }
        expect(mainHtml(withComponent, "responsibility", SVG, false)).not.toContain('id="plantuml-file"');
    });

    test("switches PlantUML off while the open diagram has nothing to draw, in its dialog too, but never another export", () => {
        const nothing = [pageHtml(emptyState(), "time", None), pageHtml(oneEvent, "responsibility", None)];
        for (const html of nothing) {
            expect(isOff(html, "PlantUML")).toBe(true);
            expect(isOff(html, "Blueprint")).toBe(false);
            expect(isOff(html, "Script")).toBe(false);
            expect(html).not.toContain(`${BASE}/download`);
        }
        expect(isOff(pageHtml(oneEvent, "time", SVG), "PlantUML")).toBe(false);
    });

    test("is the only way to the exports: no button of their own, and Ctrl+S is the browser's", () => {
        const html = pageHtml(oneEvent, "time", SVG);
        expect(html).not.toContain("Copy .puml");
        expect(html).not.toContain('data-shortcut="download"');
        expect(html).not.toContain("Control+S");
        expect(PAGE_SCRIPT).not.toContain("KeyS");
    });
});

describe("the list of Statements", () => {
    test("shows each Statement's status, text, Modeler and summary, oldest first", () => {
        const html = mainHtml(submit(oneEvent, "the customer cancels"), "time", SVG, false);
        expect(html).toMatch(
            /done(<\/span>)+\s*<span class="text">the ticket gets booked<\/span>\s*<span class="modeler">Ann<\/span>\s*<span class="detail">Added Domain Event Ticket Booked<\/span>[\s\S]*queued(<\/span>)+\s*<span class="text">the customer cancels<\/span>/,
        );
    });

    test("offers Retry and Remove for a failed Statement, with its error", () => {
        const queued = submit(oneEvent, "this fails");
        const id = nextToProcess(queued)!.id;
        const html = mainHtml(fail(queued, id, { kind: "statement", reason: "Claude refused" }), "time", SVG, false);
        expect(html).toContain('<span class="detail">Claude refused</span>');
        expect(html).toContain(`hx-post="${BASE}/statements/${id}/retry"`);
        expect(html).toContain(`hx-post="${BASE}/statements/${id}/remove"`);
    });

    test("names the Modeler next to each Statement, escaped", () => {
        const two = submit(submit(emptyState(), "a pizza gets ordered", "Ben"), "it is baked", "<Cy>");
        expect(mainHtml(two, "time", None, false)).toMatch(
            /<span class="text">a pizza gets ordered<\/span>\s*<span class="modeler">Ben<\/span>[\s\S]*<span class="text">it is baked<\/span>\s*<span class="modeler">&lt;Cy&gt;<\/span>/,
        );
    });

    test("escapes Statement texts, summaries and errors", () => {
        const done = processed(
            emptyState(),
            "a <b>bold</b> idea",
            [{ op: "set_title", title: "T" }],
            'Set Title "T" & <more>',
        );
        const queued = submit(done, "<script>alert(1)</script>");
        const failed = fail(queued, nextToProcess(queued)!.id, { kind: "statement", reason: "bad <input>" });
        const html = mainHtml(failed, "time", SVG, false);
        expect(html).toContain("a &lt;b&gt;bold&lt;/b&gt; idea");
        expect(html).toContain("Set Title &quot;T&quot; &amp; &lt;more&gt;");
        expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
        expect(html).toContain("bad &lt;input&gt;");
        expect(html).not.toContain("<script>alert");
    });
});

/** The names in the list with this id, e.g. the key in the button bar. */
const namesIn = (html: string, id: string) => {
    const start = html.indexOf(`id="${id}"`);
    if (start < 0) return [];
    const list = html.slice(start, html.indexOf("</ul>", start));
    return [...list.matchAll(/<\/span>([^<]+)<\/li>/g)].map((m) => m[1]);
};

const ALL_KINDS = ["Actor", "Read Model", "Command", "System", "Component", "Domain Event", "Policy", "Hot Spot"];

describe("the key", () => {
    const designLevel = withModel(withComponent, [
        { op: "add_element", id: "order", kind: "command", label: "Order" },
        { op: "add_link", from: "order", to: "cart" },
        { op: "add_element", id: "guest", kind: "actor", label: "Guest" },
    ]);

    test("lists only the Element kinds in the open View, in the order of the Link grammar", () => {
        expect(namesIn(pageHtml(designLevel, "time", SVG), "key")).toEqual([
            "Actor",
            "Command",
            "Component",
            "Domain Event",
        ]);
        expect(namesIn(pageHtml(designLevel, "responsibility", SVG), "key")).toEqual(["Command", "Component"]);
    });

    test("follows a response out of band, so that it shows the kinds of the Model as it is now", () => {
        expect(namesIn(fragmentHtml(designLevel, "time", null), "key")).toEqual([
            "Actor",
            "Command",
            "Component",
            "Domain Event",
        ]);
    });

    test("lists all eight kinds behind the Key button", () => {
        const html = pageHtml(oneEvent, "time", SVG);
        expect(html).toMatch(/<button[^>]*popovertarget="key-all"[^>]*>Key<\/button>/);
        expect(tagWithId(html, "key-all")).toContain("popover");
        expect(namesIn(html, "key-all")).toEqual(ALL_KINDS);
    });

    test("is shown in full, with the hint, while the Model is empty", () => {
        const html = pageHtml(emptyState(), "time", None);
        expect(namesIn(html, "key")).toEqual([]);
        const picture = html.slice(html.indexOf('id="picture"'));
        expect(picture).toContain("The Model is empty. Dictate a first Statement.");
        expect(namesIn(picture, "key-empty")).toEqual(ALL_KINDS);
    });
});

describe("the Responsibility-based View's tab", () => {
    const tab = (state: State) =>
        pageHtml(state, "time", SVG).match(
            new RegExp(`<a href="${BASE}\\?view=responsibility"[^>]*>[\\s\\S]*?</a>`),
        )?.[0] ?? "";

    test("shows the number of Components", () => {
        expect(tab(withComponent)).toMatch(/Responsibility-based\s*<span[^>]*>1<\/span>/);
    });

    test("looks dimmed while there are no Components, and stays a link", () => {
        expect(tab(oneEvent)).toMatch(/Responsibility-based\s*<span[^>]*>0<\/span>/);
        expect(tab(oneEvent)).toContain('class="empty"');
        expect(tab(oneEvent)).toContain(`hx-get="${BASE}/main?view=responsibility"`);
        expect(tab(withComponent)).not.toContain('class="empty"');
    });

    test("follows a response out of band, so that the count stays up to date", () => {
        expect(tagWithId(fragmentHtml(withComponent, "time", null), "tabs")).toContain('hx-swap-oob="outerMorph"');
    });
});

describe("a Statement's status", () => {
    test("is an icon with a text for screen readers", () => {
        const queued = submit(oneEvent, "b");
        const processing = startProcessing(submit(queued, "c"), nextToProcess(queued)!.id);
        const failing = submit(oneEvent, "d");
        const failed = fail(failing, nextToProcess(failing)!.id, { kind: "statement", reason: "boom" });
        const cases: [State, string][] = [
            [oneEvent, "done"],
            [queued, "queued"],
            [processing, "processing"],
            [failed, "failed"],
        ];
        for (const [state, text] of cases) {
            expect(pageHtml(state, "time", SVG)).toMatch(
                new RegExp(
                    `<span class="status"><svg[^>]*aria-hidden="true"[\\s\\S]*?<span class="visually-hidden">${text}`,
                ),
            );
        }
    });
});

describe("an Agent Question", () => {
    const asked = submit(
        askIn(oneEvent, { agent: { id: "a1", name: "Ann's <Claude>" }, text: "Who <pays>?", attachedTo: null }),
        "the customer pays",
    );
    const list = (state: State, isReadOnly = false) =>
        String(
            <Page
                {...AT}
                isReadOnly={isReadOnly}
                state={state}
                version={VERSION}
                open={{ view: "time" }}
                drawing={SVG}
                modeler={None}
            />,
        ).match(/<ol id="statements"[\s\S]*?<\/ol>/)![0];
    const button = `hx-post="${BASE}/agent-questions/1/remove"`;

    test("stands in its place in the list of Statements, marked, with the agent's name, escaped", () => {
        const items = list(asked).split("<li ").slice(1);
        expect(items).toHaveLength(3);
        expect(items[1]).toContain("Who &lt;pays&gt;?");
        expect(items[1]).toContain("Agent Question · Ann&#39;s &lt;Claude&gt;");
        expect(items[2]).toContain("the customer pays");
        for (const at of [0, 2]) expect(items[at]).not.toContain("Agent Question");
    });

    test("can have its Hot Spot removed while that is there, and stays when it is gone", () => {
        expect(list(asked)).toContain(button);
        const gone = list(removeHotSpotIn(asked, 1));
        expect(gone).toContain("Who &lt;pays&gt;?");
        expect(gone).not.toContain("Remove Hot Spot");
    });

    test("has no button for a reader", () => {
        expect(list(asked, true)).toContain("Who &lt;pays&gt;?");
        expect(list(asked, true)).not.toContain("Remove Hot Spot");
    });
});

describe("keyboard shortcuts", () => {
    const html = pageHtml(withComponent, "time", SVG);
    /** The element the script runs for this shortcut, with its content. */
    const target = (name: string) =>
        html.match(new RegExp(`<(a|button) [^>]*data-shortcut="${name}"[^>]*>[\\s\\S]*?</\\1>`))?.[0] ?? "";

    test("come with the page's script", () => {
        expect(html).toMatch(/<script src="\/app\/page\.js" defer[^>]*><\/script>/);
    });

    test("come with no function that the Room dialog's script on the same page declares too, and would replace", () => {
        const declared = (script: string) => [...script.matchAll(/^function (\w+)/gm)].map(([, name]) => name!);
        expect(declared(ROOM_SCRIPT).length).toBeGreaterThan(0);
        expect(declared(PAGE_SCRIPT).filter((name) => declared(ROOM_SCRIPT).includes(name))).toEqual([]);
    });

    test("find Undo and both Views, each showing its shortcut for every platform", () => {
        const cases: [string, string, string, string][] = [
            ["undo", "Undo", "Ctrl+", "⌘"],
            ["time", "Time-based", "Alt+", "⌥"],
            ["responsibility", "Responsibility-based", "Alt+", "⌥"],
        ];
        for (const [name, label, pc, mac] of cases) {
            const el = target(name);
            expect(el).toContain(label);
            expect(el).toMatch(new RegExp(`<kbd[^>]*>.*${pc.replace("+", "\\+")}.*${mac}`));
            expect(el).toContain("aria-keyshortcuts=");
        }
    });

    test("for Undo reads the same disabled state as the button", () => {
        expect(button(pageHtml(submit(oneEvent, "next"), "time", SVG), "Undo")).toMatch(
            /data-shortcut="undo"[^>]*disabled|disabled[^>]*data-shortcut="undo"/,
        );
    });
});

describe("the outline of the Elements the last Statement changed", () => {
    /** Book and Cancel go to the Ticket; then the Customer issues both, and the Ticket is renamed. */
    const commands = processed(
        emptyState(),
        "booking and cancelling go to the ticket",
        [
            { op: "add_element", id: "book", kind: "command", label: "Book Ticket" },
            { op: "add_element", id: "cancel", kind: "command", label: "Cancel Ticket" },
            { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
            { op: "add_link", from: "book", to: "ticket" },
            { op: "add_link", from: "cancel", to: "ticket" },
        ],
        "Added two Commands going to the Ticket",
    );
    const changed = processed(
        commands,
        "the customer books and cancels, and the ticket is called booking",
        [
            { op: "add_element", id: "customer", kind: "actor", label: "Customer" },
            { op: "add_link", from: "customer", to: "book" },
            { op: "add_link", from: "customer", to: "cancel" },
            { op: "rename_element", id: "ticket", label: "Booking" },
        ],
        "Added the Customer and renamed the Ticket",
    );
    /**
     * A response to this request, from a page that showed the drawing before the Statement, with
     * the drawing of the Model at `drawn`, while the Model is at VERSION.
     */
    const response = (state: State, view: View, answers: Answered, drawn = VERSION) =>
        String(
            <Fragment
                {...AT}
                state={state}
                version={VERSION}
                open={{ view }}
                sentKey={diagramKey(commands, view, Some({ ...DRAWN, version: VERSION - 2, hash: "h5" }))}
                drawing={Some({ ...DRAWN, version: drawn })}
                answers={answers}
            />,
        );
    const outlined = (html: string) =>
        tagWithId(html, "outline")
            .match(/data-aliases="([^"]+)"/)?.[1]
            ?.split(" ")
            .sort() ?? null;
    /** Whether the page script outlines this Statement's changes no more. */
    const isOver = (html: string) => tagWithId(html, "outline").includes("data-over");

    test("marks every drawn copy of each changed Element in the Time-based View", () => {
        // Book e1, Cancel e2, the Ticket e3 and the Customer e4, each of the last two drawn once per Command.
        expect(outlined(response(changed, "time", "polling"))).toEqual([
            "e1",
            "e2",
            "e3_e1",
            "e3_e2",
            "e4_e1",
            "e4_e2",
        ]);
    });

    test("marks the changed Elements the Responsibility-based View shows", () => {
        expect(outlined(response(changed, "responsibility", "polling"))).toEqual(["e1", "e2", "e3"]);
    });

    test("names the Statement whose changes it marks, so that the page script outlines them only once", () => {
        const last = changed.statements.at(-1)!;
        expect(tagWithId(response(changed, "time", "polling"), "outline")).toContain(`data-statement="${last.id}"`);
        expect(mainHtml(changed, "time", SVG, false)).toContain(`<li class="done" data-statement-id="${last.id}">`);
    });

    test("is left out while the drawing is of an older version of the Model", () => {
        expect(outlined(response(changed, "time", "polling", VERSION - 1))).toBeNull();
    });

    test("is left out after Undo", () => {
        const html = response(changed, "time", "undo");
        expect(outlined(html)).toBeNull();
        expect(isOver(html)).toBe(true);
    });

    test("is left out right after the modeler submitted the next Statement, even if the last one finished meanwhile", () => {
        const submitted = submit(changed, "the booking gets paid");
        expect(outlined(response(submitted, "time", "polling"))).toEqual([
            "e1",
            "e2",
            "e3_e1",
            "e3_e2",
            "e4_e1",
            "e4_e2",
        ]);
        expect(outlined(response(submitted, "time", "statement"))).toBeNull();
        expect(isOver(response(submitted, "time", "statement"))).toBe(true);
        expect(isOver(response(submitted, "time", "polling"))).toBe(false);
    });

    test("is left out after a Statement that changed nothing", () => {
        const unchanged = processed(changed, "hm", [], "no change");
        expect(outlined(response(unchanged, "time", "polling"))).toBeNull();
    });

    test("is over when the page loads", () => {
        expect(outlined(pageHtml(changed, "time", SVG))).toBeNull();
        expect(isOver(pageHtml(changed, "time", SVG))).toBe(true);
    });

    test("comes with another diagram too, until a newer Statement is submitted", () => {
        expect(outlined(mainHtml(changed, "responsibility", SVG, true))).toEqual(["e1", "e2", "e3"]);
        const submitted = submit(changed, "the booking gets paid");
        expect(outlined(mainHtml(submitted, "responsibility", SVG, true))).toBeNull();
        expect(isOver(mainHtml(submitted, "responsibility", SVG, true))).toBe(true);
    });

    test("comes without a new diagram, when a change leaves the drawing as it is", () => {
        const field = { id: "seat", name: "seat", type: "text" } as const;
        const before = processed(changed, "with a seat", [{ op: "add_field", of: "book", ...field }], "Added a field");
        const renamed = processed(before, "I mean chair", [{ op: "change_field", ...field, name: "chair" }], "Renamed");
        const { hash } = drawingSource(before.model, "time");
        expect(drawingSource(renamed.model, "time").hash).toBe(hash);

        const drawing = Some({ ...DRAWN, hash });
        const html = fragmentHtml(renamed, "time", diagramKey(before, "time", drawing), drawing);
        expect(html).not.toContain('id="picture"');
        expect(outlined(html)).toEqual(["e1"]);
        expect(tagWithId(html, "outline")).toContain(`data-hash="${hash}"`);
    });
});

/** The menu's entries in a response, in order, with the control each one runs. */
const paletteEntries = (html: string) => {
    const start = html.indexOf('id="palette-entries"');
    if (start < 0) return [];
    const list = html.slice(start, html.indexOf("</ul>", start));
    return [...list.matchAll(/<li data-runs="([^"]*)"[^>]*>([^<]*)<\/li>/g)].map(([, runs, label]) => ({
        label: label!.replaceAll("&quot;", '"'),
        runs: runs!.replaceAll("&quot;", '"'),
    }));
};
const paletteLabels = (html: string) => paletteEntries(html).map((e) => e.label);

describe("the menu", () => {
    const always = [
        "Export Blueprint",
        "Export Script",
        "New",
        "Time-based View",
        "Responsibility-based View",
        "What can I say?",
        "Fit",
        "100%",
    ];
    /** With something to draw, there are PlantUML and PDF too. */
    const drawn = ["Export Blueprint", "Export PlantUML", "Export Script", "Export PDF", ...always.slice(2)];

    test("comes with the page, as a dialog with a filter field", () => {
        const html = pageHtml(emptyState(), "time", None);
        expect(html).toMatch(/<dialog id="palette"[^>]*aria-label="Menu"/);
        expect(html).toMatch(/<dialog id="palette"[\s\S]*<input[^>]*id="palette-filter"/);
        expect(button(html, "Menu")).toContain('data-shortcut="palette"');
    });

    test("for an empty Model lists every action except Undo, PlantUML and PDF", () => {
        expect(paletteLabels(pageHtml(emptyState(), "time", None))).toEqual([...always, "Show or hide the side panel"]);
    });

    test("lists the exports so that typing “export” finds them, and PlantUML only while there is something to draw", () => {
        const labels = paletteLabels(fragmentHtml(oneEvent, "time", null));
        expect(labels.slice(0, 4)).toEqual(["Export Blueprint", "Export PlantUML", "Export Script", "Export PDF"]);
        expect(paletteLabels(fragmentHtml(oneEvent, "responsibility", null))).not.toContain("Export PlantUML");
    });

    test("lists Undo once a Statement is done", () => {
        const labels = paletteLabels(fragmentHtml(oneEvent, "time", null));
        expect(labels).toContain("Undo");
        expect(labels).not.toContain(expect.stringMatching(/^(Retry|Remove)/));
    });

    test("leaves out Undo while a Statement is queued", () => {
        const queued = submit(oneEvent, "the customer pays");
        expect(paletteLabels(fragmentHtml(queued, "time", null))).toEqual([...drawn, "Show or hide the side panel"]);
    });

    test("lists Retry and Remove for the failed Statement, and no Undo, while it has failed", () => {
        const s = submit(oneEvent, "the customer cancels");
        const failed = fail(startProcessing(s, nextToProcess(s)!.id), nextToProcess(s)!.id, {
            kind: "statement",
            reason: "Claude refused",
        });
        expect(paletteLabels(fragmentHtml(failed, "time", null))).toEqual([
            ...drawn,
            "Show or hide the side panel",
            "Retry “the customer cancels”",
            "Remove “the customer cancels”",
        ]);
    });

    test("runs the very control of each action, which the response contains", () => {
        const s = submit(oneEvent, "the customer cancels");
        const failed = fail(startProcessing(s, nextToProcess(s)!.id), nextToProcess(s)!.id, {
            kind: "statement",
            reason: "Claude refused",
        });
        const html = pageHtml(failed, "time", SVG);
        const id = failed.statements.at(-1)!.id;
        const runs = Object.fromEntries(paletteEntries(html).map((e) => [e.label, e.runs]));
        expect(runs).toMatchObject({
            "Export Blueprint": '[data-open-dialog="blueprint-dialog"]',
            "Export PlantUML": '[data-open-dialog="plantuml-dialog"]',
            "Export Script": '[data-open-dialog="script-dialog"]',
            "Export PDF": '[data-open-dialog="pdf-dialog"]',
            New: "[data-new-model]",
            "Time-based View": '[data-shortcut="time"]',
            "Responsibility-based View": '[data-shortcut="responsibility"]',
            Fit: '[data-zoom="fit"]',
            "100%": '[data-zoom="1"]',
            "Show or hide the side panel": "#side-panel-toggle",
            "Retry “the customer cancels”": `#status-line [hx-post="${BASE}/statements/${id}/retry"]`,
            "Remove “the customer cancels”": `#status-line [hx-post="${BASE}/statements/${id}/remove"]`,
        });
        for (const attribute of [
            'data-open-dialog="blueprint-dialog"',
            'data-open-dialog="plantuml-dialog"',
            'data-open-dialog="script-dialog"',
            "data-new-model",
            'data-zoom="fit"',
        ]) {
            expect(html).toContain(attribute);
        }
        expect(statusLine(html)).toContain(`hx-post="${BASE}/statements/${id}/retry"`);
    });

    test("escapes the Statement's text in its entries", () => {
        const s = submit(oneEvent, "<b>cancel</b>");
        const failed = fail(startProcessing(s, nextToProcess(s)!.id), nextToProcess(s)!.id, {
            kind: "statement",
            reason: "Claude refused",
        });
        const html = fragmentHtml(failed, "time", null);
        expect(html).not.toContain("<b>cancel</b>");
        expect(html).toContain("Retry “&lt;b&gt;cancel&lt;/b&gt;”");
    });
});

/** The status line under the field, up to its end. */
const statusLine = (html: string) => {
    const start = html.indexOf('id="status-line"');
    if (start < 0) return "";
    return html.slice(html.lastIndexOf("<", start), html.indexOf("</output>", start));
};

describe("the status line", () => {
    const failing = submit(oneEvent, "the customer cancels");
    const failed = fail(failing, nextToProcess(failing)!.id, { kind: "statement", reason: "Claude refused <this>" });

    test("sits under the field and is announced to screen readers", () => {
        const html = pageHtml(oneEvent, "time", SVG);
        expect(html.indexOf('id="status-line"')).toBeGreaterThan(html.indexOf('id="statement"'));
        expect(statusLine(html)).toContain('aria-live="polite"');
    });

    test("invites a first Statement while there are none", () => {
        expect(statusLine(pageHtml(emptyState(), "time", None))).toContain("Dictate a first Statement");
    });

    test("shows a queued Statement with the number of Statements ahead of it", () => {
        const one = submit(oneEvent, "the customer cancels");
        expect(statusLine(pageHtml(one, "time", SVG))).toMatch(/queued[\s\S]*the customer cancels/i);
        expect(statusLine(pageHtml(one, "time", SVG))).not.toContain("ahead");
        const two = submit(one, "the refund is paid");
        expect(statusLine(pageHtml(two, "time", SVG))).toContain("1 Statement ahead");
        const three = submit(two, "the seat is freed");
        expect(statusLine(pageHtml(three, "time", SVG))).toContain("2 Statements ahead");
        const processing = startProcessing(three, nextToProcess(three)!.id);
        expect(statusLine(pageHtml(processing, "time", SVG))).toContain("2 Statements ahead");
    });

    test("names the Modeler of a queued Statement", () => {
        const two = submit(submit(oneEvent, "the customer cancels", "Ann"), "the refund is paid", "Ben");
        expect(statusLine(pageHtml(two, "time", SVG))).toMatch(
            /Ben&#39;s Statement is queued: <q>the refund is paid<\/q>, 1 Statement ahead of it/,
        );
    });

    test("names the Modeler of the Statement being processed", () => {
        const queued = submit(oneEvent, "the customer cancels", "Ben");
        const line = statusLine(pageHtml(startProcessing(queued, nextToProcess(queued)!.id), "time", SVG));
        expect(line).toMatch(/Ben&#39;s Statement is being processed: <q>the customer cancels<\/q><\/span>/);
    });

    test("while the queue is being processed, names the Modeler of the newest Statement in it, with those ahead of it", () => {
        const two = submit(submit(oneEvent, "the customer cancels", "Ann"), "the refund is paid", "Ben");
        const line = statusLine(pageHtml(startProcessing(two, nextToProcess(two)!.id), "time", SVG));
        expect(line).toMatch(
            /Ben&#39;s Statement is being processed: <q>the refund is paid<\/q>, 1 Statement ahead of it/,
        );
        expect(line).toContain('class="spin"');
    });

    test("names the Modeler of a failed Statement, escaped", () => {
        const queued = submit(oneEvent, "the customer cancels", "<Ben>");
        const line = statusLine(
            pageHtml(fail(queued, nextToProcess(queued)!.id, { kind: "statement", reason: "boom" }), "time", SVG),
        );
        expect(line).toMatch(/&lt;Ben&gt;&#39;s Statement <q>the customer cancels<\/q> failed: boom/);
    });

    test("shows the Statement being processed, with a spinner", () => {
        const queued = submit(oneEvent, "the customer cancels");
        const line = statusLine(pageHtml(startProcessing(queued, nextToProcess(queued)!.id), "time", SVG));
        expect(line).toContain("the customer cancels");
        expect(line).toContain('class="spin"');
    });

    test("shows the summary of a processed Statement", () => {
        expect(statusLine(pageHtml(oneEvent, "time", SVG))).toContain("Added Domain Event Ticket Booked");
    });

    test("shows “no change” muted", () => {
        const line = statusLine(pageHtml(processed(oneEvent, "hm", [], "no change"), "time", SVG));
        expect(line).toMatch(/class="[^"]*muted[^"]*"[^>]*>no change/);
        expect(statusLine(pageHtml(oneEvent, "time", SVG))).not.toContain("muted");
    });

    test("shows a failed Statement's error, with Retry and Remove", () => {
        const id = failed.statements.at(-1)!.id;
        const line = statusLine(pageHtml(failed, "time", SVG));
        expect(line).toContain("Claude refused &lt;this&gt;");
        expect(line).toMatch(new RegExp(`<button[^>]*hx-post="${BASE}/statements/${id}/retry"[^>]*>Retry</button>`));
        expect(line).toMatch(new RegExp(`<button[^>]*hx-post="${BASE}/statements/${id}/remove"[^>]*>Remove</button>`));
        expect(line).not.toContain("waiting");
    });

    test("for a key failure, makes “Paste one” a link that opens the Room dialog at the API Key", () => {
        const queued = submit(oneEvent, "the customer cancels");
        const id = nextToProcess(queued)!.id;
        const noKey = fail(startProcessing(queued, id), id, { kind: "noApiKey", deletedAt: null });
        const line = statusLine(pageHtml(noKey, "time", SVG));
        expect(line).toMatch(
            /failed: This Room has no API Key\. <button type="button" class="paste-api-key"[^>]* data-open-room[^>]* data-open-api-key[^>]*>Paste one<\/button>, and this Model goes on by itself\./,
        );
        expect(line).toContain(`hx-get="/app/rooms/${ROOM.id}/dialog"`);
    });

    test("for a refused API Key, makes “Paste a new one” the link", () => {
        const queued = submit(oneEvent, "the customer cancels");
        const id = nextToProcess(queued)!.id;
        const refused = fail(startProcessing(queued, id), id, { kind: "apiKeyRefused", hint: "sk-ant-api03-R2D…igAA" });
        expect(statusLine(pageHtml(refused, "time", SVG))).toMatch(
            /Claude refused the API Key sk-ant-api03-R2D…igAA\. <button[^>]*>Paste a new one<\/button>, and this Model/,
        );
    });

    test("for any other failure has no link", () => {
        const queued = submit(oneEvent, "the customer cancels");
        const id = nextToProcess(queued)!.id;
        const busy = fail(startProcessing(queued, id), id, { kind: "claudeBusy" });
        const line = statusLine(pageHtml(busy, "time", SVG));
        expect(line).toContain("failed: Claude is busy. Try again in a minute.");
        expect(line).not.toContain("paste-api-key");
    });

    test("counts the Statements waiting behind a failed one, and shows the failed one, not the newer ones", () => {
        const one = submit(failed, "the seat is freed");
        expect(statusLine(pageHtml(one, "time", SVG))).toContain("1 Statement waiting");
        const two = submit(one, "the refund is paid");
        const line = statusLine(pageHtml(two, "time", SVG));
        expect(line).toContain("2 Statements waiting");
        expect(line).toContain("Claude refused");
        expect(line).not.toContain("the refund is paid");
    });

    test("escapes the Statement's text and summary", () => {
        const queued = submit(oneEvent, "<script>alert(1)</script>");
        expect(statusLine(pageHtml(queued, "time", SVG))).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
        const done = processed(emptyState(), "x", [{ op: "set_title", title: "T" }], "Set <b>T</b>");
        expect(statusLine(pageHtml(done, "time", SVG))).toContain("Set &lt;b&gt;T&lt;/b&gt;");
    });

    test("follows every response out of band", () => {
        const html = fragmentHtml(failed, "time", diagramKey(failed, "time", SVG));
        expect(statusLine(html)).toContain('hx-swap-oob="outerMorph"');
        expect(statusLine(html)).toContain("Claude refused");
    });
});

describe("the side panel", () => {
    test("holds the Statements next to the diagram", () => {
        const html = pageHtml(oneEvent, "time", SVG);
        const panel = html.indexOf('id="side-panel"');
        expect(panel).toBeGreaterThan(html.indexOf('id="diagram"'));
        expect(html.indexOf('id="statements"')).toBeGreaterThan(panel);
    });

    test("has a button that collapses and expands it", () => {
        expect(pageHtml(oneEvent, "time", SVG)).toMatch(/<button[^>]*aria-controls="side-panel"[^>]*aria-expanded=/);
    });
});

describe("the field panel on the page", () => {
    const booking = withModel(emptyState(), [
        { op: "add_element", id: "book", kind: "command", label: "Book Ticket" },
        { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
        { op: "add_link", from: "book", to: "ticket" },
        { op: "add_element", id: "customer", kind: "actor", label: "Customer" },
    ]);
    const drawnFrom = (state: State, view: View) =>
        Some({ ...DRAWN, hash: drawingSource(state.model, view).hash }) as Option<Drawing>;
    const answer = (state: State, drawing: Option<Drawing>, openElement: string | null = null) =>
        String(
            <Fragment
                {...AT}
                state={state}
                version={VERSION}
                open={{ view: "time" }}
                sentKey={null}
                drawing={drawing}
                openElement={openElement}
                answers="polling"
            />,
        );
    const hashOn = (html: string, id: string) => tagWithId(html, id).match(/data-hash="([^"]*)"/)?.[1];

    test("is closed when the page loads, beside the Statements", () => {
        const html = pageHtml(booking, "time", SVG);
        expect(tagWithId(html, "statements")).not.toBe("");
        expect(html).toMatch(/<section id="field-panel"[^>]* hidden/);
    });

    test("comes with polling only while it is open, and the field with the Statement never does", () => {
        expect(answer(booking, SVG)).not.toContain('id="field-panel"');
        const html = answer(booking, SVG, "book");
        expect(html).toMatch(/<section id="field-panel"[^>]*data-element="book"[^>]*hx-swap-oob="outerMorph"/);
        expect(html).toContain('id="statements"');
        expect(html).not.toContain('id="dictation"');
    });

    test("stays open when the Modeler switches Views", () => {
        const html = String(
            <Main
                {...AT}
                state={booking}
                version={VERSION}
                open={{ view: "responsibility" }}
                drawing={SVG}
                openElement="book"
            />,
        );
        expect(tagWithId(html, "field-panel")).toContain('data-element="book"');
    });

    test.each<[View, string]>([
        ["time", "{&quot;e1&quot;:&quot;book&quot;,&quot;e3&quot;:&quot;customer&quot;}"],
        // It draws no Actors.
        ["responsibility", "{&quot;e1&quot;:&quot;book&quot;}"],
    ])("is opened by the Command and the Actor in the %s View, not by others", (view, opened) => {
        const html = pageHtml(booking, view, drawnFrom(booking, view));
        expect(tagWithId(html, "openers")).toContain(`data-elements="${opened}"`);
        expect(hashOn(html, "openers")).toBe(hashOn(html, "picture")!);
    });

    test("is not opened from a drawing of an older Model, whose aliases may name other Elements", () => {
        const later = withModel(booking, [{ op: "remove_element", id: "ticket" }]);
        const older = drawnFrom(booking, "time");
        expect(tagWithId(pageHtml(later, "time", older), "openers")).toContain('data-elements="{}"');
        // A page that shows this drawing already keeps what it knows about it.
        expect(answer(later, older)).not.toContain('id="openers"');
        expect(answer(later, drawnFrom(later, "time"))).toContain('id="openers"');
    });
});

describe("the .puml file", () => {
    test("is the open View's .puml, served as an attachment by default", () => {
        const file = pumlFile(withComponent, "responsibility", false);
        expect(file.text).toBe(diagramPuml(withComponent, "responsibility"));
        expect(file.headers["Content-Disposition"]).toBe('attachment; filename="event-storming-responsibility.puml"');
    });

    test("is the same text, served inline, when Copy asks for it", () => {
        const file = pumlFile(withComponent, "time", true);
        expect(file.text).toBe(diagramPuml(withComponent, "time"));
        expect(file.headers["Content-Disposition"]).toBe("inline");
    });
});

describe("the Bounded Context of the Model", () => {
    const two = {
        ...AT,
        boundedContext: 2,
        boundedContexts: [...IN_CONTEXT.boundedContexts, { number: 2, name: "Ware <house>", modelCount: 0 }],
    };
    const page = (at: typeof AT) =>
        String(
            <Page
                {...at}
                state={emptyState()}
                version={VERSION}
                open={{ view: "time" }}
                drawing={None}
                modeler={None}
            />,
        );

    test("is chosen in the header, among all names of the Room, and saved at once", () => {
        const html = page(two);
        const form = html.match(/<form id="bounded-context"[\s\S]*?<\/form>/)?.[0] ?? "";
        expect(html.indexOf(form)).toBeLessThan(html.indexOf("</header>"));
        expect(form).toContain(`hx-post="${BASE}/bounded-context"`);
        expect(form).toContain('hx-trigger="change"');
        expect(form).toMatch(/<label for="([^"]+)">Bounded Context<\/label><select id="\1" name="boundedContext"/);
        expect(form).toContain('<option value="1">Default context</option>');
        expect(form).toMatch(/<option value="2" selected[^>]*>Ware &lt;house&gt;<\/option>/);
    });

    test("leads to those of the Room at the top, also while the Room has only one", () => {
        for (const at of [AT, two]) {
            const html = page(at);
            const link = `<a href="/app/rooms/${ROOM.id}/bounded-contexts">Bounded Contexts</a>`;
            expect(html).toContain(link);
            expect(html.indexOf(link)).toBeLessThan(html.indexOf('id="dictation"'));
        }
    });

    test("can't be chosen while the Room has only one", () => {
        expect(page(AT)).toMatch(/<form id="bounded-context"[^>]*><\/form>/);
    });

    test("comes with polling, as a new select once another Modeler chose another one", () => {
        const select = (at: typeof AT) =>
            String(
                <Fragment
                    {...at}
                    state={emptyState()}
                    version={VERSION}
                    open={{ view: "time" }}
                    sentKey={null}
                    drawing={None}
                    answers="polling"
                />,
            ).match(/<form id="bounded-context"[^>]*hx-swap-oob="outerMorph"[^>]*>.*?<select id="([^"]+)"/)?.[1];
        expect(select(two)).toBeDefined();
        // htmx morphs a select with the same ID, and then the browser keeps showing what was chosen in it.
        expect(select({ ...two, boundedContext: 1 })).not.toBe(select(two));
    });
});
