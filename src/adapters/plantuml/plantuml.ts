// The DiagramRenderer: draws .puml source as SVG on a PlantUML server (SPEC §5.2). It keeps no
// cache: the stored drawings are the cache (ADR 0009).

import { AsyncResult, Err, Ok, type Result } from "ts-results-es";
import type { DiagramRenderer, RenderError } from "../../application/ports";

export function plantumlRenderer(serverUrl: string): DiagramRenderer {
    const server = serverUrl.replace(/\/+$/, "");
    const failed = (message: string): Result<never, RenderError> => Err({ kind: "renderFailed", message });

    async function draw(puml: string) {
        if (!server) return failed("PLANTUML_SERVER_URL is not set (see .env.example)");

        try {
            // POST, not GET /svg/<encoded>, so large Models don't hit URL length limits.
            const response = await fetch(`${server}/svg`, {
                method: "POST",
                // Without the charset, a server may read umlauts and the ↗ of a reference as Latin-1.
                headers: { "Content-Type": "text/plain; charset=utf-8" },
                body: puml,
                signal: AbortSignal.timeout(30_000),
            });
            if (!response.ok) return failed(`PlantUML server: HTTP ${response.status}`);
            // Read here too: the timeout may strike while the body is still coming.
            return Ok(await response.text());
        } catch (e) {
            return failed(`PlantUML server: ${e instanceof Error && e.name === "TimeoutError" ? "timeout" : e}`);
        }
    }

    return { render: (puml) => new AsyncResult<string, RenderError>(draw(puml)) };
}
