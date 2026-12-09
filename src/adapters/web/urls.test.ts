import { describe, expect, test } from "bun:test";
import { publicUrl, roomLink } from "./urls";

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
