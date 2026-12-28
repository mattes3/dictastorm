// What the routes of the web adapter share: reading a request, and the one 404.

import type { Context } from "hono";

export const notFound = (c: Context) => c.text("Not found", 404);

/** A form field's text; a missing field, or a file, is empty. */
export const textOf = (value: FormDataEntryValue | null): string => (typeof value === "string" ? value : "");

/** A Room's, Model's or Wall's number as it appears in a URL: a positive integer, without leading zeros. */
export function number(param: string | undefined): number | null {
    return param && /^[1-9][0-9]{0,8}$/.test(param) ? Number(param) : null;
}
