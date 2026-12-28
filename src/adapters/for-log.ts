// What the server log may show of a thrown error. A Room's ID is its link, and whoever reads the log must not
// get into a Room with it (ADR 0020). Every adapter that logs an error passes it through here.

/** Where Postgres quotes the row or the value it refused: a Room's ID, an API Key, the text of a Statement. */
const QUOTING = ["detail", "where"] as const;

/** The error for the server log, without what Postgres quotes in it. It is taken out of the error itself. */
export function forLog(thrown: unknown): unknown {
    if (typeof thrown !== "object" || thrown === null) return thrown;
    for (const key of QUOTING) if (key in thrown) Reflect.deleteProperty(thrown, key);
    if ("cause" in thrown) forLog(thrown.cause);
    return thrown;
}
