// `Mailer` on SMTP (#149): mails a login code through the installation's mail service.

import { createTransport } from "nodemailer";
import { AsyncResult, Err, Ok } from "ts-results-es";
import type { Mailer } from "../../application/ports";
import { CODE_MINUTES } from "../../domain/login";

/** A Modeler waits for the answer, so a mail service that says nothing is given up soon. */
const PATIENCE = { dnsTimeout: 10_000, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000 };

const text = (code: string) => `Your code to log in to Dictastorm:

${code}

It works once, for ${CODE_MINUTES} minutes. Type it into the page where you asked for it, and tell it to nobody.

If you did not ask for it, you can ignore this mail.
`;

/** `url`: the mail service, as `smtp://` or `smtps://`. `from`: who the mails come from. */
export function smtpMailer({ url, from }: { url: string; from: string }): Mailer {
    const transport = createTransport({ url, ...PATIENCE });
    return {
        mailLoginCode: (to, code) =>
            new AsyncResult(
                transport
                    .sendMail({
                        from,
                        to: { name: "", address: to },
                        subject: "Your Dictastorm login code",
                        text: text(code),
                    })
                    .then(
                        () => Ok.EMPTY,
                        (thrown: unknown) => {
                            console.error(`A mail with a login code could not be sent: ${reasonOf(thrown)}`);
                            return Err({ kind: "mailNotSent" as const });
                        },
                    ),
            ),
    };
}

/** Only codes: what a mail service says often quotes the email address. */
function reasonOf(thrown: unknown): string {
    const { code, responseCode } = (thrown ?? {}) as { code?: unknown; responseCode?: unknown };
    return [code, responseCode].filter((c) => c !== undefined).join(" ") || "no reason given";
}
