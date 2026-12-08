// Why a Statement failed, and what the status line says about it (#31). Pure.

/**
 * The five kinds of failure. `noApiKey`, `apiKeyRefused` and `outOfCredit` are the Room's API
 * Key's failures: a new key may cure them. `claudeBusy` passes by itself. `statement` is this
 * Statement's own.
 */
export type FailureKind = "noApiKey" | "apiKeyRefused" | "outOfCredit" | "claudeBusy" | "statement";

/** A failure with what its message needs. */
export type Failure =
    /** `deletedAt`: when the key was deleted after 30 days without use, if it was. */
    | { kind: "noApiKey"; deletedAt: Date | null }
    /** `hint`: the refused key's hint. */
    | { kind: "apiKeyRefused"; hint: string }
    /** `tierSpendCap`: the usage tier's monthly spend cap, which lifts on the 1st of the month. */
    | { kind: "outOfCredit"; tierSpendCap: boolean }
    | { kind: "claudeBusy" }
    | { kind: "statement"; reason: string };

const KEY_FAILURES: ReadonlySet<FailureKind> = new Set(["noApiKey", "apiKeyRefused", "outOfCredit"]);

/** Whether a new API Key may cure the failure, so that setting one retries it. */
export function isKeyFailure(kind: FailureKind): boolean {
    return KEY_FAILURES.has(kind);
}

/**
 * The words in a key failure's message that open the Room dialog at the API Key section, as the
 * badge does (#32).
 */
export const PASTE_LINK: Partial<Record<FailureKind, string>> = {
    noApiKey: "Paste one",
    apiKeyRefused: "Paste a new one",
};

const GOES_ON = "and this Model goes on by itself.";

const DAY = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" });

/** What the status line says after `“<text>” failed: `. */
export function failureMessage(failure: Failure): string {
    switch (failure.kind) {
        case "noApiKey":
            return failure.deletedAt
                ? `This Room's API Key went unused for 30 days and was deleted on ${DAY.format(failure.deletedAt)}. ` +
                      `Paste one again, ${GOES_ON}`
                : `This Room has no API Key. Paste one, ${GOES_ON}`;
        case "apiKeyRefused":
            return `Claude refused the API Key ${failure.hint}. Paste a new one, ${GOES_ON}`;
        case "outOfCredit":
            return (
                "The organization behind the API Key can't pay for Claude right now: it reached a spend limit or " +
                "ran out of credit. Raise the limit in the Claude Console and click Retry, or paste another API Key." +
                (failure.tierSpendCap ? " Without a change, it resumes on the 1st of the month." : "")
            );
        case "claudeBusy":
            return "Claude is busy. Try again in a minute.";
        case "statement":
            return failure.reason;
        default:
            return failure satisfies never;
    }
}
