// For tests: a small mail service on a random port of this computer. It keeps the mails, so none is ever sent.

import { createServer, type Socket } from "node:net";

export interface TestMail {
    from: string;
    to: string[];
    /** The headers and the text, as they came. */
    data: string;
}

/** `refuse`: the answer to each recipient, for a mail service that takes none. */
export async function testMailService({ refuse }: { refuse?: string } = {}) {
    const mails: TestMail[] = [];
    const sockets = new Set<Socket>();
    const server = createServer((socket) => {
        sockets.add(socket);
        socket.on("close", () => sockets.delete(socket));
        socket.on("error", () => {});
        const say = (line: string) => socket.write(`${line}\r\n`);
        let mail: TestMail = { from: "", to: [], data: "" };
        let isData = false;
        let rest = "";
        say("220 test");
        socket.on("data", (chunk) => {
            const lines = (rest + chunk.toString()).split("\r\n");
            rest = lines.pop() ?? "";
            for (const line of lines) {
                if (isData && line !== ".") mail.data += `${line}\n`;
                else if (isData) {
                    isData = false;
                    mails.push(mail);
                    mail = { from: "", to: [], data: "" };
                    say("250 kept");
                } else if (/^MAIL FROM/i.test(line)) {
                    mail.from = line.match(/<(.*?)>/)?.[1] ?? "";
                    say("250 ok");
                } else if (/^RCPT TO/i.test(line)) {
                    mail.to.push(line.match(/<(.*?)>/)?.[1] ?? "");
                    say(refuse ?? "250 ok");
                } else if (/^DATA/i.test(line)) {
                    isData = true;
                    say("354 go on");
                } else if (/^QUIT/i.test(line)) {
                    say("221 bye");
                    socket.end();
                } else say("250 ok");
            }
        });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    return {
        url: `smtp://127.0.0.1:${port}`,
        mails,
        stop: () =>
            new Promise<void>((resolve) => {
                server.close(() => resolve());
                for (const socket of sockets) socket.destroy();
            }),
    };
}
