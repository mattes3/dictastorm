// For tests: Claude's streamed answers, as its HTTP API sends them.

type StreamEvent = { type: string } & Record<string, unknown>;

/** The events of an answer with one text, in the order Claude sends them. */
export function answerEvents(text: string, stopReason = "end_turn"): StreamEvent[] {
    return [
        {
            type: "message_start",
            message: {
                id: "msg_1",
                type: "message",
                role: "assistant",
                model: "claude-opus-5-6",
                content: [],
                stop_reason: null,
                stop_sequence: null,
                stop_details: null,
                usage: { input_tokens: 12, output_tokens: 1 },
            },
        },
        { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
        { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
        { type: "content_block_stop", index: 0 },
        {
            type: "message_delta",
            delta: { stop_reason: stopReason, stop_sequence: null, stop_details: null },
            usage: { output_tokens: 34 },
        },
        { type: "message_stop" },
    ];
}

/** Events in the format of server-sent events. */
export const sse = (events: StreamEvent[]) =>
    events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join("");

/** A response that streams the events and ends. */
export const streamed = (events: StreamEvent[]) =>
    new Response(sse(events), { headers: { "content-type": "text/event-stream" } });

/** A response whose connection breaks after the events. */
export function brokenOff(events: StreamEvent[]): Response {
    let sent = false;
    const body = new ReadableStream({
        pull(stream) {
            if (sent) return stream.error(new TypeError("The socket connection was closed unexpectedly"));
            sent = true;
            stream.enqueue(new TextEncoder().encode(sse(events)));
        },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/** A stand-in for Claude's HTTP API: it answers every request with the response `answer` makes, and keeps the requests' bodies. */
export function recordingFetch(answer: () => Response) {
    // biome-ignore lint/suspicious/noExplicitAny: the tests read the request as Claude would get it.
    const bodies: any[] = [];
    const fetch = async (_url: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return answer();
    };
    return { bodies, fetch: fetch as unknown as typeof globalThis.fetch };
}
