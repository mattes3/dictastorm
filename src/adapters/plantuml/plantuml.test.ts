import { expect, test } from "bun:test";
import { plantumlRenderer } from "./plantuml";

test("sends the .puml as UTF-8 and says so, because a server may take another charset for granted", async () => {
    using server = Bun.serve({
        port: 0,
        fetch: async (request) => new Response(`${request.headers.get("content-type")} ${await request.text()}`),
    });
    const drawn = await plantumlRenderer(server.url.href).render("↗ Größe");
    expect(drawn.unwrap()).toBe("text/plain; charset=utf-8 ↗ Größe");
});
