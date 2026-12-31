import { describe, expect, test } from "bun:test";
import { loginUrl, ownPage, publicUrl, roomLink } from "./urls";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";

describe("the link to a Room the server log gives", () => {
    test("starts with PUBLIC_URL, with or without a slash at its end", () => {
        expect(roomLink(publicUrl("https://dictastorm.example.org", 3000), ROOM)).toBe(
            `https://dictastorm.example.org/app/rooms/${ROOM}`,
        );
        expect(roomLink(publicUrl("https://dictastorm.example.org/", 3000), ROOM)).toBe(
            `https://dictastorm.example.org/app/rooms/${ROOM}`,
        );
    });

    test("without PUBLIC_URL, is on localhost at the server's port", () => {
        expect(roomLink(publicUrl(undefined, 3001), ROOM)).toBe(`http://localhost:3001/app/rooms/${ROOM}`);
        expect(roomLink(publicUrl("", 3001), ROOM)).toBe(`http://localhost:3001/app/rooms/${ROOM}`);
    });
});

describe("the page a Modeler goes back to after logging in", () => {
    test.each(["/app", `/app/rooms/${ROOM}/walls/2`, `/app/rooms/${ROOM}/models/4?view=time&inside=cart`])(
        "is the one they came from: %s",
        (page) => {
            expect(ownPage(page)).toBe(page);
            expect(ownPage(new URL(loginUrl(page), "http://localhost").searchParams.get("from"))).toBe(page);
        },
    );

    test.each([
        null,
        "",
        "https://evil.example/app",
        "//evil.example/app",
        "/\\evil.example/app",
        "\\\\evil.example/app",
        "/\t/evil.example/app",
        " //evil.example/app",
        "javascript:alert(1)",
        "app/rooms",
        "/",
        "/apple",
        "/app/../elsewhere",
        "/app/..//evil.example/app",
        "/app/%2e%2e//evil.example",
        "/app/login",
        "/app/login/delete",
        "/app/x/../login/delete",
    ])("is the start page when it is none of Dictastorm's own: %j", (page) => {
        expect(ownPage(page)).toBe("/app");
    });

    test("can't put a line of its own into the answer's headers", () => {
        expect(ownPage("/app/x\r\nSet-Cookie: a=b")).not.toMatch(/[\r\n]/);
    });
});
