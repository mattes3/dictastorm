import { describe, expect, test } from "bun:test";
import { None, type Option, Some } from "ts-results-es";
import type { Painting } from "../../application/model-service";
import { applyChanges, emptyModel, type Model } from "../../domain/model";
import type { DrawingOnWall } from "../../domain/repositories";
import type { Room, Wall } from "../../domain/room";
import { ErrorPage, Landing, Paintings, WallPage } from "./wall";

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

/** A painting of Model 1 with something to draw in both Views; neither is drawn unless given. */
const painting = (over: Partial<Painting> = {}): Painting => ({
    number: 1,
    model: withComponent,
    processed: 2,
    drawings: { time: None, responsibility: None },
    ...over,
});

const drawn = (version: number, hasSvg: boolean, error: string | null = null): Option<DrawingOnWall> =>
    Some({ version, hasSvg, error });

const wallHtml = (paintings: Painting[]) => String(<WallPage room={ROOM} wall={WALL} paintings={paintings} />);
const paintingsHtml = (paintings: Painting[]) => String(<Paintings room={ROOM} wall={WALL} paintings={paintings} />);

/** The thumbnail of one View, cut out of the painting. */
const thumbnail = (p: Painting, view: "time" | "responsibility") =>
    paintingsHtml([p]).match(new RegExp(`<a class="thumbnail" data-view="${view}"[^]*?</a>`))?.[0] ?? "";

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

    test("polls its paintings every 5 s while its tab is visible", () => {
        const html = wallHtml([painting()]);
        expect(html).toContain(`hx-get="/rooms/${ROOM.id}/walls/1/paintings"`);
        expect(html).toContain(`hx-trigger="every 5s [document.visibilityState === &#39;visible&#39;]"`);
        expect(html).toContain('<script src="/htmx.min.js"></script>');
    });

    test("says so while no Model hangs on it", () => {
        expect(wallHtml([])).toContain("No Model hangs on this Wall yet.");
        expect(wallHtml([painting()])).not.toContain("No Model hangs on this Wall yet.");
    });
});

describe("a painting", () => {
    test("shows the Model's Title, linked to the Model, and how many Statements it has", () => {
        const html = paintingsHtml([painting()]);
        expect(html).toContain(`<a class="title" href="${MODEL_URL}">Pizza Delivery</a>`);
        expect(html).toContain("2 Statements");
        expect(paintingsHtml([painting({ processed: 1 })])).toContain("1 Statement<");
    });

    test("of a Model without a Title says it is untitled", () => {
        expect(paintingsHtml([painting({ model: emptyModel() })])).toContain(
            `<a class="title untitled" href="${MODEL_URL}">Untitled</a>`,
        );
    });

    test("hangs in the order given", () => {
        const html = paintingsHtml([painting({ number: 2 }), painting({ number: 1 })]);
        expect(html.indexOf("/models/2")).toBeLessThan(html.indexOf("/models/1"));
    });
});

describe("a thumbnail", () => {
    test("links to the Model, open in its View", () => {
        expect(thumbnail(painting(), "time")).toContain(`href="${MODEL_URL}?view=time"`);
        expect(thumbnail(painting(), "responsibility")).toContain(`href="${MODEL_URL}?view=responsibility"`);
    });

    test("while there is no drawing says “Drawing…”", () => {
        const html = thumbnail(painting(), "time");
        expect(html).toContain("Drawing…");
        expect(html).not.toContain("<img");
    });

    test("of a drawing is the stored SVG, with the drawing's version in its URL", () => {
        const html = thumbnail(painting({ drawings: { time: drawn(5, true), responsibility: None } }), "time");
        expect(html).toContain(`<img src="${MODEL_URL}/views/time.svg?v=5"`);
        expect(html).not.toContain("Drawing…");
    });

    test("after a failure shows the last good SVG, and not the error", () => {
        const failed = painting({
            drawings: { time: drawn(6, true, "PlantUML server: timeout"), responsibility: None },
        });
        const html = thumbnail(failed, "time");
        expect(html).toContain(`<img src="${MODEL_URL}/views/time.svg?v=6"`);
        expect(html).not.toContain("PlantUML");
        expect(html).not.toContain("Can&#39;t draw");
    });

    test("after a failure without a good SVG says it can't draw", () => {
        const failed = painting({
            drawings: { time: drawn(6, false, "PlantUML server: timeout"), responsibility: None },
        });
        const html = thumbnail(failed, "time");
        expect(html).toContain("Can&#39;t draw");
        expect(html).not.toContain("<img");
        expect(html).not.toContain("PlantUML");
    });

    test("of an empty View shows the hint in small type, whatever is stored", () => {
        const empty = painting({ model: titled, drawings: { time: None, responsibility: drawn(4, false) } });
        expect(thumbnail(empty, "responsibility")).toContain(
            '<p class="hint">The Time-based View has no Components yet.',
        );
        expect(thumbnail(painting({ model: emptyModel() }), "time")).toContain(
            '<p class="hint">The Model is empty. Dictate a first Statement.</p>',
        );
    });
});
