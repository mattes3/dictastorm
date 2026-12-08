import { describe, expect, test } from "bun:test";
import { None, type Option, Some } from "ts-results-es";
import type { ModelOnWall } from "../../application/model-service";
import { applyChanges, emptyModel, type Model } from "../../domain/model";
import type { DrawingOnWall, ModelTakenOff } from "../../domain/repositories";
import type { Room, Wall } from "../../domain/room";
import { ErrorPage, Landing, ModelsOnWall, WallPage, wallFingerprint } from "./wall";

describe("the landing page", () => {
    test("asks for a Room name and starts the Room with a plain form post", () => {
        const html = String(<Landing />);
        expect(html).toStartWith("<!DOCTYPE html>");
        expect(html).toMatch(/<form method="post" action="\/rooms">/);
        expect(html).toMatch(/<input [^>]*name="name"[^>]*required[^>]*maxlength="80"/);
        expect(html).toMatch(/<button type="submit">Start a Room<\/button>/);
    });

    test("says why a name was not taken, and keeps what was typed", () => {
        const html = String(<Landing name={"x".repeat(81)} problem="tooLong" />);
        expect(html).toContain("A Room name has at most 80 characters.");
        expect(html).toContain(`value="${"x".repeat(81)}"`);
        expect(String(<Landing name=" " problem="empty" />)).toContain("Give the Room a name.");
    });

    test("escapes what was typed", () => {
        expect(String(<Landing name={'"><script>'} problem="tooLong" />)).not.toContain("<script>");
    });
});

describe("the error page", () => {
    test("shows the message, escaped", () => {
        const html = String(<ErrorPage message="Dictastorm can't reach <its> database" />);
        expect(html).toStartWith("<!DOCTYPE html>");
        expect(html).toContain("Dictastorm can&#39;t reach &lt;its&gt; database");
    });
});

const ROOM: Room = { id: "AbCdEfGhIjKlMnOpQr-_09", name: "Pizza <Shop>", nextWall: 2, nextModel: 3 };
const WALL: Wall = { number: 1, name: "default", position: 1 };
const MODEL_URL = `/rooms/${ROOM.id}/models/1`;

const titled: Model = applyChanges(emptyModel(), [{ op: "set_title", title: "Pizza Delivery" }]);
const withComponent: Model = applyChanges(titled, [
    { op: "add_element", id: "cart", kind: "component", label: "Cart" },
]);

/** Model 1 on the Wall, with something to draw in both Views; neither is drawn unless given. */
const onWall = (over: Partial<ModelOnWall> = {}): ModelOnWall => ({
    number: 1,
    version: 3,
    model: withComponent,
    statementCount: 2,
    drawings: { time: None, responsibility: None },
    ...over,
});

const drawing = (version: number, hasSvg: boolean, error: string | null = null): Option<DrawingOnWall> =>
    Some({ version, hasSvg, error });

const wallHtml = (modelsOnWall: ModelOnWall[]) =>
    String(<WallPage room={ROOM} wall={WALL} modelsOnWall={modelsOnWall} />);
const modelsHtml = (modelsOnWall: ModelOnWall[]) =>
    String(<ModelsOnWall room={ROOM} wall={WALL} modelsOnWall={modelsOnWall} />);

/** The thumbnail of one View, cut out of the Model on the Wall. */
const thumbnail = (m: ModelOnWall, view: "time" | "responsibility") =>
    modelsHtml([m]).match(new RegExp(`<a class="thumbnail" data-view="${view}"[^]*?</a>`))?.[0] ?? "";

describe("a Wall", () => {
    test("has the Room's name as its heading, escaped", () => {
        const html = wallHtml([]);
        expect(html).toStartWith("<!DOCTYPE html>");
        expect(html).toContain("<h1>Pizza &lt;Shop&gt;</h1>");
    });

    test("has a New Model button that hangs a new Model on this Wall and opens it", () => {
        expect(wallHtml([])).toMatch(
            new RegExp(
                `<form method="post" action="/rooms/${ROOM.id}/walls/1/models"[^>]*><button[^>]*>New Model</button>`,
            ),
        );
    });

    test("polls its Models every 5 s while its tab is visible", () => {
        const html = wallHtml([onWall()]);
        expect(html).toContain(`hx-get="/rooms/${ROOM.id}/walls/1/models"`);
        expect(html).toContain(`hx-trigger="every 5s [document.visibilityState === &#39;visible&#39;]"`);
        expect(html).toContain('<script src="/htmx.min.js"></script>');
    });

    test("says so while no Model hangs on it", () => {
        expect(wallHtml([])).toContain("No Model hangs on this Wall yet.");
        expect(wallHtml([onWall()])).not.toContain("No Model hangs on this Wall yet.");
    });

    test("sends back, when it polls, the fingerprint of what it shows", () => {
        const shown = [onWall()];
        expect(modelsHtml(shown)).toContain(
            `hx-vals="{&quot;fingerprint&quot;:&quot;${wallFingerprint(shown)}&quot;}"`,
        );
    });
});

describe("the fingerprint of the Models on a Wall", () => {
    const fingerprint = (over: Partial<ModelOnWall>) => wallFingerprint([onWall(over)]);

    test("stays the same while nothing changes", () => {
        expect(wallFingerprint([onWall()])).toBe(wallFingerprint([onWall()]));
    });

    test("changes with a Model's version, Title or Statement count, or its drawings", () => {
        const before = fingerprint({});
        expect(fingerprint({ version: 4 })).not.toBe(before);
        expect(fingerprint({ model: emptyModel() })).not.toBe(before);
        expect(fingerprint({ statementCount: 3 })).not.toBe(before);
        expect(fingerprint({ drawings: { time: drawing(3, true), responsibility: None } })).not.toBe(before);
        expect(fingerprint({ drawings: { time: drawing(3, false, "timeout"), responsibility: None } })).not.toBe(
            fingerprint({ drawings: { time: drawing(3, false), responsibility: None } }),
        );
    });

    test("changes when a Model is hung or the order changes", () => {
        const one = wallFingerprint([onWall()]);
        const two = wallFingerprint([onWall(), onWall({ number: 2 })]);
        expect(two).not.toBe(one);
        expect(wallFingerprint([onWall({ number: 2 }), onWall()])).not.toBe(two);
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

describe("taking a Model off its Wall", () => {
    const takenOff = (number: number, title: string | null): ModelTakenOff => ({
        number,
        title,
        takenOffAt: new Date(Date.UTC(2026, 11, 8, 10, number)),
    });
    const foldOf = (html: string) => html.match(/<details class="taken-off"[\s\S]*?<\/details>/)?.[0] ?? "";

    test("each painting has a Take off button, which answers with the Wall", () => {
        const html = modelsHtml([onWall()]);
        expect(html).toMatch(
            new RegExp(
                `<button class="take-off" hx-post="${MODEL_URL}/take-off" hx-target="#models-on-wall" hx-swap="outerHTML"[^>]*>Take off</button>`,
            ),
        );
    });

    test("afterwards says which Model was taken off which Wall, with Undo, which hangs it back", () => {
        const html = String(
            <ModelsOnWall
                room={ROOM}
                wall={WALL}
                modelsOnWall={[]}
                takenOff={[takenOff(1, "Pizza <Delivery>")]}
                tookOff={takenOff(1, "Pizza <Delivery>")}
            />,
        );
        expect(html).toContain("“Pizza &lt;Delivery&gt;” taken off default.");
        expect(html).toMatch(new RegExp(`<button hx-post="${MODEL_URL}/hang-back"[^>]*>Undo</button>`));
        const untitled = String(<ModelsOnWall room={ROOM} wall={WALL} modelsOnWall={[]} tookOff={takenOff(1, null)} />);
        expect(untitled).toContain("“Untitled” taken off default.");
    });

    test("folds the Models taken off away under one line at the foot of the Wall, closed", () => {
        const html = String(
            <ModelsOnWall
                room={ROOM}
                wall={WALL}
                modelsOnWall={[onWall({ number: 3 })]}
                takenOff={[takenOff(2, "Pizza Delivery"), takenOff(1, null)]}
            />,
        );
        const fold = foldOf(html);
        expect(fold).toStartWith('<details class="taken-off"><summary>Taken off (2)</summary>');
        expect(html.indexOf("/models/3")).toBeLessThan(html.indexOf(fold));
        expect(fold).toContain(`href="/rooms/${ROOM.id}/models/2">Pizza Delivery</a>`);
        expect(fold.indexOf("/models/2")).toBeLessThan(fold.indexOf("/models/1"));
        expect(fold).toMatch(
            new RegExp(`<button hx-post="/rooms/${ROOM.id}/models/1/hang-back"[^>]*>Hang back</button>`),
        );
    });

    test("opens the fold when asked, after Hang back from it", () => {
        const html = String(
            <ModelsOnWall room={ROOM} wall={WALL} modelsOnWall={[]} takenOff={[takenOff(1, null)]} foldOpen />,
        );
        expect(foldOf(html)).toStartWith('<details class="taken-off" open="">');
    });

    test("shows no fold while nothing is taken off", () => {
        expect(modelsHtml([onWall()])).not.toContain("Taken off");
    });

    test("changes the fingerprint, so that every browser in the Room sees it", () => {
        expect(wallFingerprint([], [takenOff(1, null)])).not.toBe(wallFingerprint([]));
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

    test("of a drawing is the stored SVG, with the drawing's version in its URL", () => {
        const html = thumbnail(onWall({ drawings: { time: drawing(5, true), responsibility: None } }), "time");
        expect(html).toContain(`<img src="${MODEL_URL}/views/time.svg?v=5"`);
        expect(html).not.toContain("Drawing…");
    });

    test("after a failure shows the last good SVG, and not the error", () => {
        const failed = onWall({
            drawings: { time: drawing(6, true, "PlantUML server: timeout"), responsibility: None },
        });
        const html = thumbnail(failed, "time");
        expect(html).toContain(`<img src="${MODEL_URL}/views/time.svg?v=6"`);
        expect(html).not.toContain("PlantUML");
        expect(html).not.toContain("Can&#39;t draw");
    });

    test("after a failure without a good SVG says it can't draw", () => {
        const failed = onWall({
            drawings: { time: drawing(6, false, "PlantUML server: timeout"), responsibility: None },
        });
        const html = thumbnail(failed, "time");
        expect(html).toContain("Can&#39;t draw");
        expect(html).not.toContain("<img");
        expect(html).not.toContain("PlantUML");
    });

    test("of an empty View shows the hint in small type, whatever is stored", () => {
        const empty = onWall({ model: titled, drawings: { time: None, responsibility: drawing(4, false) } });
        expect(thumbnail(empty, "responsibility")).toContain(
            '<p class="hint">The Time-based View has no Components yet.',
        );
        expect(thumbnail(onWall({ model: emptyModel() }), "time")).toContain(
            '<p class="hint">The Model is empty. Dictate a first Statement.</p>',
        );
    });
});
