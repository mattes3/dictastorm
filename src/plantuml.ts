// Renders .puml source as SVG on a PlantUML server (SPEC §5.2).

const SERVER = (process.env.PLANTUML_SERVER_URL ?? "").replace(/\/+$/, "");

export class RenderError extends Error {
    override name = "RenderError";
}

const cache = new Map<string, string>();
const CACHE_SIZE = 20;

export async function renderSvg(puml: string): Promise<string> {
    if (!SERVER) throw new RenderError("PLANTUML_SERVER_URL is not set (see .env.example)");
    const cached = cache.get(puml);
    if (cached) return cached;

    let response: Response;
    try {
        // POST, not GET /svg/<encoded>, so large Models don't hit URL length limits.
        response = await fetch(`${SERVER}/svg`, {
            method: "POST",
            headers: { "Content-Type": "text/plain" },
            body: puml,
            signal: AbortSignal.timeout(30_000),
        });
    } catch (e) {
        const reason = e instanceof Error && e.name === "TimeoutError" ? "timeout" : String(e);
        throw new RenderError(`PlantUML server: ${reason}`);
    }
    if (!response.ok) throw new RenderError(`PlantUML server: HTTP ${response.status}`);
    const svg = await response.text();

    cache.set(puml, svg);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
    return svg;
}
