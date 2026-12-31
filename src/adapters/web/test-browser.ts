// For tests of the web adapter: a browser that keeps its cookies, as one device of a Modeler does.

interface App {
    request(path: string, init?: RequestInit): Response | Promise<Response>;
}

interface Options {
    htmx?: boolean;
    headers?: Record<string, string>;
}

export type TestBrowser = ReturnType<typeof testBrowser>;

/** `mailedCode`: the login code in the last mail. */
export function testBrowser(app: App, mailedCode: () => string) {
    /** By name, with decoded values. */
    const cookies = new Map<string, string>();

    async function send(path: string, init: { method?: string; body?: URLSearchParams }, { htmx, headers }: Options) {
        const sent = [...cookies].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ");
        const res = await app.request(path, {
            ...init,
            headers: { ...headers, ...(htmx ? { "HX-Request": "true" } : {}), ...(sent ? { Cookie: sent } : {}) },
        });
        for (const given of res.headers.getSetCookie()) {
            const [pair = ""] = given.split(";");
            const name = pair.slice(0, pair.indexOf("="));
            if (/max-age=0/i.test(given)) cookies.delete(name);
            else cookies.set(name, decodeURIComponent(pair.slice(name.length + 1)));
        }
        return res;
    }

    const get = (path: string, options: Options = {}) => send(path, {}, options);

    const post = (path: string, form: Record<string, string>, options: Options = {}) =>
        send(
            path,
            { method: "POST", body: new URLSearchParams(form) },
            { headers: { Origin: "http://localhost" }, ...options },
        );

    /** Asks for a code and types in the one that was mailed. */
    async function logIn(email: string, from = "/app") {
        const asked = await post("/app/login", { email, from });
        if (asked.status !== 200) throw new Error(`no code was mailed: ${asked.status}`);
        return post("/app/login/code", { email, code: mailedCode(), from });
    }

    return { cookies, get, post, logIn };
}
