import { describe, expect, test } from "bun:test";
import { None, type Option, Some } from "ts-results-es";
import type { ModelOnWall } from "../../application/room-service";
import type { BoundedContextInRoom } from "../../domain/bounded-contexts";
import { applyChanges, emptyModel, type Model } from "../../domain/model";
import type { DrawingOnWall, ModelTakenOff, WallInRoom } from "../../domain/repositories";
import type { Room, Wall } from "../../domain/room";
import { wayByRoom } from "./urls";
import { ErrorPage, Landing, ModelsOnWall, WallPage, WallUpdate, wallFingerprint } from "./wall";

describe("the landing page", () => {
    test("asks for a Room name and starts the Room with a plain form post", () => {
        const html = String(<Landing />);
        expect(html).toStartWith("<!DOCTYPE html>");
        expect(html).toMatch(/<form method="post" action="\/app\/rooms">/);
        expect(html).toMatch(/<input [^>]*name="name"[^>]*required[^>]*maxlength="80"/);
        expect(html).toMatch(/<button type="submit">Start a Room<\/button>/);
    });

    test("says why a name was not taken, and keeps what was typed", () => {
        const html = String(<Landing name={"x".repeat(81)} reason="tooLong" />);
        expect(html).toContain("A Room name has at most 80 characters.");
        expect(html).toContain(`value="${"x".repeat(81)}"`);
        expect(String(<Landing name=" " reason="empty" />)).toContain("Give the Room a name.");
    });

    test("escapes what was typed", () => {
        expect(String(<Landing name={'"><script>'} reason="tooLong" />)).not.toContain("<script>");
    });
});

describe("the error page", () => {
    test("shows the message, escaped", () => {
        const html = String(<ErrorPage message="Dictastorm can't reach <its> database" />);
        expect(html).toStartWith("<!DOCTYPE html>");
        expect(html).toContain("Dictastorm can&#39;t reach &lt;its&gt; database");
    });
});

const ROOM: Room = {
    id: "AbCdEfGhIjKlMnOpQr-_09",
    name: "Pizza <Shop>",
    nextWall: 2,
    closedAt: null,
    restricted: false,
    nextModel: 3,
    nextBoundedContext: 3,
    nextModule: 1,
    apiKey: { hint: "sk-ant-api03-R2D…igAA", deletedAt: null, refused: false },
};
/** By the Room's own URL, as a Modeler comes. */
const WAY = wayByRoom(ROOM.id);
const WALL: Wall = { number: 1, name: "default", position: 1, order: "alphabetic" };
const WALLS: WallInRoom[] = [
    { ...WALL, modelCount: 2 },
    { number: 3, name: "Ideas &", position: 2, order: "newestFirst", modelCount: 0 },
];
/** The Room's only Bounded Context. */
const CONTEXTS: BoundedContextInRoom[] = [{ number: 1, name: "Default context", modelCount: 2 }];
const MODEL_URL = `/app/rooms/${ROOM.id}/models/1`;

const titled: Model = applyChanges(emptyModel(), [{ op: "set_title", title: "Pizza Delivery" }]);
const withComponent: Model = applyChanges(titled, [
    { op: "add_element", id: "cart", kind: "component", label: "Cart" },
]);

/** Model 1 on the Wall, with something to draw in both Views; neither is drawn unless given. */
const onWall = (over: Partial<ModelOnWall> = {}): ModelOnWall => ({
    number: 1,
    boundedContext: { number: 1, name: "Default context" },
    version: 3,
    model: withComponent,
    statementCount: 2,
    drawings: { time: None, responsibility: None },
    ...over,
});

const drawing = (hash: string | null, error: string | null = null): Option<DrawingOnWall> => Some({ hash, error });

const wallHtml = (modelsOnWall: ModelOnWall[]) =>
    String(
        <WallPage
            way={WAY}
            room={ROOM}
            wall={WALL}
            walls={WALLS}
            boundedContexts={CONTEXTS}
            modelsOnWall={modelsOnWall}
        />,
    );
const modelsHtml = (modelsOnWall: ModelOnWall[]) =>
    String(
        <ModelsOnWall
            way={WAY}
            room={ROOM}
            wall={WALL}
            walls={WALLS}
            boundedContexts={CONTEXTS}
            modelsOnWall={modelsOnWall}
        />,
    );

/** The fingerprint of the Models on Wall 1, among the Room's Walls. */
const fp = (modelsOnWall: ModelOnWall[], wall: Wall = WALL, walls: WallInRoom[] = WALLS) =>
    wallFingerprint({ room: ROOM, wall, walls, boundedContexts: CONTEXTS, modelsOnWall });

/** The element with the id, cut out of the markup up to its end tag. */
const tagOf = (html: string, id: string) => html.match(new RegExp(`<(\\w+) id="${id}"[^]*?</\\1>`))?.[0] ?? "";

/** The thumbnail of one View, cut out of the Model on the Wall. */
const thumbnail = (m: ModelOnWall, view: "time" | "responsibility") =>
    modelsHtml([m]).match(new RegExp(`<a class="thumbnail" data-view="${view}"[^]*?</a>`))?.[0] ?? "";

describe("a Wall", () => {
    test("has the Room's name as its heading, escaped, which opens the Room dialog", () => {
        const html = wallHtml([]);
        expect(html).toStartWith("<!DOCTYPE html>");
        expect(html).toMatch(
            /<h1 id="room-heading"><button type="button" class="room-button" data-open-room[^>]*>Pizza &lt;Shop&gt;<\/button><\/h1>/,
        );
    });

    test("loads Plausible's script when it has a URL, and no polling brings it", () => {
        const url = "https://plausible.io/js/pa-test.js";
        const html = String(
            <WallPage
                way={WAY}
                room={ROOM}
                wall={WALL}
                walls={WALLS}
                boundedContexts={CONTEXTS}
                modelsOnWall={[]}
                plausibleScriptUrl={url}
            />,
        );
        expect(html.slice(0, html.indexOf("</head>"))).toContain(`<script async="" src="${url}"></script>`);
        expect(wallHtml([])).not.toContain("plausible");
        expect(modelsHtml([])).not.toContain("plausible");
    });

    test("without an API Key has the red badge beside the Room's name, also in what its poll brings", () => {
        const noKey = { ...ROOM, apiKey: { ...ROOM.apiKey, hint: null } };
        const html = String(
            <WallPage way={WAY} room={noKey} wall={WALL} walls={WALLS} boundedContexts={CONTEXTS} modelsOnWall={[]} />,
        );
        expect(html).toMatch(
            /<h1 id="room-heading"><button[^>]*>Pizza &lt;Shop&gt;<\/button> <button[^>]*class="no-api-key"/,
        );
        expect(wallHtml([])).not.toContain('class="no-api-key"');
        const update = String(
            <WallUpdate
                way={WAY}
                room={noKey}
                wall={WALL}
                walls={WALLS}
                boundedContexts={CONTEXTS}
                modelsOnWall={[]}
            />,
        );
        expect(tagOf(update, "room-heading")).toContain(">No API Key</button>");
    });

    test("opens the Room dialog with a Room… button too, and has the dialog", () => {
        const html = wallHtml([]);
        expect(html).toMatch(/<button type="button" class="room-button" data-open-room[^>]*>Room…<\/button>/);
        expect(html).toContain('<dialog id="room-dialog"');
        expect(html).toContain('<script src="/app/room.js" defer=""></script>');
    });

    test("leads to the Room's Bounded Contexts beside Room…, also while there is only one", () => {
        expect(wallHtml([])).toMatch(
            new RegExp(
                `<a [^>]*href="/app/rooms/${ROOM.id}/bounded-contexts"[^>]*>Bounded Contexts</a><button[^>]*>Room…`,
            ),
        );
    });

    test("has a New Model button that hangs a new Model on this Wall and opens it", () => {
        expect(wallHtml([])).toMatch(
            new RegExp(
                `<form method="post" action="/app/rooms/${ROOM.id}/walls/1/models"[^>]*><button[^>]*>New Model</button>`,
            ),
        );
    });

    test("polls its Models every 5 s while its tab is visible", () => {
        const html = wallHtml([onWall()]);
        expect(html).toContain(`hx-get="/app/rooms/${ROOM.id}/walls/1/models"`);
        expect(html).toContain(
            `hx-trigger="load, every 5s [document.visibilityState === &#39;visible&#39;], roomChanged from:body"`,
        );
        expect(html).toContain('<script src="/app/htmx.min.js"></script>');
    });

    test("says so while no Model hangs on it", () => {
        expect(wallHtml([])).toContain("No Model hangs on this Wall yet.");
        expect(wallHtml([onWall()])).not.toContain("No Model hangs on this Wall yet.");
    });

    test("sends back, when it polls, the fingerprint of what it shows", () => {
        const shown = [onWall()];
        expect(modelsHtml(shown)).toContain(`hx-vals="{&quot;fingerprint&quot;:&quot;${fp(shown)}&quot;}"`);
    });
});

describe("the Walls of a Room", () => {
    test("are tabs under the heading, each with its name, escaped, and its number of Models", () => {
        const html = wallHtml([]);
        expect(html).toContain(
            `<a href="/app/rooms/${ROOM.id}/walls/1" aria-current="page">default <span class="count">2</span></a>`,
        );
        expect(html).toContain(`<a href="/app/rooms/${ROOM.id}/walls/3">Ideas &amp; <span class="count">0</span></a>`);
    });

    test("end in a + tab that asks for a name and adds the Wall", () => {
        const html = wallHtml([]);
        expect(html).toMatch(/<summary[^>]*>\+<\/summary>/);
        expect(html).toMatch(new RegExp(`<form method="post" action="/app/rooms/${ROOM.id}/walls">`));
        expect(html).toMatch(/<input [^>]*name="name"[^>]*required[^>]*maxlength="80"/);
        expect(html).toContain('<input type="hidden" name="from" value="1"/>');
    });

    test("have ✎ beside them, which renames the one that is shown", () => {
        const html = wallHtml([]);
        expect(html).toMatch(/<summary[^>]*aria-label="Rename this Wall"[^>]*>✎<\/summary>/);
        const form = html.match(
            new RegExp(`<form method="post" action="/app/rooms/${ROOM.id}/walls/1/name">.*?</form>`),
        );
        expect(form?.[0]).toMatch(/<input [^>]*name="name"[^>]*value="default"[^>]*required[^>]*maxlength="80"/);
        expect(html).not.toContain("/walls/3/name");
    });

    test("say why a new name for the Wall was refused, and leave only ✎ open", () => {
        const html = String(
            <WallPage
                way={WAY}
                room={ROOM}
                wall={WALL}
                walls={WALLS}
                boundedContexts={CONTEXTS}
                modelsOnWall={[]}
                refused={{ what: "wall", name: "ideas", reason: "taken" }}
            />,
        );
        const open = [...html.matchAll(/<details[^>]* open.*?<\/details>/g)].map((m) => m[0]);
        expect(open).toHaveLength(1);
        expect(open[0]).toContain("/walls/1/name");
        expect(open[0]).toContain("This Room has a Wall of that name already.");
        expect(open[0]).toContain('value="ideas"');
    });

    test("say why a Wall's name was refused, keep what was typed, and leave the + tab open", () => {
        const html = String(
            <WallPage
                way={WAY}
                room={ROOM}
                wall={WALL}
                walls={WALLS}
                boundedContexts={CONTEXTS}
                modelsOnWall={[]}
                refused={{ what: "newWall", name: "ideas", reason: "taken" }}
            />,
        );
        expect(html).toContain("This Room has a Wall of that name already.");
        expect(html).toContain('value="ideas"');
        expect(html).toMatch(/<details[^>]* open/);
        expect(wallHtml([])).not.toMatch(/<details[^>]* open/);
        const refused = (reason: "empty" | "tooLong") =>
            String(
                <WallPage
                    way={WAY}
                    room={ROOM}
                    wall={WALL}
                    walls={WALLS}
                    boundedContexts={CONTEXTS}
                    modelsOnWall={[]}
                    refused={{ what: "newWall", name: "", reason }}
                />,
            );
        expect(refused("empty")).toContain("Give the Wall a name.");
        expect(refused("tooLong")).toContain("A Wall name has at most 80 characters.");
    });
});

describe("a Wall's order", () => {
    test("is a select right of the tabs, before New Model, showing the Wall's order", () => {
        const html = wallHtml([]);
        expect(html).toContain('<option value="alphabetic" selected="">Alphabetic</option>');
        expect(html).toContain('<option value="oldestFirst">Oldest first</option>');
        expect(html).toContain('<option value="newestFirst">Newest first</option>');
        expect(html.indexOf('name="order"')).toBeLessThan(html.indexOf("New Model"));
        expect(html.indexOf("Ideas &amp;")).toBeLessThan(html.indexOf('name="order"'));
    });

    test("is saved as soon as it changes, and the Models come back in the new order", () => {
        expect(wallHtml([])).toMatch(
            new RegExp(
                `<form[^>]* hx-post="/app/rooms/${ROOM.id}/walls/1/order" hx-trigger="change" hx-target="#models-on-wall" hx-swap="outerMorph"`,
            ),
        );
    });
});

describe("what a Wall's poll brings", () => {
    test("is its Models, and its tabs and order for the Wall bar", () => {
        const html = String(
            <WallUpdate
                way={WAY}
                room={ROOM}
                wall={{ ...WALL, order: "newestFirst" }}
                walls={WALLS}
                boundedContexts={CONTEXTS}
                modelsOnWall={[]}
            />,
        );
        expect(html).toStartWith('<div id="models-on-wall"');
        expect(html).toMatch(/<ul id="wall-tabs"[^>]* hx-swap-oob="true"/);
        expect(html).toMatch(/<select id="wall-order"[^>]* hx-swap-oob="true"/);
        expect(html).toMatch(/<h1 id="room-heading" hx-swap-oob="true"><button[^>]*>Pizza &lt;Shop&gt;<\/button>/);
        expect(html).toContain('<option value="newestFirst" selected="">Newest first</option>');
    });
});

describe("the fingerprint of the Models on a Wall", () => {
    const fingerprint = (over: Partial<ModelOnWall>) => fp([onWall(over)]);

    test("stays the same while nothing changes", () => {
        expect(fp([onWall()])).toBe(fp([onWall()]));
    });

    test("changes with a Model's version, Title or Statement count, or its drawings", () => {
        const before = fingerprint({});
        expect(fingerprint({ version: 4 })).not.toBe(before);
        expect(fingerprint({ model: emptyModel() })).not.toBe(before);
        expect(fingerprint({ statementCount: 3 })).not.toBe(before);
        expect(fingerprint({ drawings: { time: drawing("h3"), responsibility: None } })).not.toBe(before);
        expect(fingerprint({ drawings: { time: drawing(null, "timeout"), responsibility: None } })).not.toBe(
            fingerprint({ drawings: { time: drawing(null), responsibility: None } }),
        );
    });

    test("changes when a Model is hung or the order changes", () => {
        const one = fp([onWall()]);
        const two = fp([onWall(), onWall({ number: 2 })]);
        expect(two).not.toBe(one);
        expect(fp([onWall({ number: 2 }), onWall()])).not.toBe(two);
    });

    test("changes with the Room's name", () => {
        const renamed = { ...ROOM, name: "Pizza Place" };
        expect(
            wallFingerprint({ room: renamed, wall: WALL, walls: WALLS, boundedContexts: CONTEXTS, modelsOnWall: [] }),
        ).not.toBe(fp([]));
    });

    test("changes when the Room's API Key is removed, so that the badge shows", () => {
        const noKey = { ...ROOM, apiKey: { ...ROOM.apiKey, hint: null } };
        expect(
            wallFingerprint({ room: noKey, wall: WALL, walls: WALLS, boundedContexts: CONTEXTS, modelsOnWall: [] }),
        ).not.toBe(fp([]));
    });

    test("changes when Claude refuses the Room's API Key, so that the badge shows", () => {
        const refused = { ...ROOM, apiKey: { ...ROOM.apiKey, refused: true } };
        expect(
            wallFingerprint({ room: refused, wall: WALL, walls: WALLS, boundedContexts: CONTEXTS, modelsOnWall: [] }),
        ).not.toBe(fp([]));
    });

    test("changes with the Wall's order, and with the Room's Walls, their names and numbers of Models", () => {
        const before = fp([onWall()]);
        expect(fp([onWall()], { ...WALL, order: "oldestFirst" })).not.toBe(before);
        expect(fp([onWall()], WALL, WALLS.slice(0, 1))).not.toBe(before);
        expect(fp([onWall()], WALL, [WALLS[0]!, { ...WALLS[1]!, name: "Payments" }])).not.toBe(before);
        expect(fp([onWall()], WALL, [WALLS[0]!, { ...WALLS[1]!, modelCount: 1 }])).not.toBe(before);
    });
});

describe("a Model on the Wall", () => {
    test("shows the Model's Title, linked to the Model, and how many Statements it has", () => {
        const html = modelsHtml([onWall()]);
        expect(html).toContain(`<a class="title" href="${MODEL_URL}">Pizza Delivery</a>`);
        expect(html).toContain("2 Statements");
        expect(modelsHtml([onWall({ statementCount: 1 })])).toContain("1 Statement<");
    });

    test("of a Model without a Title says it is untitled", () => {
        expect(modelsHtml([onWall({ model: emptyModel() })])).toContain(
            `<a class="title untitled" href="${MODEL_URL}">Untitled</a>`,
        );
    });

    test("hangs in the order given", () => {
        const html = modelsHtml([onWall({ number: 2 }), onWall({ number: 1 })]);
        expect(html.indexOf("/models/2")).toBeLessThan(html.indexOf("/models/1"));
    });
});

describe("the line with a Model's Components, Gaps and Hot Spots", () => {
    const lineOf = (components: number, gaps: number, hotSpots: number) =>
        modelsHtml([onWall({ counts: { components, gaps, hotSpots } })]).match(/<p class="counts">(.*?)<\/p>/)?.[1];

    test("counts each, and leaves out zeros", () => {
        expect(lineOf(5, 3, 1)).toBe("5 Components · 3 Gaps · 1 Hot Spot");
        expect(lineOf(1, 1, 2)).toBe("1 Component · 1 Gap · 2 Hot Spots");
        expect(lineOf(0, 0, 1)).toBe("1 Hot Spot");
    });

    test("is not there for a Model with none of them", () => {
        expect(lineOf(0, 0, 0)).toBeUndefined();
    });

    test("is fetched as soon as the page is loaded, and only then", () => {
        const triggerOf = (html: string) => html.match(/hx-trigger="([^"]*every[^"]*)"/)?.[1];
        expect(triggerOf(modelsHtml([onWall()]))).toStartWith("load, every 5s");
        expect(triggerOf(modelsHtml([onWall({ counts: { components: 0, gaps: 0, hotSpots: 0 } })]))).toStartWith(
            "every 5s",
        );
        expect(triggerOf(modelsHtml([]))).toStartWith("every 5s");
    });

    test("is part of the fingerprint, but a Model without a line has the same one before and after the first poll", () => {
        const withCounts = (gaps: number) => fp([onWall({ counts: { components: 0, gaps, hotSpots: 0 } })]);
        expect(withCounts(1)).not.toBe(withCounts(2));
        expect(withCounts(1)).not.toBe(fp([onWall()]));
        expect(withCounts(0)).toBe(fp([onWall()]));
    });
});

describe("taking a Model off its Wall", () => {
    const takenOff = (number: number, title: string | null): ModelTakenOff => ({
        number,
        title,
        takenOffAt: new Date(Date.UTC(2026, 11, 8, 10, number)),
    });
    const takenOffListOf = (html: string) => html.match(/<details class="taken-off"[\s\S]*?<\/details>/)?.[0] ?? "";

    test("each painting has a Take off button, which answers with the Wall", () => {
        const html = modelsHtml([onWall()]);
        expect(html).toMatch(
            new RegExp(
                `<button class="take-off" hx-post="${MODEL_URL}/take-off" hx-target="#models-on-wall" hx-swap="outerMorph"[^>]*>Take off</button>`,
            ),
        );
    });

    test("afterwards says which Model was taken off which Wall, with Undo, which hangs it back", () => {
        const html = String(
            <ModelsOnWall
                way={WAY}
                room={ROOM}
                wall={WALL}
                walls={WALLS}
                boundedContexts={CONTEXTS}
                modelsOnWall={[]}
                takenOff={[takenOff(1, "Pizza <Delivery>")]}
                tookOff={takenOff(1, "Pizza <Delivery>")}
            />,
        );
        expect(html).toContain("“Pizza &lt;Delivery&gt;” taken off default.");
        expect(html).toMatch(new RegExp(`<button hx-post="${MODEL_URL}/hang-back"[^>]*>Undo</button>`));
        const untitled = String(
            <ModelsOnWall
                way={WAY}
                room={ROOM}
                wall={WALL}
                walls={WALLS}
                boundedContexts={CONTEXTS}
                modelsOnWall={[]}
                tookOff={takenOff(1, null)}
            />,
        );
        expect(untitled).toContain("“Untitled” taken off default.");
    });

    test("lists the Models taken off under one line, “Taken off”, at the foot of the Wall, closed", () => {
        const html = String(
            <ModelsOnWall
                way={WAY}
                room={ROOM}
                wall={WALL}
                walls={WALLS}
                boundedContexts={CONTEXTS}
                modelsOnWall={[onWall({ number: 3 })]}
                takenOff={[takenOff(2, "Pizza Delivery"), takenOff(1, null)]}
            />,
        );
        const list = takenOffListOf(html);
        expect(list).toStartWith('<details class="taken-off"><summary>Taken off (2)</summary>');
        expect(html.indexOf("/models/3")).toBeLessThan(html.indexOf(list));
        expect(list).toContain(`href="/app/rooms/${ROOM.id}/models/2">Pizza Delivery</a>`);
        expect(list.indexOf("/models/2")).toBeLessThan(list.indexOf("/models/1"));
        expect(list).toMatch(
            new RegExp(`<button hx-post="/app/rooms/${ROOM.id}/models/1/hang-back"[^>]*>Hang back</button>`),
        );
    });

    test("is shown closed: the Wall's script keeps it open in the browser that opened it", () => {
        const html = String(
            <WallPage
                way={WAY}
                room={ROOM}
                wall={WALL}
                walls={WALLS}
                boundedContexts={CONTEXTS}
                modelsOnWall={[]}
                takenOff={[takenOff(1, null)]}
            />,
        );
        expect(html).toContain('<script src="/app/wall.js" defer=""></script>');
        expect(takenOffListOf(html)).toStartWith('<details class="taken-off"><summary>');
        expect(takenOffListOf(html)).not.toContain("hx-vals");
    });

    test("shows no “Taken off” list while nothing is taken off", () => {
        expect(modelsHtml([onWall()])).not.toContain("Taken off");
    });

    test("changes the fingerprint, so that every browser in the Room sees it", () => {
        expect(
            wallFingerprint({
                room: ROOM,
                wall: WALL,
                walls: WALLS,
                boundedContexts: CONTEXTS,
                modelsOnWall: [],
                takenOff: [takenOff(1, null)],
            }),
        ).not.toBe(fp([]));
    });
});

describe("a thumbnail", () => {
    test("links to the Model, open in its View", () => {
        expect(thumbnail(onWall(), "time")).toContain(`href="${MODEL_URL}?view=time"`);
        expect(thumbnail(onWall(), "responsibility")).toContain(`href="${MODEL_URL}?view=responsibility"`);
    });

    test("while there is no drawing says “Drawing…”", () => {
        const html = thumbnail(onWall(), "time");
        expect(html).toContain("Drawing…");
        expect(html).not.toContain("<img");
    });

    test("of a drawing is the stored SVG, with the drawing's hash in its URL", () => {
        const html = thumbnail(onWall({ drawings: { time: drawing("h5"), responsibility: None } }), "time");
        expect(html).toContain(`<img src="${MODEL_URL}/views/time.svg?v=h5"`);
        expect(html).not.toContain("Drawing…");
    });

    test("after a failure shows the last good SVG, and not the error", () => {
        const failed = onWall({
            drawings: { time: drawing("h5", "PlantUML server: timeout"), responsibility: None },
        });
        const html = thumbnail(failed, "time");
        expect(html).toContain(`<img src="${MODEL_URL}/views/time.svg?v=h5"`);
        expect(html).not.toContain("PlantUML");
        expect(html).not.toContain("Can&#39;t draw");
    });

    test("after a failure without a good SVG says it can't draw", () => {
        const failed = onWall({
            drawings: { time: drawing(null, "PlantUML server: timeout"), responsibility: None },
        });
        const html = thumbnail(failed, "time");
        expect(html).toContain("Can&#39;t draw");
        expect(html).not.toContain("<img");
        expect(html).not.toContain("PlantUML");
    });

    test("of an empty View shows the hint in small type, whatever is stored", () => {
        const empty = onWall({ model: titled, drawings: { time: None, responsibility: drawing(null) } });
        expect(thumbnail(empty, "responsibility")).toContain(
            '<p class="hint">The Time-based View has no Components yet.',
        );
        expect(thumbnail(onWall({ model: emptyModel() }), "time")).toContain(
            '<p class="hint">The Model is empty. Dictate a first Statement.</p>',
        );
    });
});

describe("the Bounded Context of a Model on the Wall", () => {
    const two = (name: string): BoundedContextInRoom[] => [...CONTEXTS, { number: 2, name, modelCount: 1 }];
    const props = (boundedContexts: BoundedContextInRoom[]) => {
        const { number, name } = boundedContexts.at(-1)!;
        return {
            room: ROOM,
            wall: WALL,
            walls: WALLS,
            boundedContexts,
            modelsOnWall: [onWall({ boundedContext: { number, name } })],
        };
    };

    test("stands under its Title", () => {
        const html = String(<ModelsOnWall way={WAY} {...props(two("Ware <house>"))} />);
        expect(html).toMatch(/>Pizza Delivery<\/a><p class="bounded-context">Ware &lt;house&gt;<\/p>/);
    });

    test("isn't there while the Room has only one", () => {
        expect(String(<ModelsOnWall way={WAY} {...props(CONTEXTS)} />)).not.toContain("bounded-context");
    });

    test("reaches every browser when it is renamed, or when the Room gets a second one", () => {
        const before = wallFingerprint(props(two("Warehouse")));
        expect(wallFingerprint(props(two("Stock")))).not.toBe(before);
        const one = { ...props(CONTEXTS) };
        expect(wallFingerprint({ ...one, boundedContexts: two("Stock") })).not.toBe(wallFingerprint(one));
    });
});
