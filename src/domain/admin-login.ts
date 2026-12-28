// How the Admin logs in (#113, ADR 0020): one secret per installation, and a login that any process
// can check by itself. Pure: the secret and the time come in as arguments.

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { Err, None, Ok, type Option, type Result, Some } from "ts-results-es";

/** Long enough that guessing the secret is hopeless. */
export const ADMIN_SECRET_MIN = 32;

/** How long a login lasts. */
export const LOGIN_HOURS = 12;

export type AdminSecretTooShort = { kind: "adminSecretTooShort" };

/** The secret as `ADMIN_SECRET` gives it. Unset or empty, there is none, and then there are no admin pages. */
export function adminSecret(given: string | undefined): Result<Option<string>, AdminSecretTooShort> {
    if (!given) return Ok(None);
    return given.length < ADMIN_SECRET_MIN ? Err({ kind: "adminSecretTooShort" }) : Ok(Some(given));
}

/** Compares two texts in a time that says nothing about where they differ. */
function isSame(a: string, b: string): boolean {
    const digest = (text: string) => createHash("sha256").update(text).digest();
    return timingSafeEqual(digest(a), digest(b));
}

/** Whether what was typed on the login page is the secret. */
export const isSecret = (secret: string, given: string): boolean => isSame(secret, given);

/** Only who knows the secret can sign the time of a login. */
const signature = (secret: string, loggedInAt: string): string =>
    createHmac("sha256", secret).update(`admin-login:${loggedInAt}`).digest("base64url");

/** A login made at `at`, for the cookie: its time and a signature, never the secret. */
export function newLogin(secret: string, at: Date): string {
    const loggedInAt = String(at.getTime());
    return `${loggedInAt}.${signature(secret, loggedInAt)}`;
}

/** Whether the login was made with this secret, less than 12 hours before `now`. */
export function isLoggedIn(secret: string, login: string, now: Date): boolean {
    const [loggedInAt = "", signed = ""] = login.split(".");
    if (!isSame(signed, signature(secret, loggedInAt))) return false;
    return now.getTime() - Number(loggedInAt) < LOGIN_HOURS * 60 * 60 * 1000;
}
