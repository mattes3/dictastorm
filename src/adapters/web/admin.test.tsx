import { describe, expect, test } from "bun:test";
import type { RoomOverview } from "../../domain/room-overview";
import { AdminEraseModelPage, AdminLoginPage, AdminRemoveApiKeyPage, AdminRoomPage, AdminRoomsPage } from "./admin";

const PIZZA: RoomOverview = {
    number: 4,
    name: "Pizza <Shop>",
    createdAt: new Date(Date.UTC(2026, 10, 2, 9)),
    lastActivity: new Date(Date.UTC(2026, 11, 8, 14, 5)),
    modelCount: 1,
    statementCount: 240,
    hasApiKey: true,
};

/** What a reader sees of the page's body: its text without tags, with single spaces. */
const textOf = (html: string) =>
    html
        .replace(/^.*<body>/s, "")
        .replace(/<[^>]*>/g, " ")
        .replace(/\s+/g, " ");

const rooms = (list: RoomOverview[], more: { order?: "newest"; search?: string } = {}) =>
    String(<AdminRoomsPage rooms={list} order={more.order ?? "longestWithout"} search={more.search ?? ""} />);

describe("the Admin's login page", () => {
    test("asks for the secret in a way that a password manager can fill in", () => {
        const html = String(<AdminLoginPage />);
        expect(html).toMatch(/<form method="post" action="\/app\/admin\/login"/);
        expect(html).toMatch(/<input [^>]*name="username"[^>]*autocomplete="username"/);
        expect(html).toMatch(/<input [^>]*type="password"[^>]*autocomplete="current-password"/);
        expect(html).not.toContain("Log out");
        expect(html).not.toContain("That is not the secret.");
    });

    test("says when the secret was wrong", () => {
        expect(String(<AdminLoginPage isRefused />)).toContain("That is not the secret.");
    });
});

describe("the Admin's list of Rooms", () => {
    test("shows each Room's name, numbers and dates, and links to its page", () => {
        const html = rooms([PIZZA]);
        expect(html).toContain('<a href="/app/admin/rooms/4">Pizza &lt;Shop&gt;</a>');
        expect(textOf(html)).toContain("1 Model · 240 Statements");
        expect(textOf(html)).toContain("Created Nov 2, 2026");
        expect(textOf(html)).toContain("Last activity Dec 8, 2026, 2:05 PM UTC");
    });

    test("says that a Room's activity is from before it was recorded", () => {
        expect(textOf(rooms([{ ...PIZZA, lastActivity: null }]))).toContain("no activity since before this version");
    });

    test("doesn't say that of a Room without any Statement", () => {
        const text = textOf(rooms([{ ...PIZZA, lastActivity: null, statementCount: 0 }]));
        expect(text).toContain("no Statements yet");
        expect(text).not.toContain("before this version");
    });

    test("switches the order and keeps what was searched for", () => {
        const html = rooms([PIZZA], { search: "pizza & co" });
        expect(html).toContain('href="/app/admin?order=newest&amp;search=pizza+%26+co"');
        expect(html).toMatch(/<a [^>]*aria-current="true"[^>]*>Longest without activity first<\/a>/);
        const newest = rooms([PIZZA], { order: "newest", search: "pizza" });
        expect(newest).toContain('href="/app/admin?search=pizza"');
        expect(newest).toMatch(/<input type="hidden" name="order" value="newest"/);
        expect(newest).toMatch(/<input [^>]*type="search"[^>]*value="pizza"/);
    });

    test("says when there is no Room, or none with that name", () => {
        expect(rooms([])).toContain("There is no Room yet.");
        expect(rooms([], { search: "tea" })).toContain("No Room has “tea” in its name.");
    });

    test("fits a phone, and has a Log out button", () => {
        const html = rooms([PIZZA]);
        expect(html).toContain('<meta name="viewport" content="width=device-width, initial-scale=1"');
        expect(html).toMatch(/<form method="post" action="\/app\/admin\/logout"/);
    });
});

describe("a Room's page for the Admin", () => {
    test("shows its numbers and its Models by Title, saying which are taken off, without links into it", () => {
        const html = String(
            <AdminRoomPage
                room={PIZZA}
                models={[
                    { number: 2, title: "Bake <it>", takenOff: true },
                    { number: 1, title: null, takenOff: false },
                ]}
            />,
        );
        const text = textOf(html);
        expect(text).toContain("Pizza &lt;Shop&gt;");
        expect(text).toContain("240 Statements");
        expect(text).toContain("Bake &lt;it&gt; taken off");
        expect(text).toMatch(/Untitled(?! taken off)/);
        expect(html).not.toContain("/app/rooms");
    });

    test("offers Erase Model only for a Model that is taken off", () => {
        const html = String(
            <AdminRoomPage
                room={PIZZA}
                models={[
                    { number: 2, title: "Bake", takenOff: true },
                    { number: 1, title: "Order", takenOff: false },
                ]}
            />,
        );
        expect(html).toMatch(/<a [^>]*href="\/app\/admin\/rooms\/4\/models\/2\/erase"[^>]*>Erase Model…<\/a>/);
        expect(html.match(/Erase Model/g)).toHaveLength(1);
    });

    test("offers Remove API Key only if it has one", () => {
        const page = (room: RoomOverview) => String(<AdminRoomPage room={room} models={[]} />);
        expect(page(PIZZA)).toMatch(/<a [^>]*href="\/app\/admin\/rooms\/4\/api-key\/remove"[^>]*>Remove API Key…<\/a>/);
        expect(page({ ...PIZZA, hasApiKey: false })).not.toContain("Remove API Key");
    });

    test("says when it has no Model", () => {
        expect(String(<AdminRoomPage room={{ ...PIZZA, modelCount: 0 }} models={[]} />)).toContain("No Models");
    });
});

describe("asking before a Model is erased", () => {
    const page = (more: Partial<Parameters<typeof AdminEraseModelPage>[0]["model"]> = {}, isWrongTitle = false) =>
        String(
            <AdminEraseModelPage
                room={PIZZA}
                model={{ number: 2, title: "Bake <it>", referring: [], statementCount: 12, ...more }}
                isWrongTitle={isWrongTitle}
            />,
        );

    test("names the Model and its Room, says what will be lost for good, and wants the Title typed", () => {
        const text = textOf(page());
        expect(text).toContain("Pizza &lt;Shop&gt;");
        expect(text).toContain("“Bake &lt;it&gt;” and its 12 Statements will be lost for good.");
        expect(page()).toMatch(/<form method="post" action="\/app\/admin\/rooms\/4\/models\/2\/erase"/);
        expect(page()).toMatch(/<input [^>]*name="title"[^>]*required/);
        expect(text).not.toContain("refer to it");
        expect(text).not.toContain("That is not the Title.");
        expect(page()).not.toContain("/app/rooms");
    });

    test("names the other Models that refer to it", () => {
        const text = textOf(
            page({
                statementCount: 1,
                referring: [
                    { number: 1, name: "Kitchen" },
                    { number: 3, name: "Model 3" },
                ],
            }),
        );
        expect(text).toContain("and its 1 Statement will be lost for good.");
        expect(text).toContain("These Models refer to it and will show the Original as removed: “Kitchen”, “Model 3”.");
    });

    test("says what to type for a Model without a Title", () => {
        expect(textOf(page({ title: null }))).toContain("Type “Untitled” to erase it");
    });

    test("says when what was typed was not the Title", () => {
        expect(textOf(page({}, true))).toContain("That is not the Title.");
    });
});

describe("asking before a Room's API Key is removed", () => {
    test("names the Room, and offers a way back", () => {
        const html = String(<AdminRemoveApiKeyPage room={PIZZA} />);
        expect(textOf(html)).toContain("Remove the API Key of “Pizza &lt;Shop&gt;”?");
        expect(html).toMatch(/<form method="post" action="\/app\/admin\/rooms\/4\/api-key\/remove"/);
        expect(html).toMatch(/<a [^>]*href="\/app\/admin\/rooms\/4"[^>]*>Cancel<\/a>/);
    });
});
