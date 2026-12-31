import { describe, expect, test } from "bun:test";
import { AsyncResult, Err, None, Some } from "ts-results-es";
import { CODES_PER_ADDRESS } from "../domain/login";
import { fakeLogins, fakeMailer } from "./fakes";
import { loginService } from "./login-service";

function setUp() {
    const logins = fakeLogins();
    const mailer = fakeMailer();
    const service = loginService({ logins: logins.logins, mailer: mailer.mailer });
    /** Logs in with the code that was mailed. */
    async function logIn(email: string, browserName = None as Parameters<typeof service.logIn>[2]) {
        (await service.mailCode(email)).unwrap();
        return (await service.logIn(email, mailer.lastCode(), browserName)).unwrap();
    }
    return { logins, mailer, service, logIn };
}

describe("mailing a login code", () => {
    test("mails it to the address as it is kept", async () => {
        const { service, mailer } = setUp();
        expect((await service.mailCode(" Ann@Example.org ")).unwrap()).toBe("ann@example.org");
        expect(mailer.mails).toEqual([{ to: "ann@example.org", code: mailer.lastCode() }]);
    });

    test("mails nothing to what is no email address", async () => {
        const { service, mailer } = setUp();
        expect((await service.mailCode("ann")).unwrapErr()).toEqual({ kind: "invalidEmailAddress" });
        expect(mailer.mails).toEqual([]);
    });

    test("says when the mail can't be sent, and then the code is worth nothing and doesn't count", async () => {
        const { service, mailer } = setUp();
        mailer.breakDown();
        for (let i = 0; i <= CODES_PER_ADDRESS; i++) {
            expect((await service.mailCode("ann@example.org")).unwrapErr()).toEqual({ kind: "mailNotSent" });
        }
        const refused = await service.logIn("ann@example.org", mailer.lastCode(), None);
        expect(refused.unwrapErr()).toEqual({ kind: "codeRefused" });
    });

    test("leaves the code of another request valid when only its own mail can't be sent", async () => {
        const { logins, mailer } = setUp();

        const later = loginService({ logins: logins.logins, mailer: mailer.mailer });
        const first = loginService({
            logins: logins.logins,
            mailer: {
                mailLoginCode: () =>
                    new AsyncResult(
                        later.mailCode("ann@example.org").promise.then(() => {
                            return Err({ kind: "mailNotSent" as const });
                        }),
                    ),
            },
        });
        expect((await first.mailCode("ann@example.org")).isErr()).toBe(true);
        expect((await later.logIn("ann@example.org", mailer.lastCode(), None)).isOk()).toBe(true);
    });

    test("mails no more than the limit", async () => {
        const { service, mailer } = setUp();
        for (let i = 0; i < CODES_PER_ADDRESS; i++) (await service.mailCode("ann@example.org")).unwrap();
        expect((await service.mailCode("ann@example.org")).unwrapErr()).toEqual({ kind: "tooManyCodes" });
        expect(mailer.mails).toHaveLength(CODES_PER_ADDRESS);
    });
});

describe("the name of a login", () => {
    test("is the browser's at the first login", async () => {
        const { logIn } = setUp();
        expect((await logIn("ann@example.org", Some("Ann"))).modeler.name).toEqual(Some("Ann"));
    });

    test("is none when the browser has none, until the Modeler gives one", async () => {
        const { logIn, service } = setUp();
        const { modeler, cookies } = await logIn("ann@example.org");
        expect(modeler.name).toEqual(None);
        expect((await service.rename(modeler, " Ann ")).unwrap()).toBe("Ann");
        expect((await service.find(cookies.join("; "))).unwrap().modeler.unwrap().name).toEqual(Some("Ann"));
    });

    test("stays as it is at a later login, whatever the browser's is", async () => {
        const { logIn } = setUp();
        await logIn("ann@example.org", Some("Ann"));
        expect((await logIn("ann@example.org", Some("Ben"))).modeler.name).toEqual(Some("Ann"));
    });

    test("follows the rule for a Modeler's name", async () => {
        const { logIn, service } = setUp();
        const { modeler } = await logIn("ann@example.org");
        expect((await service.rename(modeler, " ")).unwrapErr()).toEqual({
            kind: "invalidModelerName",
            reason: "empty",
        });
    });
});
