// The routes under /app/login (#149, ADR 0030). `app.tsx` mounts them only when login is switched on. Better Auth's
// own endpoints are not mounted. The email address and the code are only ever posted, so no URL has them, and no
// log line here says who logs in.

import { type Context, Hono } from "hono";
import { csrf } from "hono/csrf";
import { None, type Option } from "ts-results-es";
import type { LoginService } from "../../application/login-service";
import type { LoggedInModeler, LoginCookies } from "../../application/ports";
import { DeleteLoginPage, LoginCodePage, LoginNamePage, LoginPage, type NotMailed } from "./login";
import { textOf } from "./requests";
import { APP, loginNameUrl, ownPage } from "./urls";

export interface LoginDeps {
    service: LoginService;
    /** Where a browser reaches Dictastorm: forms from there may be posted here. */
    publicUrl: string;
}

const giveCookies = (c: Context, cookies: LoginCookies) => {
    for (const cookie of cookies) c.header("Set-Cookie", cookie, { append: true });
};

/** Who sends this request, if they are logged in. */
export type WhoIsLoggedIn = (c: Context) => Promise<Option<LoggedInModeler>>;

/**
 * Finds out who is logged in, once per request, and only when a handler asks. Every process asks the database, so a
 * login that was ended counts nowhere. Where login is switched off, nobody is logged in.
 */
export function whoIsLoggedIn(service: LoginService | undefined): WhoIsLoggedIn {
    const asked = new WeakMap<Request, Promise<Option<LoggedInModeler>>>();
    const find = async (c: Context) => {
        const cookies = c.req.header("Cookie");
        if (!service || !cookies) return None;
        const found = (await service.find(cookies)).unwrap();
        giveCookies(c, found.cookies);
        return found.modeler;
    };
    return (c) => {
        const known = asked.get(c.req.raw);
        if (known) return known;
        const finding = find(c);
        asked.set(c.req.raw, finding);
        return finding;
    };
}

/** `browserName`: the name in the browser's cookie, which a new login takes. */
export function loginRoutes(
    { service, publicUrl }: LoginDeps,
    loggedIn: WhoIsLoggedIn,
    browserName: (c: Context) => Option<string>,
) {
    const ourOrigin = new URL(publicUrl).origin;

    const notMailed = (c: Context, from: string, email: string, why: NotMailed, status: 400 | 429 | 502) =>
        c.html(LoginPage({ from, email, notMailed: why }), status);

    return (
        new Hono()
            .use(async (c, next) => {
                await next();
                // They show the email address, so browsers don't keep them.
                c.header("Cache-Control", "no-store");
            })
            // No other site can post a form here, e.g. to log a Modeler in as somebody else.
            .use(csrf({ origin: (origin, c) => origin === ourOrigin || origin === new URL(c.req.url).origin }))
            .get("/", async (c) => {
                const from = ownPage(c.req.query("from"));
                if ((await loggedIn(c)).isSome()) return c.redirect(from, 303);
                return c.html(LoginPage({ from }));
            })
            // Mails the code, and asks for it.
            .post("/", async (c) => {
                const form = await c.req.formData();
                const from = ownPage(textOf(form.get("from")));
                const given = textOf(form.get("email"));
                const mailed = await service.mailCode(given);
                if (mailed.isOk()) return c.html(LoginCodePage({ from, email: mailed.value }));
                switch (mailed.error.kind) {
                    case "invalidEmailAddress":
                        return notMailed(c, from, given, mailed.error.kind, 400);
                    case "tooManyCodes":
                        return notMailed(c, from, given, mailed.error.kind, 429);
                    case "mailNotSent":
                        return notMailed(c, from, given, mailed.error.kind, 502);
                    default:
                        return mailed.error satisfies never;
                }
            })
            .post("/code", async (c) => {
                const form = await c.req.formData();
                const from = ownPage(textOf(form.get("from")));
                const email = textOf(form.get("email"));
                const result = await service.logIn(email, textOf(form.get("code")), browserName(c));
                if (result.isErr()) {
                    switch (result.error.kind) {
                        case "invalidEmailAddress":
                            return notMailed(c, from, email, result.error.kind, 400);
                        case "codeRefused":
                            return c.html(LoginCodePage({ from, email, isRefused: true }), 401);
                        default:
                            return result.error satisfies never;
                    }
                }
                giveCookies(c, result.value.cookies);
                return c.redirect(result.value.modeler.name.isSome() ? from : loginNameUrl(from), 303);
            })
            .get("/name", async (c) => {
                const modeler = await loggedIn(c);
                if (modeler.isNone()) return c.redirect(APP, 303);
                return c.html(
                    LoginNamePage({ from: ownPage(c.req.query("from")), name: modeler.value.name.unwrapOr("") }),
                );
            })
            .post("/name", async (c) => {
                const form = await c.req.formData();
                const from = ownPage(textOf(form.get("from")));
                const modeler = await loggedIn(c);
                if (modeler.isNone()) return c.redirect(APP, 303);
                const name = textOf(form.get("modeler"));
                const renamed = await service.rename(modeler.value, name);
                if (renamed.isErr()) return c.html(LoginNamePage({ from, name, reason: renamed.error.reason }), 400);
                return c.redirect(from, 303);
            })
            .post("/logout", async (c) => {
                giveCookies(c, (await service.logOut(c.req.header("Cookie") ?? "")).unwrap());
                return c.redirect(APP, 303);
            })
            .get("/delete", async (c) => {
                const modeler = await loggedIn(c);
                if (modeler.isNone()) return c.redirect(APP, 303);
                return c.html(DeleteLoginPage({ email: modeler.value.email }));
            })
            .post("/delete", async (c) => {
                const modeler = await loggedIn(c);
                if (modeler.isSome()) {
                    (await service.erase(modeler.value)).unwrap();
                    giveCookies(c, (await service.logOut(c.req.header("Cookie") ?? "")).unwrap());
                }
                return c.redirect(APP, 303);
            })
    );
}
