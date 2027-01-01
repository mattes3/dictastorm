// The fonts of the PDF, and how wide a text is in them. Liberation Sans has the widths of Helvetica, which the diagrams
// ask for. What it lacks, such as the ↗ of a reference, is taken from DejaVu Sans.

import type { PDFDocument, PDFFont } from "@cantoo/pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { font } from "./font.macro" with { type: "macro" };

const REGULAR = font("LiberationSans-Regular.ttf");
const BOLD = font("LiberationSans-Bold.ttf");
const FALLBACK = font("DejaVuSans.ttf");

/** A font of the document, with how wide each character is at size 1, once it was asked for. */
interface Font {
    embedded: PDFFont;
    characters: ReadonlySet<number>;
    widths: Map<string, number>;
}

export interface Fonts {
    regular: Font[];
    bold: Font[];
}

/** A part of a text that is written in one font. */
export interface Run {
    font: Font;
    text: string;
}

/**
 * Puts the fonts that `text` needs into the document, each as a whole: the library fails to save a part of one. A
 * ligature would be one character, and a search for “office” would not find it. The library measures kerning, but
 * doesn't write it, so there is none.
 */
export async function embedFonts(pdf: PDFDocument, text: string): Promise<Fonts> {
    pdf.registerFontkit(fontkit);
    const embed = async (base64: string): Promise<Font> => {
        const features = { liga: false, kern: false };
        const embedded = await pdf.embedFont(Buffer.from(base64, "base64"), { features });
        return { embedded, characters: new Set(embedded.getCharacterSet()), widths: new Map() };
    };
    const [regular, bold] = await Promise.all([embed(REGULAR), embed(BOLD)]);
    const isEnough = [...visible(text)].every((c) => [regular, bold].every((font) => hasCharacter(font, c)));
    const more = isEnough ? [] : [await embed(FALLBACK)];
    return { regular: [regular, ...more], bold: [bold, ...more] };
}

const hasCharacter = ({ characters }: Font, character: string): boolean => characters.has(character.codePointAt(0)!);

/** The text without characters that have no look, which would be drawn as boxes. */
const visible = (text: string): string => text.normalize("NFC").replace(/\p{Cc}|\p{Cf}|\p{Variation_Selector}/gu, "");

/** The text in the first font that has each character. One that no font has is an empty box in the first. */
export function runsOf(text: string, fonts: Font[]): Run[] {
    const runs: Run[] = [];
    for (const character of visible(text)) {
        const font = fonts.find((f) => hasCharacter(f, character)) ?? fonts[0]!;
        const last = runs.at(-1);
        if (last?.font === font) last.text += character;
        else runs.push({ font, text: character });
    }
    return runs;
}

export const widthOf = (runs: Run[], size: number): number =>
    size * runs.reduce((sum, { font, text }) => [...text].reduce((width, c) => width + widthIn(font, c), sum), 0);

function widthIn({ embedded, widths }: Font, character: string): number {
    const width = widths.get(character) ?? embedded.widthOfTextAtSize(character, 1);
    widths.set(character, width);
    return width;
}

/** The text in lines no wider than `width`, broken between words, or inside a word that is wider than a line. */
export function linesOf(text: string, fonts: Font[], size: number, width: number): string[] {
    const fits = (line: string) => widthOf(runsOf(line, fonts), size) <= width;
    const lines: string[] = [];
    let line = "";
    for (const word of text.split(/\s+/).filter(Boolean)) {
        if (line && fits(`${line} ${word}`)) {
            line += ` ${word}`;
            continue;
        }
        if (line) lines.push(line);
        line = "";
        if (fits(word)) {
            line = word;
            continue;
        }
        for (const character of word) {
            if (line && !fits(line + character)) {
                lines.push(line);
                line = "";
            }
            line += character;
        }
    }
    return line ? [...lines, line] : lines;
}
