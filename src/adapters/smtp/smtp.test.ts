import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { smtpMailer } from "./smtp";
import { testMailService } from "./test-mail-service";

const FROM = "Dictastorm <login@example.org>";
const logged = spyOn(console, "error").mockImplementation(() => {});
let stop = async () => {};
afterEach(async () => {
    await stop();
    logged.mockClear();
});
afterAll(() => logged.mockRestore());

test("mails the code, and says how long it works, for one Modeler only", async () => {
    const service = await testMailService();
    stop = service.stop;
    const sent = await smtpMailer({ url: service.url, from: FROM }).mailLoginCode("ann@example.org", "12345678");
    expect(sent.isOk()).toBe(true);
    expect(service.mails).toHaveLength(1);
    const { from, to, data } = service.mails[0]!;
    expect({ from, to }).toEqual({ from: "login@example.org", to: ["ann@example.org"] });
    expect(data).toContain("12345678");
    expect(data).toContain("20 minutes");
    expect(data).toMatch(/^Subject: Your Dictastorm login code$/m);
    expect(data).not.toContain("http");
});

test("says that the mail was not sent when the service takes no such recipient, and logs no address or code", async () => {
    const service = await testMailService({ refuse: "550 <ann@example.org> is unknown here" });
    stop = service.stop;
    const sent = await smtpMailer({ url: service.url, from: FROM }).mailLoginCode("ann@example.org", "12345678");
    expect(sent.unwrapErr()).toEqual({ kind: "mailNotSent" });
    expect(logged.mock.calls).toEqual([["A mail with a login code could not be sent: EENVELOPE 550"]]);
});

test("says so when the mail service can't be reached", async () => {
    const service = await testMailService();
    await service.stop();
    stop = async () => {};
    const sent = await smtpMailer({ url: service.url, from: FROM }).mailLoginCode("ann@example.org", "12345678");
    expect(sent.unwrapErr()).toEqual({ kind: "mailNotSent" });
    expect(logged).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/ann@|12345678/);
});
