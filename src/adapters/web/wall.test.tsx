import { describe, expect, test } from "bun:test";
import { ErrorPage, Landing } from "./wall";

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
