// Logging in with a mailed code, and the name that belongs to the login (#149, ADR 0030).

import { type AsyncResult, Err, Ok, type Option, Some } from "ts-results-es";
import {
    type CodeRefused,
    emailAddress,
    type InvalidEmailAddress,
    loginCode,
    type TooManyCodes,
} from "../domain/login";
import { type ModelerNameError, modelerName } from "../domain/state";
import type { LoggedInModeler, LoginCookies, Logins, Mailer, MailNotSent } from "./ports";

export interface LoginService extends Pick<Logins, "find" | "logOut" | "erase"> {
    /** Mails a login code, and gives the email address it went to. */
    mailCode(email: string): AsyncResult<string, InvalidEmailAddress | TooManyCodes | MailNotSent>;
    /** Logs in with a mailed code. A login without a name yet takes the one that the browser knows. */
    logIn(
        email: string,
        code: string,
        browserName: Option<string>,
    ): AsyncResult<{ modeler: LoggedInModeler; cookies: LoginCookies }, InvalidEmailAddress | CodeRefused>;
    /** Changes the name on every device, and gives it as it is kept. Earlier Statements keep theirs. */
    rename(modeler: LoggedInModeler, name: string): AsyncResult<string, ModelerNameError>;
}

export function loginService({ logins, mailer }: { logins: Logins; mailer: Mailer }): LoginService {
    const rename = (modeler: LoggedInModeler, given: string) =>
        modelerName(given)
            .toAsyncResult()
            .andThen((name) => logins.rename(modeler.id, name).map(() => name));

    return {
        mailCode: (given) =>
            emailAddress(given)
                .toAsyncResult()
                .andThen((email) => logins.issueCode(email))
                .andThen((issued) =>
                    mailer
                        .mailLoginCode(issued.email, issued.code)
                        .map(() => issued.email)
                        .orElse((error) => logins.withdrawCode(issued).andThen(() => Err(error))),
                ),

        logIn: (givenEmail, givenCode, browserName) =>
            emailAddress(givenEmail)
                .andThen((email) => loginCode(givenCode).map((code) => ({ email, code })))
                .toAsyncResult()
                .andThen(({ email, code }) => logins.logIn(email, code))
                .andThen((loggedIn) => {
                    if (loggedIn.modeler.name.isSome() || browserName.isNone()) return Ok(loggedIn).toAsyncResult();
                    const name = browserName.value;
                    return logins
                        .rename(loggedIn.modeler.id, name)
                        .map(() => ({ ...loggedIn, modeler: { ...loggedIn.modeler, name: Some(name) } }));
                }),

        rename,
        find: logins.find,
        logOut: logins.logOut,
        erase: logins.erase,
    };
}
