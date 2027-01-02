// The pages on which a Modeler logs in, names their login and deletes it (#149). Pure, like wall.tsx. No page here
// loads Plausible: they hold the Modeler's email address, and a code is typed into one.

import { CODE_DIGITS, CODE_MINUTES } from "../../domain/login";
import { MODELER_NAME_MAX, type ModelerNameError } from "../../domain/state";
import { NAME_REFUSED } from "./page";
import { APP, deleteLoginUrl, loginCodeUrl, loginNameUrl, loginUrl } from "./urls";
import { Shell } from "./wall";

/** Whether a Modeler is logged in, or that login is switched off: then no page speaks of one. */
export type LoginState = "loggedIn" | "loggedOut" | "switchedOff";

/** Why no code was mailed. */
export type NotMailed = "invalidEmailAddress" | "tooManyCodes" | "mailNotSent";

const NOT_MAILED: Record<NotMailed, string> = {
    invalidEmailAddress: "That is no email address.",
    tooManyCodes: "Too many codes were mailed within the last hour. Use the last one you got, or try again later.",
    mailNotSent: "The mail with the code could not be sent. Please try again later.",
};

/** Asks for the email address. `from` is the page the Modeler goes back to. */
export const LoginPage = ({ from, email = "", notMailed }: { from: string; email?: string; notMailed?: NotMailed }) => (
    <Shell title="Log in – Dictastorm" fitsPhone>
        <main class="narrow">
            <h1>Log in</h1>
            <p>
                Dictastorm mails you a code. There is no password, and you need not register. Dictastorm keeps your
                email address until you delete your login, and shows it to nobody else.
            </p>
            <form method="post" action={loginUrl()}>
                <input type="hidden" name="from" value={from} />
                <label for="email">Email address</label>
                <input
                    id="email"
                    name="email"
                    type="email"
                    value={email}
                    required
                    autocomplete="email"
                    autofocus
                    aria-invalid={notMailed === "invalidEmailAddress" ? "true" : undefined}
                    aria-describedby={notMailed ? "not-mailed" : undefined}
                />
                <button type="submit">Mail me a code</button>
                {notMailed && (
                    <p id="not-mailed" class="error">
                        {NOT_MAILED[notMailed]}
                    </p>
                )}
            </form>
            <p>
                <a href={from}>Go on without logging in</a>
            </p>
        </main>
    </Shell>
);

/** Asks for the code that was mailed to `email`. */
export const LoginCodePage = ({
    from,
    email,
    isRefused = false,
}: {
    from: string;
    email: string;
    isRefused?: boolean;
}) => (
    <Shell title="Log in – Dictastorm" fitsPhone>
        <main class="narrow">
            <h1>Log in</h1>
            <p>
                We mailed a code to <strong>{email}</strong>. It works once, for {CODE_MINUTES} minutes.
            </p>
            <form method="post" action={loginCodeUrl}>
                <input type="hidden" name="from" value={from} />
                <input type="hidden" name="email" value={email} />
                <label for="code">Code</label>
                <input
                    id="code"
                    name="code"
                    required
                    inputmode="numeric"
                    autocomplete="one-time-code"
                    placeholder={`${CODE_DIGITS} digits`}
                    autofocus
                    aria-invalid={isRefused ? "true" : undefined}
                    aria-describedby={isRefused ? "code-refused" : undefined}
                />
                <button type="submit">Log in</button>
                {isRefused && (
                    <p id="code-refused" class="error">
                        This code is wrong, or it doesn't work any more. After a few wrong tries, you need a new one.
                    </p>
                )}
            </form>
            <p>
                No mail yet? The mail can take some minutes. Look into your spam folder too. If you{" "}
                <a href={loginUrl(from)}>get a new code</a>, the earlier one stops working.
            </p>
        </main>
    </Shell>
);

/** Asks for the name that belongs to the login: after the first login, or to change it. */
export const LoginNamePage = ({
    from,
    name,
    reason,
}: {
    from: string;
    name: string;
    reason?: ModelerNameError["reason"];
}) => (
    <Shell title="Your name – Dictastorm" fitsPhone>
        <main class="narrow">
            <h1>What's your name?</h1>
            <p>
                The others see it next to your Statements. It is the same on every device where you are logged in.
                Statements you dictated earlier keep the name they have.
            </p>
            <form method="post" action={loginNameUrl()}>
                <input type="hidden" name="from" value={from} />
                <label for="modeler">Your name</label>
                <input
                    id="modeler"
                    name="modeler"
                    value={name}
                    required
                    maxlength={MODELER_NAME_MAX}
                    autocomplete="nickname"
                    autofocus
                    aria-invalid={reason ? "true" : undefined}
                    aria-describedby={reason ? "name-refused" : undefined}
                />
                <button type="submit">Save</button>
                {reason && (
                    <p id="name-refused" class="error">
                        {NAME_REFUSED[reason]}
                    </p>
                )}
            </form>
        </main>
    </Shell>
);

/** Asks before the login is deleted, and says what goes and what stays. */
export const DeleteLoginPage = ({ email }: { email: string }) => (
    <Shell title="Delete my login – Dictastorm" fitsPhone>
        <main class="narrow">
            <h1>Delete your login?</h1>
            <p>
                This erases your email address <strong>{email}</strong>, the name kept with it, the list of the Rooms
                you visited, your invitations and your agents in every Room. A restricted Room lets you in again only
                with an invite link. It logs you out on every device, and can't be undone.
            </p>
            <p>
                Your Statements stay as they are, with your name, like those dictated without a login. You can log in
                again at any time, with a new login.
            </p>
            <form method="post" action={deleteLoginUrl}>
                <button type="submit">Delete my login</button>
                <a href={APP}>Keep it</a>
            </form>
        </main>
    </Shell>
);
