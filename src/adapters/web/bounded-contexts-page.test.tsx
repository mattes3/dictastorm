import { describe, expect, test } from "bun:test";
import type { BoundedContextWithModels } from "../../domain/bounded-contexts";
import type { Room } from "../../domain/room";
import { BoundedContexts, BoundedContextsPage } from "./bounded-contexts-page";

const ROOM: Room = {
    id: "AbCdEfGhIjKlMnOpQr-_09",
    name: "Agent <Wallet>",
    nextWall: 2,
    closedAt: null,
    restricted: false,
    nextModel: 5,
    nextBoundedContext: 4,
    nextModule: 5,
    apiKey: { hint: null, deletedAt: null, refused: false },
};
const URL = `/app/rooms/${ROOM.id}/bounded-contexts`;
const OWNERS: BoundedContextWithModels = {
    number: 1,
    name: "Owners",
    modelCount: 3,
    models: [
        { number: 1, title: "Register <Owner>", takenOff: false },
        { number: 3, title: "Close Account", takenOff: true },
        { number: 4, title: null, takenOff: false },
    ],
    modules: [
        {
            number: 1,
            name: "Onboarding",
            elements: [
                { model: 1, id: "k ü", kind: "component", name: "Cart <new>" },
                { model: 4, id: "greet", kind: "policy", name: "Greet" },
            ],
        },
        { number: 4, name: "In & out", elements: [] },
    ],
    inNoModule: [{ model: 4, id: "c", kind: "component", name: "Component" }],
};
const WALLETS: BoundedContextWithModels = {
    number: 3,
    name: "Wal<lets>",
    modelCount: 0,
    models: [],
    modules: [],
    inNoModule: [],
};
const BOTH = [OWNERS, WALLETS];

type Props = Parameters<typeof BoundedContexts>[0];
const shown = (props: Partial<Props> = {}) => String(<BoundedContexts room={ROOM} boundedContexts={BOTH} {...props} />);

/** The form that posts to `url`, cut out of the page. */
const formFor = (html: string, url: string) =>
    html.match(new RegExp(`<form[^>]* hx-post="${url}"[^]*?</form>`))?.[0] ?? "";
/** The part of the page about one Bounded Context. */
const contextIn = (html: string, number: number) =>
    html.match(new RegExp(`<li id="bounded-context-${number}"[^]*?</section></li>`))?.[0] ?? "";
/** The tag that gets the focus after the swap; htmx gives it to the first one with `autofocus`. */
const focused = (html: string) => html.match(/<[^>]* autofocus=""[^>]*>/g) ?? [];

describe("the page of a Room's Bounded Contexts", () => {
    test("is a full page with the scripts it needs, and leads back to the Room's Walls", () => {
        const html = String(<BoundedContextsPage room={ROOM} boundedContexts={BOTH} />);
        expect(html).toStartWith("<!DOCTYPE html>");
        expect(html).toContain("<title>Bounded Contexts – Agent &lt;Wallet&gt; – Dictastorm</title>");
        expect(html).toContain('<script src="/app/htmx.min.js"></script>');
        expect(html).toContain('<script src="/app/bounded-contexts.js" defer=""></script>');
        expect(html).not.toContain("wall.js");
        expect(html).toContain(`<h1><a href="/app/rooms/${ROOM.id}">Agent &lt;Wallet&gt;</a> › Bounded Contexts</h1>`);
        expect(html).not.toContain("plausible");
    });

    test("loads Plausible's script when it has a URL", () => {
        const url = "https://plausible.io/js/pa-test.js";
        const html = String(<BoundedContextsPage room={ROOM} boundedContexts={BOTH} plausibleScriptUrl={url} />);
        expect(html).toContain(`src="${url}"`);
    });

    test("shows each Bounded Context by name, in the order given", () => {
        const html = shown();
        expect([...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/g)].map((m) => m[1])).toEqual(["Owners", "Wal&lt;lets&gt;"]);
    });

    test("lists the Models of each by Title, with links to them, and marks those taken off", () => {
        const owners = contextIn(shown(), 1);
        expect(owners).toContain(`<a href="/app/rooms/${ROOM.id}/models/1">Register &lt;Owner&gt;</a></li>`);
        expect(owners).toMatch(
            new RegExp(`<a href="/app/rooms/${ROOM.id}/models/3">Close Account</a> <span[^>]*>taken off</span>`),
        );
        expect(owners).toContain(`<a href="/app/rooms/${ROOM.id}/models/4">Model 4</a>`);
        expect(owners).not.toContain("No Models yet");
        expect(contextIn(shown(), 3)).toContain("No Models yet");
    });

    test("lists the Modules of each by name, and leaves the list out without any", () => {
        expect(contextIn(shown(), 1)).toMatch(/<ul[^>]*aria-label="Modules of Owners".*Onboarding.*In &amp; out/);
        expect(contextIn(shown(), 3)).not.toContain("Modules of");
    });

    test("lists the Components and Policies of each Module, each with its kind and a link to its inside", () => {
        const owners = contextIn(shown(), 1);
        const inModule = owners.match(/<ul aria-label="In Module Onboarding">.*?<\/ul>/)?.[0];
        const models = `/app/rooms/${ROOM.id}/models`;
        expect(inModule).toContain(
            `<a href="${models}/1?view=time&amp;inside=k%20%C3%BC&amp;kind=component">Cart &lt;new&gt;</a> <span class="note">Component</span>`,
        );
        expect(inModule).toContain(
            `<a href="${models}/4?view=time&amp;inside=greet&amp;kind=policy">Greet</a> <span class="note">Policy</span>`,
        );
        expect(owners).not.toContain('aria-label="In Module In &amp; out"');
        expect(owners.match(/Nothing yet/g)).toHaveLength(1);
    });

    test("lists what is in no Module after the Modules, and only if something is", () => {
        const owners = contextIn(shown(), 1);
        expect(owners).toMatch(
            /In &amp; out.*<h3>In no Module<\/h3><ul aria-label="In no Module of Owners">.*inside=c&amp;kind=component">Component<\/a>/,
        );
        expect(shown({ boundedContexts: [{ ...OWNERS, inNoModule: [] }, WALLETS] })).not.toContain("In no Module");
        expect(contextIn(shown(), 3)).not.toContain("In no Module");
    });

    test("says once that what belongs to a Module is dictated, with an example", () => {
        expect(shown().match(/“Stock Item belongs to the module Storage”/g)).toHaveLength(1);
    });

    test("has plain names: each field is hidden until its button is pressed", () => {
        const fields = [...shown().matchAll(/<form([^>]*)><input/g)];
        expect(fields.length).toBe(1 + 2 * BOTH.length + 2);
        for (const [, attributes] of fields) expect(attributes).toContain('hidden=""');
        expect(focused(shown())).toEqual([]);
    });

    test("names what each button changes", () => {
        const html = shown();
        for (const label of [
            "Rename Bounded Context Owners",
            "Remove Bounded Context Wal&lt;lets&gt;",
            "Rename Module In &amp; out",
            "Remove Module In &amp; out",
            "+ Module in Owners",
        ])
            expect(html).toMatch(new RegExp(`<button [^>]*aria-label="${label.replace("+", "\\+")}"`));
        expect(html).toContain(">+ Bounded Context</button>");
    });

    test("renames and adds under the URLs of the Room, and swaps what it shows", () => {
        const html = shown();
        for (const [url, name, label] of [
            [URL, "", "New Bounded Context&#39;s name"],
            [`${URL}/3/name`, "Wal&lt;lets&gt;", "Name of Bounded Context Wal&lt;lets&gt;"],
            [`${URL}/3/modules`, "", "New Module&#39;s name in Wal&lt;lets&gt;"],
            [`${URL}/1/modules/4/name`, "In &amp; out", "Name of Module In &amp; out"],
        ] as const) {
            const form = formFor(html, url);
            expect(form).toContain('hx-target="#bounded-contexts"');
            expect(form).toContain('hx-swap="outerHTML"');
            expect(form).toContain(`value="${name}"`);
            expect(form).toContain(`aria-label="${label}"`);
            expect(form).toMatch(/<input [^>]*name="name"[^>]*required[^>]*maxlength="80"/);
        }
        expect(formFor(html, `${URL}/1/modules/4/remove`)).toContain('hx-target="#bounded-contexts"');
    });

    test("removes a Bounded Context only if that is possible, and else says why not", () => {
        const html = shown();
        expect(formFor(html, `${URL}/3/remove`)).toContain("<button");
        expect(contextIn(html, 3)).not.toContain("can&#39;t be removed");
        expect(formFor(html, `${URL}/1/remove`)).toBe("");
        expect(contextIn(html, 1)).toContain("It has Models, so it can&#39;t be removed.");
        const last = shown({ boundedContexts: [WALLETS] });
        expect(formFor(last, `${URL}/3/remove`)).toBe("");
        expect(last).toContain("It is the last Bounded Context of this Room, so it can&#39;t be removed.");
    });
});

describe("after a change, the page", () => {
    test("puts the focus on the button that opened the field", () => {
        for (const [at, label] of [
            [{ what: "boundedContext", boundedContext: 3 }, 'aria-label="Rename Bounded Context Wal&lt;lets&gt;"'],
            [{ what: "module", boundedContext: 1, module: 4 }, 'aria-label="Rename Module In &amp; out"'],
            [{ what: "newModule", boundedContext: 3 }, 'aria-label="+ Module in Wal&lt;lets&gt;"'],
            [{ what: "newBoundedContext" }, 'type="button"'],
        ] as const) {
            const html = shown({ answer: { at } });
            expect(focused(html)).toHaveLength(1);
            expect(focused(html)[0]).toStartWith("<button");
            expect(focused(html)[0]).toContain(label);
        }
    });

    test.each([
        ["empty", "Give the Bounded Context a name.", "Give the Module a name."],
        [
            "tooLong",
            "The name of a Bounded Context has at most 80 characters.",
            "The name of a Module has at most 80 characters.",
        ],
        [
            "taken",
            "This Room has a Bounded Context of that name already.",
            "This Bounded Context has a Module of that name already.",
        ],
    ] as const)(
        "keeps a refused name (%s) in its open field, with the reason beside it and the focus in it",
        (reason, ofContext, ofModule) => {
            for (const [at, url, text] of [
                [{ what: "newBoundedContext" }, URL, ofContext],
                [{ what: "boundedContext", boundedContext: 3 }, `${URL}/3/name`, ofContext],
                [{ what: "newModule", boundedContext: 3 }, `${URL}/3/modules`, ofModule],
                [{ what: "module", boundedContext: 1, module: 4 }, `${URL}/1/modules/4/name`, ofModule],
            ] as const) {
                const html = shown({ answer: { at, refused: { name: "Ty<ped", reason } } });
                const form = formFor(html, url);
                expect(form.slice(0, form.indexOf(">"))).not.toContain("hidden");
                expect(form).toContain('value="Ty&lt;ped"');
                expect(form).toContain('aria-invalid="true"');
                const described = form.match(/aria-describedby="([^"]+)"/)?.[1];
                expect(form).toContain(`<p id="${described}" class="error">${text}</p>`);
                expect(html.match(/class="error"/g)).toHaveLength(1);
                expect(focused(html)).toHaveLength(1);
                expect(focused(html)[0]).toStartWith("<input");
            }
        },
    );

    test("says at the Bounded Context why it was not removed, and puts the focus there", () => {
        const html = shown({
            answer: { at: { what: "boundedContext", boundedContext: 1 }, notRemoved: "hasModels" },
        });
        expect(contextIn(html, 1)).toMatch(
            /<p class="error" role="alert"[^>]* autofocus=""[^>]*>It has Models, so it can&#39;t be removed.<\/p>/,
        );
        expect(html.match(/It has Models/g)).toHaveLength(1);
        expect(focused(html)).toHaveLength(1);
    });

    test.each([
        [{ what: "boundedContext", boundedContext: 2 }, "Bounded Context"],
        [{ what: "newModule", boundedContext: 2 }, "Bounded Context"],
        [{ what: "module", boundedContext: 2, module: 9 }, "Bounded Context"],
        [{ what: "module", boundedContext: 3, module: 4 }, "Module"],
    ] as const)("says at the top, with the focus there, that what it is about is gone (%o)", (at, what) => {
        const html = shown({ answer: { at, refused: { name: "Typed", reason: "taken" } } });
        const message = `>Someone removed this ${what} at the same moment.</p>`;
        expect(html).toContain(message);
        expect(html.indexOf(message)).toBeLessThan(html.indexOf("<h2"));
        expect(focused(html)).toHaveLength(1);
        expect(focused(html)[0]).toStartWith("<p");
    });
});
