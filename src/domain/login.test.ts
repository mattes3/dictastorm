import { describe, expect, test } from "bun:test";
import { None } from "ts-results-es";
import {
    CODES_PER_ADDRESS,
    CODES_PER_INSTALLATION,
    emailAddress,
    loginCode,
    loginSettings,
    mayMailCode,
} from "./login";

describe("an email address", () => {
    test("is trimmed and in lower case, so that a Modeler has one login however they type it", () => {
        expect(emailAddress("  Ann.Lee+rooms@Example.ORG ").unwrap()).toBe("ann.lee+rooms@example.org");
    });

    test.each([
        "",
        "ann",
        "ann@",
        "@example.org",
        "ann@example",
        "ann@@example.org",
        "ann lee@example.org",
        "ann@example.org, ben@example.org",
        "Ann <ann@example.org>",
        "ann@example.org\r\nBcc: ben@example.org",
        "ann\u212A@example.org",
        `${"a".repeat(65)}@example.org`,
        `ann@${"a.".repeat(130)}org`,
    ])("is refused when it is none, or more than one: %j", (given) => {
        expect(emailAddress(given).unwrapErr()).toEqual({ kind: "invalidEmailAddress" });
    });
});

describe("a login code", () => {
    test("may be typed with blanks and hyphens", () => {
        expect(loginCode(" 1234 56-78 ").unwrap()).toBe("12345678");
    });

    test.each(["", "1234567", "123456789", "1234567a", "１２３４５６７８"])("has eight digits, unlike %j", (given) => {
        expect(loginCode(given).unwrapErr()).toEqual({ kind: "codeRefused" });
    });
});

test("one more code is mailed until the address or the installation has had its share", () => {
    const may = (toAddress: number, inAll: number) => mayMailCode({ toAddress, inAll }).isOk();
    const [address, installation] = [CODES_PER_ADDRESS, CODES_PER_INSTALLATION];
    expect([may(0, 0), may(address - 1, installation - 1)]).toEqual([true, true]);
    expect([may(address, address), may(0, installation)]).toEqual([false, false]);
    expect(mayMailCode({ toAddress: address, inAll: address }).unwrapErr()).toEqual({ kind: "tooManyCodes" });
});

describe("the settings of the login", () => {
    const SECRET = "correct-horse-battery-staple-0002";
    const SMTP = "smtps://ann:pw@mail.example.org";
    const FROM = "Dictastorm <login@example.org>";

    test("without a secret, login is switched off, whatever else is set", () => {
        expect(loginSettings({}).unwrap()).toEqual(None);
        expect(loginSettings({ secret: "", smtpUrl: SMTP, mailFrom: FROM }).unwrap()).toEqual(None);
    });

    test("with a secret and a mail service, login is switched on", () => {
        expect(loginSettings({ secret: SECRET, smtpUrl: SMTP, mailFrom: FROM }).unwrap().unwrap()).toEqual({
            secret: SECRET,
            smtpUrl: SMTP,
            mailFrom: FROM,
        });
    });

    test.each([
        [{ secret: "short", smtpUrl: SMTP, mailFrom: FROM }, "loginSecretTooShort"],
        [{ secret: SECRET, mailFrom: FROM }, "noMailService"],
        [{ secret: SECRET, smtpUrl: "mail.example.org", mailFrom: FROM }, "noMailService"],
        [{ secret: SECRET, smtpUrl: "https://mail.example.org", mailFrom: FROM }, "noMailService"],
        [{ secret: SECRET, smtpUrl: SMTP }, "noSender"],
        [{ secret: SECRET, smtpUrl: SMTP, mailFrom: "Dictastorm" }, "noSender"],
    ])("switched on, but incomplete: %j", (given, kind) => {
        expect(loginSettings(given).unwrapErr().kind).toBe(kind as never);
    });
});
