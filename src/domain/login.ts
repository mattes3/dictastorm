// How a Modeler logs in (#149, ADR 0030): with a code that Dictastorm mails to them. Here are its limits,
// what counts as an email address and as a code, and the settings that switch login on. Pure.

import { Err, None, Ok, type Option, type Result, Some } from "ts-results-es";

/** Digits of a login code: so many that guessing is hopeless with the limits below. */
export const CODE_DIGITS = 8;

/** How long a login code is valid: long enough for mail that a slow scanner holds back. */
export const CODE_MINUTES = 20;

/** How many wrong tries end a login code. */
export const CODE_TRIES = 3;

/** How many login codes are mailed to one email address within an hour. */
export const CODES_PER_ADDRESS = 5;

/** How many login codes an installation mails within an hour, so that nobody can send masses of mail through it. */
export const CODES_PER_INSTALLATION = 300;

/** How long a login lasts on a device where the Modeler doesn't come back. */
export const LOGIN_DAYS = 30;

/** Long enough that guessing the secret is hopeless. */
export const LOGIN_SECRET_MIN = 32;

export type InvalidEmailAddress = { kind: "invalidEmailAddress" };

/** The code is wrong, was used already, is too old or had too many wrong tries. */
export type CodeRefused = { kind: "codeRefused" };

/** Too many codes were mailed within the last hour. */
export type TooManyCodes = { kind: "tooManyCodes" };

/** Whether one more code may be mailed, after so many within the last hour: to the same address, and in all. */
export const mayMailCode = (mailed: { toAddress: number; inAll: number }): Result<void, TooManyCodes> =>
    mailed.toAddress < CODES_PER_ADDRESS && mailed.inAll < CODES_PER_INSTALLATION
        ? Ok.EMPTY
        : Err({ kind: "tooManyCodes" });

/** One plain address, with a domain that has a dot. Nothing that separates addresses or headers in a mail can be in it. */
const EMAIL_ADDRESS =
    /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const EMAIL_ADDRESS_MAX = 254;

/** An email address as kept: trimmed and in lower case, so that each Modeler has one login. */
export function emailAddress(raw: string): Result<string, InvalidEmailAddress> {
    const address = raw.trim();
    if (address.length > EMAIL_ADDRESS_MAX || !EMAIL_ADDRESS.test(address)) return Err({ kind: "invalidEmailAddress" });
    return Ok(address.toLowerCase());
}

/** A login code as typed, without blanks and hyphens. What can't be one is refused here, so it costs no try. */
export function loginCode(raw: string): Result<string, CodeRefused> {
    const code = raw.replaceAll(/[\s-]/g, "");
    return new RegExp(`^[0-9]{${CODE_DIGITS}}$`).test(code) ? Ok(code) : Err({ kind: "codeRefused" });
}

export interface LoginSettings {
    /** Signs the logins, and hides codes and email addresses where the database only compares them. */
    secret: string;
    /** The mail service, as `smtp://` or `smtps://`, with its user name and password. */
    smtpUrl: string;
    /** Who the mails come from. */
    mailFrom: string;
}

export type LoginSettingsError = { kind: "loginSecretTooShort" | "noMailService" | "noSender" };

/** The settings as `.env` gives them. Without a secret, login is switched off. */
export function loginSettings(given: {
    secret?: string;
    smtpUrl?: string;
    mailFrom?: string;
}): Result<Option<LoginSettings>, LoginSettingsError> {
    const { secret, smtpUrl = "", mailFrom = "" } = given;
    if (!secret) return Ok(None);
    if (secret.length < LOGIN_SECRET_MIN) return Err({ kind: "loginSecretTooShort" });
    if (!/^smtps?:\/\/[^/]/i.test(smtpUrl) || !URL.canParse(smtpUrl)) return Err({ kind: "noMailService" });
    if (!mailFrom.includes("@")) return Err({ kind: "noSender" });
    return Ok(Some({ secret, smtpUrl, mailFrom }));
}
