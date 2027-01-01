// Stepping inside an Element and back, on the Model page and through its routes.

import { describe, expect, test } from "bun:test";
import { None, type Option, Some } from "ts-results-es";
import { blueprintService } from "../../application/blueprint-service";
import { fakeChangeProposer, fakeDatabase, fakeDiagramRenderer, fakePdfWriter } from "../../application/fakes";
import { modelService } from "../../application/model-service";
import { pdfService } from "../../application/pdf-service";
import { roomService } from "../../application/room-service";
import { scriptService } from "../../application/script-service";
import { applyChanges, type Change, emptyModel } from "../../domain/model";
import { resolveReferences } from "../../domain/references";
import type { Drawing } from "../../domain/repositories";
import { complete, emptyState, type State, startProcessing, submit } from "../../domain/state";
import { AUDIT, ORDERS, SUPPLY, threeModels } from "../../domain/stock-item-models";
import { type Diagram, drawingSource, insideDiagram } from "../../domain/views";
import { webApp } from "./app";
import { openOf, openQuery } from "./diagram-link";
import { FieldPanel } from "./field-panel";
import { Fragment, Main, pumlFile } from "./page";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";
const BASE = `/app/rooms/${ROOM}/models/1`;
const AT = {
    base: BASE,
    newModel: `/app/rooms/${ROOM}/walls/1/models`,
    isReadOnly: false,
    wall: { url: `/app/rooms/${ROOM}/walls/1`, name: "default" },
    room: {
        id: ROOM,
        name: "Pizza Shop",
        nextWall: 2,
        closedAt: null,
        restricted: false,
        nextModel: 2,
        nextBoundedContext: 3,
        nextModule: 1,
        apiKey: { hint: null, deletedAt: null, refused: false },
    },
    boundedContext: 1,
    boundedContexts: [{ number: 1, name: "Default context", modelCount: 1 }],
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

/** The State after one more Statement with these changes. */
function completed(state: State, changes: Change[]): State {
    const id = `s${state.statements.length + 1}`;
    const submitted = submit(state, { id, text: "x", modeler: "Ann" });
    return complete(startProcessing(submitted, id), id, applyChanges(state.model, changes), "summary");
}

const DRAWN: Drawing = { version: 7, hash: "h7", svg: "<svg>the diagram</svg>", error: null };

describe("the open diagram", () => {
    test("is read from a query and written as the same query", () => {
        const open = { view: "responsibility" as const, inside: CART, kind: "component" as const };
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
    const QUERY = "view=responsibility&amp;inside=k%20%C3%BC&amp;kind=component";
    const main = (inside: string | null, drawing: Option<Drawing> = Some(DRAWN), state = pizza) =>
        String(
            <Main
                {...AT}
                state={state}
                version={7}
                open={{ view: "responsibility", inside, kind: inside === null ? undefined : "component" }}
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
            ["Bank", `${BASE}?view=responsibility&amp;inside=bank&amp;kind=system`],
            ["Say Thanks", `${BASE}?view=responsibility&amp;inside=thanks&amp;kind=policy`],
        ]);
        expect(html.match(/aria-current="page"[^>]*>([^<]*)/)?.[1]).toBe("Cart");
    });

    test("says to which Module the open Component or Policy belongs, beside its name", () => {
        const elements = pizza.model.elements.map((e) =>
            e.id === CART
                ? { ...e, module: 1, moduleName: "Buying" }
                : e.id === "thanks"
                  ? { ...e, module: 2, moduleName: "Afterwards" }
                  : e,
        );
        const barIn = (inside: string) =>
            bar(main(inside, undefined, { ...pizza, model: { ...pizza.model, elements } }));
        expect(barIn(CART)).toMatch(/>Cart<\/a><span>Module: Buying<\/span>/);
        expect(barIn(CART)).not.toContain("Afterwards");
        expect(barIn("thanks")).toMatch(/>Say Thanks<\/a><span>Module: Afterwards<\/span>/);
        expect(bar(main(CART))).not.toContain("Module");
    });

    test("leads inside the original of a Component that has it in another Model, unless it can't be used", () => {
        const original = { model: 12, element: "stock", title: "Supplier" };
        const barWith = (more: object) => {
            const elements = pizza.model.elements.map((e) =>
                e.id === CART ? { ...e, original: { ...original, ...more } } : e,
            );
            return bar(main(CART, undefined, { ...pizza, model: { ...pizza.model, elements } }));
        };
        expect(barWith({})).toMatch(
            /↗ <a href="[^"]*\/models\/12\?view=responsibility&amp;inside=stock&amp;kind=component">Supplier</,
        );
        expect(barWith({ otherBoundedContext: true })).not.toContain("Supplier");
    });

    test("leads inside the same Component of another Model from whatever is of that one", () => {
        const room = threeModels();
        const model = resolveReferences(room.find((m) => m.number === ORDERS)!.model, room, ORDERS);
        const { hash } = drawingSource(model, insideDiagram("item"));
        const html = String(
            <Main
                {...AT}
                state={{ ...emptyState(), model }}
                version={1}
                open={{ view: "time", inside: "item" }}
                drawing={Some({ ...DRAWN, hash })}
            />,
        );
        const links = [...html.matchAll(/<a href="([^"]*)" data-opened-by="([^"]*)">([^<]*)</g)].map((m) => m.slice(1));
        const inside = (number: number, id: string) =>
            `/app/rooms/${ROOM}/models/${number}?view=time&amp;inside=${id}&amp;kind=component`;
        expect(links).toEqual([
            // The Entity "Batch" too.
            [inside(SUPPLY, "stock"), "e1 e5 d1", "Supplier delivers goods"],
            [inside(AUDIT, "it"), "e3 e4 e7 e8", "Stock is taken"],
        ]);
        // Only this Model's own Elements open the field panel.
        expect(html).toContain('data-elements="{&quot;e2&quot;:&quot;c&quot;,&quot;e6&quot;:&quot;c-e&quot;,');
    });

    test("“+ What can I say?” ends the tab line in every diagram, for the one that is open", () => {
        const diagrams: [string, string][] = [
            [main(null), ""],
            [main(CART), "&amp;inside=k%20%C3%BC&amp;kind=component"],
            [main("gone"), "&amp;inside=gone&amp;kind=component"],
        ];
        for (const [html, inside] of diagrams) {
            expect(html).toContain(
                `<button type="button" id="what-can-i-say" data-offers="${BASE}/sentences?view=responsibility${inside}">+ What can I say?</button></nav>`,
            );
        }
    });

    test("a box about which something can be said gets a “+”, and none in a View", () => {
        const drawn = (diagram: Diagram) => Some({ ...DRAWN, hash: drawingSource(pizza.model, diagram).hash });
        const boxes = (html: string) => html.match(/data-boxes="([^"]*)"/)?.[1]?.replaceAll("&quot;", '"');
        expect(boxes(main(CART, drawn(insideDiagram(CART))))).toBe(
            '{"service":"k ü/service","aggregate":"k ü/aggregate","repository":"k ü/repository"}',
        );
        expect(boxes(main(null, drawn("responsibility")))).toBe("{}");
        // An older drawing may have another box under the same alias.
        expect(boxes(main(CART))).toBe("{}");
    });

    test("has no bar in a View", () => {
        expect(bar(main(null))).toBe("");
    });

    test("a View has a link inside each such Element, named by its aliases", () => {
        const { hash } = drawingSource(pizza.model, "responsibility");
        const html = main(null, Some({ ...DRAWN, hash }));
        expect(html).toMatch(/<a href="[^"]*&amp;inside=k%20%C3%BC&amp;kind=component"[^>]*data-opened-by="e1"/);
    });

    test("Download and Copy in the PlantUML dialog give the open diagram, under the Component's name", () => {
        expect(main(CART)).toMatch(/<a href="[^"]*" download="event-storming.puml" data-export-file/);
        expect(main(CART)).toContain(`<a href="${BASE}/download?${QUERY}" download`);
        expect(pumlFile(pizza, insideDiagram(CART), false).headers["Content-Disposition"]).toBe(
            'attachment; filename="event-storming-cart.puml"',
        );
    });

    test("says why PlantUML failed above the last good drawing", () => {
        const html = main(CART, Some({ ...DRAWN, error: "PlantUML server: HTTP 400" }));
        expect(html).toContain(`<p class="error">PlantUML server: HTTP 400</p>${DRAWN.svg}`);
    });

    test("says so inside a System that no Command goes to, with PlantUML switched off", () => {
        const html = main("bank", None);
        expect(html).toContain("No Command goes to this System yet.");
        expect(html).toMatch(/<button[^>]*data-open-dialog="plantuml-dialog"[^>]* disabled/);
    });

    test("says that the Component is gone, with a link back to the View, PlantUML switched off", () => {
        const html = main("gone", Some(DRAWN));
        const picture = html.slice(html.indexOf('id="picture"'), html.indexOf('id="side-panel"'));
        expect(picture).toContain("This Component is no longer in the Model.");
        expect(picture).toMatch(/<a href="[^"]*\?view=responsibility"[^>]*>← Responsibility-based View</);
        expect(picture).not.toContain(DRAWN.svg!);
        expect(html).not.toContain(`href="${BASE}/download`);
        expect(html).toMatch(/<button[^>]*data-open-dialog="plantuml-dialog"[^>]* disabled/);
        expect(html).not.toMatch(/<li[^>]*>PlantUML</);
    });

    test.each([
        ["component", "Component"],
        ["policy", "Policy"],
        ["system", "System"],
        ["", "Element"],
        ["actor", "Element"],
    ])("names the kind “%s” of the Element that is gone from the link", (kind, name) => {
        const open = openOf(`http://localhost${BASE}?view=time&inside=gone&kind=${kind}`, null);
        const html = String(<Main {...AT} state={pizza} version={7} open={open} drawing={None} />);
        expect(html).toContain(`This ${name} is no longer in the Model.`);
    });

    test("marks the changed Components in the bar", () => {
        const html = String(
            <Fragment
                {...AT}
                state={completed(pizza, [{ op: "rename_element", id: "add", label: "Add One Pizza" }])}
                version={7}
                open={{ view: "time", inside: "bank" }}
                sentKey={null}
                drawing={None}
                answers="polling"
            />,
        );
        expect(html).toContain('data-insides="[&quot;k ü&quot;]"');
        expect(bar(html)).toContain('data-inside="k ü"');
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
        expect(html).toMatch(/<nav id="inside-bar"[^>]*hx-swap-oob="outerMorph"/);
        const key = html.match(/data-diagram-key="([^"]*)"/)?.[1] ?? "";
        expect(key).not.toBe("");
        expect(new Headers({ "Diagram-Key": key }).get("Diagram-Key")).toBe(key);
    });
});

describe("the field panel's link to what handles or produces the Element", () => {
    const panel = (element: string) =>
        String(<FieldPanel base={BASE} model={pizza.model} open={{ view: "responsibility" }} element={element} />);

    test.each([
        ["add", "Handled by"],
        ["added", "Produced by"],
    ])("of %s says “%s” and keeps the tab", (id, words) => {
        expect(panel(id)).toMatch(
            new RegExp(
                `${words} <a href="[^"]*\\?view=responsibility&amp;inside=k%20%C3%BC&amp;kind=component"[^>]*>Cart</a>`,
            ),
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
        const draw = async () => {
            mayRender = true;
            await models.drawModel(REF, { lastAttempt: false });
            mayRender = false;
        };
        await draw();
        return {
            db,
            draw,
            models,
            app: webApp({
                models,
                rooms,
                blueprints: blueprintService({ transactions }),
                scripts: scriptService({ transactions }),
                pdfs: pdfService({ transactions, pdfWriter: fakePdfWriter() }),
                publicUrl: "http://localhost",
            }),
        };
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

    test("says what can be said about the Component, and about one box in it", async () => {
        const { app } = await drawn();
        const what = async (query: string) => {
            const html = await (await app.request(`${BASE}/sentences?${INSIDE}${query}`)).text();
            return [html.match(/<p>(.*?)<\/p>/)?.[1], ...[...html.matchAll(/<small>(.*?)</g)].map(([, w]) => w)];
        };
        expect(await what("")).toEqual([
            "About the component Cart, you can say, for example:",
            "Entity",
            "Value Object",
            "Domain Service",
            "Application Service",
            "Factory",
            "No data",
        ]);
        expect(await what(`&box=${encodeURIComponent(`${CART}/repository`)}`)).toEqual([
            "About the repository of the component Cart, you can say, for example:",
            "Finder",
            "Storage Style",
        ]);
        expect(await what("&box=gone")).toEqual(["This is no longer in the Model."]);
    });

    test("says that the Component is gone, and shows its diagram again by itself after Undo", async () => {
        const { app, db, models, draw } = await drawn();
        const page = `http://localhost${BASE}?${INSIDE}&kind=component`;
        let key = "";
        /** What a page inside the Component gets from the request; the page remembers what it shows. */
        const answer = async (path: string, method = "GET") => {
            const headers = { "HX-Request": "true", "HX-Current-URL": page, "Diagram-Key": key };
            const html = await (await app.request(`${BASE}${path}`, { method, headers })).text();
            key = html.match(/data-diagram-key="([^"]*)"/)?.[1] ?? key;
            return html;
        };
        db.writeBehindTheBack(REF, (s) => completed(s, [{ op: "remove_element", id: CART }]));
        await draw();
        expect(await answer("/statements")).toContain("This Component is no longer in the Model.");
        expect(await (await app.request(page)).text()).toContain("This Component is no longer in the Model.");

        expect(await answer("/undo", "POST")).not.toContain("no longer in the Model");
        await draw();
        const { hash } = (await models.drawing(REF, insideDiagram(CART))).unwrap().unwrap();
        expect(await answer("/statements")).toContain(`data-hash="${hash}"`);
        expect(await answer("/statements")).not.toContain('id="picture"');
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
