// What the routes of the web adapter share: reading a request, and the one 404.

import type { Context } from "hono";
import { matchedRoutes } from "hono/route";

export const notFound = (c: Context) => c.text("Not found", 404);

/**
 * The request for the server log: its method and the pattern of its route, such as
 * `GET /app/rooms/:room/models/:model`. Its path would give away the Room's ID, which is its link.
 */
export function routeOf(c: Context): string {
    // Middleware and what catches unknown URLs end with a star, and say less.
    const route = matchedRoutes(c).findLast(({ path }) => !path.endsWith("*"));
    return `${c.req.method} ${route?.path ?? "an unknown URL"}`;
}

/** A form field's text; a missing field, or a file, is empty. */
export const textOf = (value: FormDataEntryValue | null): string => (typeof value === "string" ? value : "");

/** A Room's, Model's, Wall's or Bounded Context's number as it appears in a URL: a positive integer, without leading zeros. */
export function number(param: string | undefined): number | null {
    return param && /^[1-9][0-9]{0,8}$/.test(param) ? Number(param) : null;
}
