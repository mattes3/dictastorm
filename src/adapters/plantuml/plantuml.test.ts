import { expect, test } from "bun:test";
import { plantumlRenderer } from "./plantuml";

test("the .puml says that it is UTF-8, so that PlantUML draws umlauts as dictated", async () => {
    const server = Bun.serve({
        port: 0,
        // PlantUML's server reads a body without a charset as Latin-1.
        async fetch(request) {
            const charset = request.headers.get("Content-Type")?.match(/charset=(.+)/)?.[1] ?? "latin1";
            return new Response(new TextDecoder(charset).decode(await request.arrayBuffer()));
        },
    });
    try {
        const svg = await plantumlRenderer(server.url.href).render('rectangle "Größe" as e1');
        expect(svg.unwrap()).toBe('rectangle "Größe" as e1');
    } finally {
        server.stop(true);
    }
});
