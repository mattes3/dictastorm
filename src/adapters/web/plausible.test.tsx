import { describe, expect, test } from "bun:test";
import { ErrorPage, Landing } from "./wall";

const URL = "https://plausible.io/js/pa-test.js";
const SCRIPT = `<script async="" src="${URL}"></script>`;

// The Model page and the Wall are checked in page.test.tsx and wall.test.tsx.
describe("Plausible", () => {
    test("each full page loads Plausible's script in its head, and starts it", () => {
        for (const html of [
            String(<Landing plausibleScriptUrl={URL} />),
            String(<ErrorPage message="broken" plausibleScriptUrl={URL} />),
        ]) {
            const head = html.slice(0, html.indexOf("</head>"));
            expect(head).toContain(SCRIPT);
            expect(head).toContain("plausible.init()");
        }
    });

    test("without a script URL, a page tracks nothing", () => {
        for (const html of [String(<Landing />), String(<Landing plausibleScriptUrl="" />)]) {
            expect(html).not.toContain("plausible");
        }
    });

    test("escapes the script URL", () => {
        expect(String(<Landing plausibleScriptUrl={'"><script>alert(1)</script>'} />)).not.toContain("<script>alert");
    });
});
