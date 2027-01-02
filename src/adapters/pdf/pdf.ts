// The PdfWriter (ADR 0037): each View on a page of its own size, then the Statements on A4 pages. Only the files of this
// adapter use the PDF library.

import { degrees, PDFDocument, PDFName, PDFNumber, type PDFPage, rgb, scale } from "@cantoo/pdf-lib";
import { Result } from "ts-results-es";
import type { PdfNotWritten, PdfWriter } from "../../application/ports";
import type { PdfContent } from "../../domain/pdf";
import type { ListedEntry } from "../../domain/state";
import { VIEW_NAMES } from "../../domain/views";
import { type Color, type Picture, pictureOf, type Shape, type TextAt } from "./svg";
import { embedFonts, type Fonts, linesOf, runsOf, widthOf } from "./text";

/** Around a View, in the pixels of its drawing. */
const VIEW_MARGIN = 20;
/** The longest side that a PDF page may have in its unit. A longer one needs a larger unit. */
const LONGEST_SIDE = 14400;

/** An A4 page, in points, and how the Statements stand on it. */
const A4 = { width: 595.28, height: 841.89, margin: 56 };
const TITLE = { size: 18, lineHeight: 24 };
const STATEMENT = { size: 11, lineHeight: 15, gap: 8 };
const TEXT_COLOR: Color = { red: 0.13, green: 0.13, blue: 0.13, opacity: 1 };
const SUMMARY_COLOR: Color = { red: 0.4, green: 0.4, blue: 0.4, opacity: 1 };

export const pdfWriter = (): PdfWriter => ({
    write: (content) =>
        picturesOf(content)
            .toAsyncResult()
            .map((pictures) => written(content, pictures)),
});

/** The drawings of the Views. All are read before anything is written. */
const picturesOf = ({ views }: PdfContent): Result<Picture[], PdfNotWritten> =>
    Result.all(
        views.map(({ view, svg }) =>
            pictureOf(svg).mapErr(
                ({ what }): PdfNotWritten => ({
                    kind: "pdfNotWritten",
                    message: `The ${VIEW_NAMES[view]} contains ${what}, which Dictastorm can't put into a PDF.`,
                }),
            ),
        ),
    );

async function written(content: PdfContent, pictures: Picture[]): Promise<Uint8Array<ArrayBuffer>> {
    const { title, entries } = content;
    const pdf = await PDFDocument.create({ updateMetadata: false });
    pdf.setTitle(title);
    pdf.setCreator("Dictastorm");
    pdf.setProducer("Dictastorm");
    const fonts = await embedFonts(pdf, textIn(content, pictures));
    for (const picture of pictures) drawView(pdf, fonts, picture);
    if (entries.length > 0) writeStatements(pdf, fonts, title, entries);
    return new Uint8Array(await pdf.save());
}

/** What stands about a Statement or an Agent Question: itself with who said it, and below it what it changed. */
const linesAbout = (entry: ListedEntry): { said: string; did: string } =>
    entry.kind === "agentQuestion"
        ? { said: `Agent Question: ${entry.text} (${entry.agent})`, did: "" }
        : { said: `${entry.text} (${entry.modeler})`, did: entry.summary ? `→ ${entry.summary}` : "" };

/** All text that will stand in the PDF, to find out which fonts it needs. */
const textIn = ({ title, entries }: PdfContent, pictures: Picture[]): string =>
    [
        title,
        ...entries.flatMap((entry) => Object.values(linesAbout(entry))),
        ...pictures.flatMap(({ parts }) => parts.map((part) => (part.kind === "text" ? part.text : ""))),
    ].join("");

/** Adds a page as large as the View and its margin: one pixel of the drawing is one point. */
function drawView(pdf: PDFDocument, fonts: Fonts, picture: Picture): void {
    const width = picture.width + 2 * VIEW_MARGIN;
    const height = picture.height + 2 * VIEW_MARGIN;
    const unit = Math.ceil(Math.max(width, height) / LONGEST_SIDE);
    const page = pdf.addPage([width / unit, height / unit]);
    if (unit > 1) {
        page.node.set(PDFName.of("UserUnit"), PDFNumber.of(unit));
        page.pushOperators(scale(1 / unit, 1 / unit));
    }
    /** Where the drawing's upper left corner is. A PDF counts from the bottom. */
    const origin = { x: VIEW_MARGIN, y: height - VIEW_MARGIN };
    for (const part of picture.parts) {
        if (part.kind === "shape") drawShape(page, part, origin);
        else drawText(page, fonts, { ...part, x: origin.x + part.x, y: origin.y - part.y });
    }
}

const paint = ({ red, green, blue }: Color) => rgb(red, green, blue);

function drawShape(page: PDFPage, { path, fill, stroke }: Shape, origin: { x: number; y: number }): void {
    if (!fill && !stroke) return;
    page.drawSvgPath(path, {
        ...origin,
        ...(fill && { color: paint(fill), opacity: fill.opacity }),
        ...(stroke && {
            borderColor: paint(stroke.color),
            borderOpacity: stroke.color.opacity,
            borderDashArray: stroke.dashes,
        }),
        borderWidth: stroke?.width ?? 0,
    });
}

/** Writes the text with its baseline at `y`, as wide as PlantUML measured it, because the boxes are made for that. */
function drawText(page: PDFPage, fonts: Fonts, at: Omit<TextAt, "kind">): void {
    const { text, size, isBold, isItalic, color, width, line } = at;
    const runs = runsOf(text, isBold ? fonts.bold : fonts.regular);
    const own = widthOf(runs, size);
    const count = runs.reduce((sum, run) => sum + [...run.text].length, 0);
    const characterSpacing = width && count > 0 ? (width - own) / count : 0;
    let { x } = at;
    for (const run of runs) {
        page.drawText(run.text, {
            x,
            y: at.y,
            size,
            font: run.font.embedded,
            color: paint(color),
            opacity: color.opacity,
            characterSpacing,
            ...(isItalic && { ySkew: degrees(12) }),
        });
        x += widthOf([run], size) + characterSpacing * [...run.text].length;
    }
    if (!line) return;
    const y = at.y + (line === "under" ? -0.12 : 0.3) * size;
    page.drawLine({
        start: { x: at.x, y },
        end: { x, y },
        thickness: size / 16,
        color: paint(color),
        opacity: color.opacity,
    });
}

/**
 * Writes the Statements and the Agent Questions on A4 pages, under the Title. Each has its number left of it, and a
 * Statement has its summary below.
 */
function writeStatements(pdf: PDFDocument, fonts: Fonts, title: string, entries: ListedEntry[]): void {
    const { margin } = A4;
    const fullHeight = A4.height - 2 * margin;
    const fullWidth = A4.width - 2 * margin;
    const addPage = () => ({ page: pdf.addPage([A4.width, A4.height]), y: A4.height - margin });
    let { page, y } = addPage();

    /** Goes on with a new page, unless there is room for this height on the open one. */
    const makeRoom = (height: number) => {
        if (y - height < margin) ({ page, y } = addPage());
    };
    const write = (
        { size, lineHeight }: typeof TITLE,
        isBold: boolean,
        color: Color,
        ...texts: [x: number, text: string][]
    ) => {
        makeRoom(lineHeight);
        y -= lineHeight;
        for (const [x, text] of texts) {
            drawText(page, fonts, { text, x, y, size, isBold, isItalic: false, color, width: null, line: null });
        }
    };

    for (const line of linesOf(title, fonts.bold, TITLE.size, fullWidth)) {
        write(TITLE, true, TEXT_COLOR, [margin, line]);
    }
    const left = margin + widthOf(runsOf(`${entries.length}. `, fonts.regular), STATEMENT.size) + 4;
    const linesIn = (text: string) => linesOf(text, fonts.regular, STATEMENT.size, A4.width - margin - left);
    for (const [index, entry] of entries.entries()) {
        const about = linesAbout(entry);
        const said = linesIn(about.said);
        const did = about.did ? linesIn(about.did) : [];
        // A Statement stays on one page, unless it is longer than that.
        const height = STATEMENT.gap + (said.length + did.length) * STATEMENT.lineHeight;
        if (height <= fullHeight) makeRoom(height);
        y -= STATEMENT.gap;
        for (const [i, line] of said.entries()) {
            const number: [number, string][] = i === 0 ? [[margin, `${index + 1}.`]] : [];
            write(STATEMENT, false, TEXT_COLOR, ...number, [left, line]);
        }
        for (const line of did) write(STATEMENT, false, SUMMARY_COLOR, [left, line]);
    }
}
