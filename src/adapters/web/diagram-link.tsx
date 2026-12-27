// Which diagram the Model page shows, as the query of its URL, and the links that open another one.
// Pure, like page.tsx.

import type { Child } from "hono/jsx";
import { type Diagram, insideDiagram, type View } from "../../domain/views";

/** The open View and, when a Modeler stepped inside an Element, its ID. The View's tab stays open meanwhile. */
export interface Open {
    view: View;
    inside?: string | null;
}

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
        if (view === "time" || view === "responsibility") return { view, inside };
        if (inside) return { view: "time", inside };
    }
    return { view: "time", inside: null };
}

export const diagramOf = ({ view, inside }: Open): Diagram => (inside ? insideDiagram(inside) : view);

/** The query that `openOf` reads. */
export const openQuery = ({ view, inside }: Open): string =>
    `view=${view}${inside ? `&inside=${encodeURIComponent(inside)}` : ""}`;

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
