// Which diagram the Model page shows, as the query of its URL, and the links that open another one.
// Pure, like page.tsx.

import type { Child } from "hono/jsx";
import { KINDS_WITH_INSIDE } from "../../domain/inside";
import type { Element, ElementKind } from "../../domain/model";
import { type Diagram, insideDiagram, type View } from "../../domain/views";

/** The open View and, when a Modeler stepped inside an Element, its ID. The View's tab stays open meanwhile. */
export interface Open {
    view: View;
    inside?: string | null;
    /** The kind of that Element, so that the page can still name it once the Model doesn't have it any more. */
    kind?: ElementKind;
}

/** The inside of the Element, stepped into from this View. */
export const stepInside = (view: View, { id, kind }: Pick<Element, "id" | "kind">): Open => ({
    view,
    inside: id,
    kind,
});

/**
 * What is open: from the request's own URL, else, for an HTMX request (a Statement, polling, Undo),
 * from the URL of the page it was sent from, so that the open diagram stays open. Both parts come
 * from the same URL: one that names only a View leaves the inside of an Element.
 */
export function openOf(requestUrl: string, currentUrl: string | null): Open {
    for (const url of [requestUrl, currentUrl]) {
        const query = url ? URL.parse(url, "http://localhost")?.searchParams : null;
        const view = query?.get("view");
        const inside = query?.get("inside") || null;
        const kind = KINDS_WITH_INSIDE.find((k) => k === query?.get("kind"));
        const opened = inside ? { inside, ...(kind && { kind }) } : { inside };
        if (view === "time" || view === "responsibility") return { view, ...opened };
        if (inside) return { view: "time", ...opened };
    }
    return { view: "time", inside: null };
}

export const diagramOf = ({ view, inside }: Open): Diagram => (inside ? insideDiagram(inside) : view);

/** The query that `openOf` reads. */
export const openQuery = ({ view, inside, kind }: Open): string =>
    `view=${view}${inside ? `&inside=${encodeURIComponent(inside)}${kind ? `&kind=${kind}` : ""}` : ""}`;

/** A link that opens a diagram in the main area, under the diagram's own URL. */
export const DiagramLink = ({
    base,
    open,
    children,
    ...attributes
}: {
    base: string;
    open: Open;
    children?: Child;
    [attribute: string]: unknown;
}) => (
    <a
        href={`${base}?${openQuery(open)}`}
        hx-get={`${base}/main?${openQuery(open)}`}
        hx-target="#main"
        hx-swap="outerHTML"
        hx-push-url={`${base}?${openQuery(open)}`}
        {...attributes}
    >
        {children}
    </a>
);
