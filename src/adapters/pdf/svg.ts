// Reads a drawing of PlantUML as shapes and texts for the PDF. It knows the SVG elements that PlantUML uses for the two
// Views, with the markup that Modelers may dictate. What it doesn't know is an error, so that no part of a diagram goes
// missing unnoticed.

import { Err, Ok, Result } from "ts-results-es";

/** A color, each part from 0 to 1. */
export interface Color {
    red: number;
    green: number;
    blue: number;
    opacity: number;
}

/** A shape as an SVG path; null for what isn't painted. */
export interface Shape {
    kind: "shape";
    path: string;
    fill: Color | null;
    stroke: { color: Color; width: number; dashes: number[] } | null;
}

export interface TextAt {
    kind: "text";
    text: string;
    x: number;
    /** The height of the baseline, from the top. */
    y: number;
    size: number;
    isBold: boolean;
    isItalic: boolean;
    color: Color;
    /** How wide PlantUML measured it, if it says so. */
    width: number | null;
    line: "under" | "through" | null;
}

export interface Picture {
    width: number;
    height: number;
    parts: (Shape | TextAt)[];
}

/** What of the SVG can't be drawn, in words. */
export type NotDrawable = { kind: "notDrawable"; what: string };

const notDrawable = (what: string) => Err({ kind: "notDrawable" as const, what });

type Attributes = ReadonlyMap<string, string>;
interface Tag {
    name: string;
    attributes: Attributes;
    /** "both" for an element without content. */
    at: "start" | "end" | "both";
}
type Token = Tag | { text: string };

/** One piece of an SVG: a comment or processing instruction, a tag, or text. Nothing else may stand between two of them. */
const PIECE =
    /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([\w:-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|[^<]+/y;

function tokensOf(svg: string): Result<Token[], NotDrawable> {
    const tokens: Token[] = [];
    const pieces = new RegExp(PIECE);
    while (pieces.lastIndex < svg.length) {
        const at = pieces.lastIndex;
        const found = pieces.exec(svg);
        if (!found) return notDrawable(`broken SVG at “${svg.slice(at, at + 20)}”`);
        const [piece, end, name, attributes = "", empty] = found;
        if (name)
            tokens.push({ name, attributes: attributesOf(attributes), at: end ? "end" : empty ? "both" : "start" });
        else if (!piece.startsWith("<")) tokens.push({ text: unescaped(piece) });
    }
    return Ok(tokens);
}

/** The attributes, with the properties of `style` among them, which win as in a browser. */
function attributesOf(source: string): Attributes {
    const all = [...source.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(
        ([, name, double, single]) => [name!, unescaped(double ?? single ?? "")] as const,
    );
    const style = all.find(([name]) => name === "style")?.[1] ?? "";
    const properties = style
        .split(";")
        .map((p) => p.split(":"))
        .flatMap(([name, value]) => (name && value ? [[name.trim(), value.trim()] as const] : []));
    return new Map([...all, ...properties]);
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const unescaped = (text: string): string =>
    text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex, decimal, name) => {
        if (name) return ENTITIES[name] ?? whole;
        const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
        return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    });

/** What only groups others. A link looks like its content. */
const GROUPS = ["svg", "g", "a"];
/** What draws nothing by itself. Whatever uses a definition is an attribute, which is refused where it stands. */
const WITHOUT_LOOK = ["defs", "title", "desc"];
/** Attributes that would make an element look different from how it is drawn here. */
const CHANGING_THE_LOOK = [
    "transform",
    "filter",
    "clip-path",
    "mask",
    "opacity",
    "fill-opacity",
    "stroke-opacity",
    "display",
    "visibility",
];
/** The characters of a path or of the corners of a polygon. */
const COORDINATES = /^[\s\d.,+\-eMLHVCSQTAZ]*$/i;

export function pictureOf(svg: string): Result<Picture, NotDrawable> {
    return tokensOf(svg).andThen((tokens) => {
        const root = tokens.find((t): t is Tag => "name" in t);
        const box =
            root?.attributes
                .get("viewBox")
                ?.trim()
                .split(/[\s,]+/)
                .map(Number) ?? [];
        const [left, top, width, height] = box;
        if (root?.name !== "svg" || left !== 0 || top !== 0 || !(width! > 0) || !(height! > 0)) {
            return notDrawable("no SVG with a size");
        }
        return partsOf(tokens).map((parts): Picture => ({ width: width!, height: height!, parts }));
    });
}

function partsOf(tokens: Token[]): Result<Picture["parts"], NotDrawable> {
    const parts: Result<Shape | TextAt, NotDrawable>[] = [];
    /** The elements that are open at this place, from the outside. */
    const open: Tag[] = [];
    let text = "";
    for (const token of tokens) {
        const inside = open.at(-1);
        if ("text" in token) {
            if (inside?.name === "text") text += token.text;
            continue;
        }
        const { name, attributes, at } = token;
        if (at === "end") {
            if (open.pop()?.name !== name) return notDrawable(`broken SVG at </${name}>`);
            if (name !== "text" || isWithoutLook(open)) continue;
            parts.push(textAt(text, inside!.attributes));
            continue;
        }
        if (at === "start") open.push(token);
        if (name === "text") text = "";
        if (isWithoutLook(open) || WITHOUT_LOOK.includes(name)) continue;
        const changing = CHANGING_THE_LOOK.find((a) => attributes.has(a));
        if (changing) return notDrawable(`<${name}> with “${changing}”`);
        if (inside?.name === "text") return notDrawable(`<${name}>`);
        if (name === "text" || GROUPS.includes(name)) continue;
        parts.push(shapeOf(name, attributes));
    }
    return open.length === 0 ? Result.all(parts) : notDrawable(`broken SVG without </${open.at(-1)!.name}>`);
}

const isWithoutLook = (open: Tag[]): boolean => open.some((t) => WITHOUT_LOOK.includes(t.name));

const numberIn = (attributes: Attributes, name: string, otherwise = 0): number => {
    const number = Number.parseFloat(attributes.get(name) ?? "");
    return Number.isFinite(number) ? number : otherwise;
};

/** The outline of each shape that PlantUML draws, as an SVG path. */
const PATHS: Record<string, (number: (name: string) => number, attributes: Attributes) => string> = {
    path: (_, attributes) => attributes.get("d") ?? "",
    polygon: (_, attributes) => `M${attributes.get("points") ?? ""}Z`,
    line: (n) => `M${n("x1")},${n("y1")} L${n("x2")},${n("y2")}`,
    ellipse: (n) => {
        const [x, y, rx, ry] = [n("cx"), n("cy"), n("rx"), n("ry")];
        return `M${x - rx},${y} A${rx},${ry} 0 1 0 ${x + rx},${y} A${rx},${ry} 0 1 0 ${x - rx},${y} Z`;
    },
    rect: (n) => {
        const [x, y, width, height] = [n("x"), n("y"), n("width"), n("height")];
        const rx = Math.min(n("rx"), width / 2);
        const ry = Math.min(n("ry"), height / 2);
        if (!rx || !ry) return `M${x},${y} h${width} v${height} h${-width} Z`;
        const corner = (toX: number, toY: number) => `a${rx},${ry} 0 0 1 ${toX},${toY}`;
        return [
            `M${x + rx},${y} h${width - 2 * rx} ${corner(rx, ry)}`,
            `v${height - 2 * ry} ${corner(-rx, ry)}`,
            `h${2 * rx - width} ${corner(-rx, -ry)}`,
            `v${2 * ry - height} ${corner(rx, -ry)} Z`,
        ].join(" ");
    },
};

function shapeOf(name: string, attributes: Attributes): Result<Shape, NotDrawable> {
    const path = Object.hasOwn(PATHS, name) ? PATHS[name] : undefined;
    if (!path) return notDrawable(`<${name}>`);
    const coordinates = attributes.get("d") ?? attributes.get("points") ?? "";
    if (!COORDINATES.test(coordinates)) return notDrawable(`<${name}> with broken coordinates`);
    return Result.all([colorOf(attributes.get("fill") ?? "#000"), colorOf(attributes.get("stroke") ?? "none")]).map(
        ([fill, stroke]): Shape => {
            const width = numberIn(attributes, "stroke-width", 1);
            const dashes = (attributes.get("stroke-dasharray") ?? "")
                .split(/[\s,]+/)
                .map(Number)
                .filter((n) => n > 0);
            return {
                kind: "shape",
                path: path((n) => numberIn(attributes, n), attributes),
                fill: name === "line" ? null : fill,
                stroke: stroke && width > 0 ? { color: stroke, width, dashes } : null,
            };
        },
    );
}

function textAt(text: string, attributes: Attributes): Result<TextAt, NotDrawable> {
    return colorOf(attributes.get("fill") ?? "#000").map((color): TextAt => {
        const weight = attributes.get("font-weight") ?? "";
        const decoration = attributes.get("text-decoration") ?? "";
        return {
            kind: "text",
            text,
            x: numberIn(attributes, "x"),
            y: numberIn(attributes, "y"),
            size: numberIn(attributes, "font-size", 12),
            isBold: weight === "bold" || Number(weight) >= 600,
            isItalic: attributes.get("font-style") === "italic",
            color: color ?? INVISIBLE,
            width: numberIn(attributes, "textLength") || null,
            line: decoration.includes("underline") ? "under" : decoration.includes("line-through") ? "through" : null,
        };
    });
}

const INVISIBLE: Color = { red: 0, green: 0, blue: 0, opacity: 0 };

/** The color in hex digits, as PlantUML writes it; null for none. */
function colorOf(value: string): Result<Color | null, NotDrawable> {
    if (value === "none" || value === "transparent") return Ok(null);
    const digits = /^#([\da-f]+)$/i.exec(value)?.[1] ?? "";
    const pairs = [3, 4].includes(digits.length)
        ? [...digits].map((d) => d + d)
        : [6, 8].includes(digits.length)
          ? digits.match(/../g)!
          : null;
    if (!pairs) return notDrawable(`the color “${value}”`);
    const [red, green, blue, opacity = 1] = pairs.map((p) => Number.parseInt(p, 16) / 255);
    return Ok({ red: red!, green: green!, blue: blue!, opacity });
}
