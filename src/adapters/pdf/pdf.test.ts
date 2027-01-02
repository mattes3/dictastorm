import { describe, expect, test } from "bun:test";
import { extractText, getDocumentProxy, getMeta } from "unpdf";
import type { PdfContent } from "../../domain/pdf";
import LETTERS from "./examples/letters-time.svg" with { type: "text" };
import ORDER_RESPONSIBILITY from "./examples/order-responsibility.svg" with { type: "text" };
import ORDER_TIME from "./examples/order-time.svg" with { type: "text" };
import { pdfWriter } from "./pdf";

// The drawings in `examples/` are from PlantUML 1.2026.10: both Views of the pizza example's Model "Order a Pizza", and
// one with letters and markup that Modelers may dictate.

const A4 = [595, 842];
const TIME = { view: "time" as const, svg: ORDER_TIME };
const RESPONSIBILITY = { view: "responsibility" as const, svg: ORDER_RESPONSIBILITY };
const said = (text: string) => ({ kind: "statement" as const, text, modeler: "Ann", summary: `Did: ${text}` });

/** The pages of the PDF as a reader shows them, each with its size and its text in one line. */
async function pages(content: Partial<PdfContent>) {
    const bytes = (await pdfWriter().write({ title: "Order a Pizza", views: [], entries: [], ...content })).unwrap();
    const pdf = await getDocumentProxy(bytes.slice());
    const { text } = await extractText(pdf);
    const { info } = await getMeta(pdf);
    return {
        info,
        pages: await Promise.all(
            text.map(async (its, i) => {
                const { width, height } = (await pdf.getPage(i + 1)).getViewport({ scale: 1 });
                return { size: [Math.round(width), Math.round(height)], text: its.replace(/\s+/g, " ") };
            }),
        ),
    };
}
const svg = (inner: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="100px" height="50px" viewBox="0 0 100 50"><g>${inner}</g></svg>`;
const ofSvg = (inner: string) => pages({ views: [{ view: "time", svg: svg(inner) }] });
const refused = async (inner: string) =>
    (await pdfWriter().write({ title: "x", views: [{ view: "time", svg: svg(inner) }], entries: [] })).unwrapErr();

describe("the pages", () => {
    test("are the Time-based View, the Responsibility-based View, then the Statements under the Title", async () => {
        const pdf = await pages({ views: [TIME, RESPONSIBILITY], entries: [said("the customer orders a pizza")] });
        expect(pdf.pages).toHaveLength(3);
        const [time, responsibility, statements] = pdf.pages;
        expect(time!.text).toContain("Place Order");
        expect(responsibility!.text).toContain("Shopping Cart");
        expect(statements!.size).toEqual(A4);
        expect(statements!.text).toBe(
            "Order a Pizza 1. the customer orders a pizza (Ann) → Did: the customer orders a pizza",
        );
    });

    test("list an Agent Question in its place, marked, with the agent's name", async () => {
        const question = { kind: "agentQuestion" as const, text: "Who\npays?", agent: "Ann's Claude" };
        const { pages: all } = await pages({ entries: [said("a"), question, said("b")] });
        expect(all[0]!.text).toBe(
            "Order a Pizza 1. a (Ann) → Did: a 2. Agent Question: Who pays? (Ann's Claude) 3. b (Ann) → Did: b",
        );
    });

    test("of a View are as large as the View plus a margin of 20 on each side", async () => {
        expect((await ofSvg("")).pages[0]!.size).toEqual([140, 90]);
        const [, width, height] = ORDER_TIME.match(/viewBox="0 0 (\d+) (\d+)"/)!.map(Number);
        expect((await pages({ views: [TIME] })).pages[0]!.size).toEqual([width! + 40, height! + 40]);
    });

    test("of a View wider than a PDF page may be have a larger unit, so that it still has its size", async () => {
        const wide = '<svg viewBox="0 0 20000 100"><text x="19000" y="50" font-size="12">End</text></svg>';
        const bytes = (
            await pdfWriter().write({ title: "x", views: [{ view: "time", svg: wide }], entries: [] })
        ).unwrap();
        const page = await (await getDocumentProxy(bytes)).getPage(1);
        expect(page.userUnit).toBe(2);
        expect(page.getViewport({ scale: 1 }).width).toBe(20040);
    });

    test("have as many A4 pages as the Statements need, each Statement once and in order", async () => {
        const many = Array.from({ length: 120 }, (_, i) => said(`statement ${i + 1} ${"is a long one ".repeat(12)}`));
        const { pages: all } = await pages({ entries: many });
        expect(all.length).toBeGreaterThan(5);
        for (const { size } of all) expect(size).toEqual(A4);
        const numbers = [
            ...all
                .map((p) => p.text)
                .join(" ")
                .matchAll(/(\d+)\. statement \1 /g),
        ].map((m) => Number(m[1]));
        expect(numbers).toEqual(many.map((_, i) => i + 1));
    });

    test("have no Statements page without a processed Statement", async () => {
        expect((await pages({ views: [TIME] })).pages).toHaveLength(1);
    });

    test("break a word that is longer than a line, and a Statement that is longer than a page", async () => {
        const word = "x".repeat(300);
        const { pages: all } = await pages({ entries: [said(`${word} ${"and so on ".repeat(1500)}end`)] });
        expect(all.length).toBeGreaterThan(2);
        expect(all[0]!.text.replaceAll(" ", "")).toContain(word);
        expect(all.at(-1)!.text).toContain("end");
    });
});

describe("the text", () => {
    test("has ↗, umlauts, Polish and Cyrillic letters, and words that can be searched", async () => {
        const statement = said("Größe, Zażółć gęślą jaźń, Заказ принят, see ↗ Menu, find the office file");
        const [time, letters, statements] = (
            await pages({ views: [TIME, { view: "time", svg: LETTERS }], entries: [statement] })
        ).pages;
        expect(time!.text).toContain("↗");
        for (const word of ["Größe & Maß, Łódź, Привет", "Müller", "Zażółć", "gęślą", "jaźń", "Заказ", "принят"]) {
            expect(letters!.text).toContain(word);
        }
        expect(statements!.text).toContain(statement.text);
    });

    test("can have characters that no font has", async () => {
        expect((await pages({ entries: [said("订购 披萨 👩‍🍳\u0007 done")] })).pages[0]!.text).toContain("done");
    });

    test("names nobody and nothing in the metadata but the Title and Dictastorm", async () => {
        const { info } = await pages({ entries: [said("a")] });
        expect(info).toMatchObject({ Title: "Order a Pizza", Creator: "Dictastorm", Producer: "Dictastorm" });
        expect(info.Author).toBeUndefined();
    });
});

describe("a drawing with something the PDF can't show", () => {
    test("gives no file, and the message names the View and the element", async () => {
        expect(await refused('<image href="data:,"/>')).toEqual({
            kind: "pdfNotWritten",
            message: "The Time-based View contains <image>, which Dictastorm can't put into a PDF.",
        });
        expect((await refused('<text x="1" y="1">a<tspan>b</tspan></text>')).message).toContain("<tspan>");
    });

    test("is also refused if it would look different", async () => {
        expect((await refused('<g transform="scale(2)"/>')).message).toContain("transform");
        expect((await refused('<text x="1" y="1" filter="url(#f)">a</text>')).message).toContain("filter");
        expect((await refused('<rect width="1" height="1" style="fill-opacity:0.5"/>')).message).toContain(
            "fill-opacity",
        );
        expect((await refused('<path d="M1,1 Lfoo"/>')).message).toContain("broken coordinates");
        expect((await refused('<rect width="1" height="1" fill="url(#g1)"/>')).message).toContain("url(#g1)");
        expect((await refused('<rect width="1" height="1" fill="#ABCDE"/>')).message).toContain("#ABCDE");
    });

    test("is also refused if it is no whole SVG", async () => {
        for (const broken of ["<rect", "</g></g>", "<g>", "a < b"]) {
            expect((await refused(broken)).message).toContain("Time-based View");
        }
    });

    test("is not what has no look of its own", async () => {
        const { pages: all } = await ofSvg(
            '<!-- <image/> --><?plantuml-src a>b?><defs><filter id="f"/><text>hidden</text></defs><title>t</title><a href="http://x"><text x="1" y="9" font-size="9">a &lt; &#98; &amp;amp;</text></a>',
        );
        expect(all[0]!.text).toBe("a < b &amp;");
    });
});
