// The DiagramRenderer: draws .puml source as SVG on a PlantUML server (SPEC §5.2).

import { AsyncResult, Err, Ok, type Result } from "ts-results-es";
import type { DiagramRenderer, RenderError } from "../../application/ports";

const CACHE_SIZE = 20;

export function plantumlRenderer(serverUrl: string): DiagramRenderer {
    const server = serverUrl.replace(/\/+$/, "");
    // Until drawings are stored, the page draws on each request: the same .puml is drawn once.
    const cache = new Map<string, string>();
    const failed = (message: string): Result<never, RenderError> => Err({ kind: "renderFailed", message });

    async function draw(puml: string) {
        if (!server) return failed("PLANTUML_SERVER_URL is not set (see .env.example)");
        const cached = cache.get(puml);
        if (cached) return Ok(cached);

        let response: Response;
        try {
            // POST, not GET /svg/<encoded>, so large Models don't hit URL length limits.
            response = await fetch(`${server}/svg`, {
                method: "POST",
                headers: { "Content-Type": "text/plain" },
                body: puml,
                signal: AbortSignal.timeout(30_000),
            });
        } catch (e) {
            return failed(`PlantUML server: ${e instanceof Error && e.name === "TimeoutError" ? "timeout" : e}`);
        }
        if (!response.ok) return failed(`PlantUML server: HTTP ${response.status}`);
        const svg = await response.text();

        cache.set(puml, svg);
        if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
        return Ok(svg);
    }

    return { render: (puml) => new AsyncResult<string, RenderError>(draw(puml)) };
}
