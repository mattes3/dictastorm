// Stepping inside an Element and back, on the Model page and through its routes.

import { describe, expect, test } from "bun:test";
import { None, type Option, Some } from "ts-results-es";
import { blueprintService } from "../../application/blueprint-service";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer } from "../../application/fakes";
import { modelService } from "../../application/model-service";
import { roomService } from "../../application/room-service";
import { applyChanges, type Change, emptyModel } from "../../domain/model";
import type { Drawing } from "../../domain/repositories";
import { emptyState, type State } from "../../domain/state";
import { drawingSource, insideDiagram } from "../../domain/views";
import { webApp } from "./app";
import { openOf, openQuery } from "./diagram-link";
import { FieldPanel } from "./field-panel";
import { Fragment, Main, pumlFile } from "./page";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const BASE = `/app/rooms/${ROOM}/models/1`;
const AT = {
    base: BASE,
    newModel: `/app/rooms/${ROOM}/walls/1/models`,
    wall: { url: `/app/rooms/${ROOM}/walls/1`, name: "default" },
    room: {
        id: ROOM,
        name: "Pizza Shop",
        nextWall: 2,
        nextModel: 2,
        apiKey: { hint: null, deletedAt: null, refused: false },
    },
};

/** An ID with a space and an umlaut, because Claude may choose any. */
const CART = "k ü";
const CHANGES: Change[] = [
    { op: "add_element", id: CART, kind: "component", label: "Cart" },
    { op: "add_element", id: "bank", kind: "system", label: "Bank" },
    { op: "add_element", id: "thanks", kind: "policy", label: "Say Thanks" },
    { op: "add_element", id: "add", kind: "command", label: "Add Pizza" },
    { op: "add_element", id: "added", kind: "domain_event", label: "Pizza Added" },
    { op: "add_element", id: "opened", kind: "domain_event", label: "Shop Opened" },
    { op: "add_element", id: "menu", kind: "read_model", label: "Menu" },
    { op: "add_link", from: "add", to: CART },
    { op: "add_link", from: CART, to: "added", command: "add" },
];
const pizza: State = { ...emptyState(), model: applyChanges(emptyModel(), CHANGES) };

const DRAWN: Drawing = { version: 7, hash: "h7", svg: "<svg>the diagram</svg>", error: null };

describe("the open diagram", () => {
    test("is read from a query and written as the same query", () => {
        const open = { view: "responsibility" as const, inside: CART };
        expect(openOf(`http://localhost${BASE}?${openQuery(open)}`, null)).toEqual(open);
    });

    test("stays open while the page polls, and one that names only a View leaves the inside", () => {
        const page = `http://localhost${BASE}?view=responsibility&inside=bank`;
        expect(openOf(`http://localhost${BASE}/statements`, page)).toEqual({ view: "responsibility", inside: "bank" });
        expect(openOf(`http://localhost${BASE}/main?view=responsibility`, page)).toEqual({
            view: "responsibility",
            inside: null,
        });
    });
});

describe("the Model page inside an Element", () => {
    const QUERY = "view=responsibility&amp;inside=k%20%C3%BC";
    const main = (inside: string | null, drawing: Option<Drawing> = Some(DRAWN)) =>
        String(
            <Main
                {...AT}
                state={pizza}
                version={7}
                open={{ view: "responsibility", inside }}
                drawing={drawing}
                withToolbar
            />,
        );
    const bar = (html: string) => html.match(/<nav id="inside-bar".*?<\/nav>/)?.[0] ?? "";

    test("keeps the tab open, and leads back to its View", () => {
        const html = main(CART);
        expect(html).toMatch(/data-shortcut="responsibility"[^>]*aria-current="page"/);
        expect(bar(html)).toContain(`<a href="${BASE}?view=responsibility"`);
        expect(bar(html)).toContain('data-shortcut="back"');
        expect(bar(html)).toContain("← Responsibility-based View");
    });

    test("leads to every Component, Policy and System, and marks the one that is open", () => {
        const html = bar(main(CART));
        const links = [...html.matchAll(/<a href="([^"]*)"[^>]*class="inside"[^>]*>([^<]*)</g)];
        expect(links.map(([, url, label]) => [label, url])).toEqual([
            ["Cart", `${BASE}?${QUERY}`],
            ["Bank", `${BASE}?view=responsibility&amp;inside=bank`],
            ["Say Thanks", `${BASE}?view=responsibility&amp;inside=thanks`],
        ]);
        expect(html.match(/aria-current="page"[^>]*>([^<]*)/)?.[1]).toBe("Cart");
    });

    test("has no bar in a View", () => {
        expect(bar(main(null))).toBe("");
    });

    test("a View has a link inside each such Element, named by its aliases", () => {
        const { hash } = drawingSource(pizza.model, "responsibility");
        const html = main(null, Some({ ...DRAWN, hash }));
        expect(html).toMatch(/<a href="[^"]*&amp;inside=k%20%C3%BC"[^>]*data-opened-by="e1"/);
    });

    test("Download and Copy .puml give the open diagram, under the Component's name", () => {
        expect(main(CART)).toContain(`href="${BASE}/download?${QUERY}"`);
        expect(main(CART)).toContain(`data-copy-puml="${BASE}/download?${QUERY}&amp;inline"`);
        expect(pumlFile(pizza, insideDiagram(CART), false).headers["Content-Disposition"]).toBe(
            'attachment; filename="event-storming-cart.puml"',
        );
    });

    test("says why PlantUML failed above the last good drawing", () => {
        const html = main(CART, Some({ ...DRAWN, error: "PlantUML server: HTTP 400" }));
        expect(html).toContain(`<p class="error">PlantUML server: HTTP 400</p>${DRAWN.svg}`);
    });

    test("says so inside a System that no Command goes to, and inside an Element that is gone", () => {
        expect(main("bank", None)).toContain("No Command goes to this System yet.");
        expect(main("gone", None)).toContain("This Element is no longer in the Model.");
    });

    test("polling brings the bar, and a diagram key that fits into a header", () => {
        const html = String(
            <Fragment
                {...AT}
                state={pizza}
                version={7}
                open={{ view: "time", inside: CART }}
                sentKey={null}
                drawing={Some(DRAWN)}
                answers="polling"
            />,
        );
        expect(html).toMatch(/<nav id="inside-bar"[^>]*hx-swap-oob="true"/);
        const key = html.match(/data-diagram-key="([^"]*)"/)?.[1] ?? "";
        expect(key).not.toBe("");
        expect(new Headers({ "Diagram-Key": key }).get("Diagram-Key")).toBe(key);
    });
});

describe("the field panel's link to what handles or produces the Element", () => {
    const panel = (element: string) =>
        String(<FieldPanel base={BASE} model={pizza.model} view="responsibility" element={element} />);

    test.each([
        ["add", "Handled by"],
        ["added", "Produced by"],
    ])("of %s says “%s” and keeps the tab", (id, words) => {
        expect(panel(id)).toMatch(
            new RegExp(`${words} <a href="[^"]*\\?view=responsibility&amp;inside=k%20%C3%BC"[^>]*>Cart</a>`),
        );
    });

    test.each(["opened", "menu"])("is missing for %s, which nothing handles or produces", (id) => {
        expect(panel(id)).not.toContain("<a ");
    });
});

describe("the inside of a Component, served", () => {
    const INSIDE = "view=responsibility&inside=k%20%C3%BC";
    const REF = { room: ROOM, model: 1 };

    /** The Model above, drawn; from then on a call to PlantUML fails the test. */
    async function drawn() {
        const db = fakeDatabase();
        const { transactions } = db;
        const { proposer } = fakeChangeProposer([]);
        const fake = fakeDiagramRenderer();
        let mayRender = true;
        const models = modelService({
            transactions,
            changeProposer: proposer,
            diagramRenderer: {
                render(puml) {
                    if (!mayRender) throw new Error("a page request called PlantUML");
                    return fake.render(puml);
                },
            },
            newStatementId: () => "s1",
        });
        const rooms = roomService({ transactions, newRoomId: () => ROOM, changeProposer: proposer });
        await rooms.create("Pizza Shop");
        await rooms.newModel({ room: ROOM, wall: 1 });
        db.writeBehindTheBack(REF, (s) => ({ ...s, model: pizza.model }));
        await models.drawModel(REF, { lastAttempt: false });
        mayRender = false;
        return { models, app: webApp({ models, rooms, blueprints: blueprintService({ transactions }) }) };
    }

    test("has a URL of its own and comes from the stored drawing, without calling PlantUML", async () => {
        const { app, models } = await drawn();
        const { hash } = (await models.drawing(REF, insideDiagram(CART))).unwrap().unwrap();
        for (const path of ["", "/main"]) {
            const html = await (await app.request(`${BASE}${path}?${INSIDE}`)).text();
            expect(html).toContain('id="inside-bar"');
            expect(html).toContain(`data-hash="${hash}"`);
            expect(html).toContain("<svg>");
        }
    });

    test("downloads its .puml; for an Element that isn't there, there is none, but the page opens", async () => {
        const { app } = await drawn();
        const file = await app.request(`${BASE}/download?${INSIDE}`);
        expect(file.headers.get("Content-Disposition")).toBe('attachment; filename="event-storming-cart.puml"');
        expect(await file.text()).toContain("<<Aggregate>>");
        expect((await app.request(`${BASE}/download?view=time&inside=gone`)).status).toBe(404);
        expect((await app.request(`${BASE}?view=time&inside=gone`)).status).toBe(200);
    });
});
