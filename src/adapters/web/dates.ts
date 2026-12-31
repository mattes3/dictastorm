// How the pages and the Room dialog for Modelers write a date.

const DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

/** "December 8, 2026", in UTC. */
export const day = (date: Date) => DAY.format(date);
