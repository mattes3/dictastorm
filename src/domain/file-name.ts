// What the names of all downloaded files have in common.

/** The Title as the first part of a file name: lower case, only letters, digits and hyphens. */
export function fileSlug(title: string | null): string {
    const slug = (title ?? "")
        .normalize("NFKD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/ß/g, "ss")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return slug || "event-storming";
}
