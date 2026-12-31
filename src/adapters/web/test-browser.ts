// For tests of the web adapter: a browser that keeps its cookies, as one device of a Modeler does.

interface App {
    request(path: string, init?: RequestInit): Response | Promise<Response>;
}

export class Browser {
    /** By name, with decoded values. */
    readonly cookies = new Map<string, string>();

    /** `mailedCode`: the login code in the last mail. */
    constructor(
        private readonly app: App,
        private readonly mailedCode: () => string,
    ) {}

    get(path: string, { htmx = false, headers = {} as Record<string, string> } = {}): Promise<Response> {
        return this.send(path, { headers: { ...headers, ...(htmx ? { "HX-Request": "true" } : {}) } });
    }

    post(
        path: string,
        form: Record<string, string>,
        { htmx = false, headers = { Origin: "http://localhost" } as Record<string, string> } = {},
    ): Promise<Response> {
        return this.send(path, {
            method: "POST",
            body: new URLSearchParams(form),
            headers: { ...headers, ...(htmx ? { "HX-Request": "true" } : {}) },
        });
    }

    /** Asks for a code and types in the one that was mailed. */
    async logIn(email: string, from = "/app"): Promise<Response> {
        const asked = await this.post("/app/login", { email, from });
        if (asked.status !== 200) throw new Error(`no code was mailed: ${asked.status}`);
        return this.post("/app/login/code", { email, code: this.mailedCode(), from });
    }

    private async send(
        path: string,
        init: { method?: string; body?: URLSearchParams; headers: Record<string, string> },
    ) {
        const cookies = [...this.cookies].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ");
        const res = await this.app.request(path, {
            ...init,
            headers: { ...init.headers, ...(cookies ? { Cookie: cookies } : {}) },
        });
        for (const given of res.headers.getSetCookie()) {
            const [pair = ""] = given.split(";");
            const name = pair.slice(0, pair.indexOf("="));
            if (/max-age=0/i.test(given)) this.cookies.delete(name);
            else this.cookies.set(name, decodeURIComponent(pair.slice(name.length + 1)));
        }
        return res;
    }
}
