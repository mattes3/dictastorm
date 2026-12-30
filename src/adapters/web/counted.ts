// How the pages and the dialogs write a count.

/** "2 Gaps", as a list to join with others; empty for none. */
export const counted = (count: number, what: string) =>
    count === 0 ? [] : [`${count} ${what}${count === 1 ? "" : "s"}`];
