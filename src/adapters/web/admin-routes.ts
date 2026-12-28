// The routes under /app/admin (#113, ADR 0020). `app.tsx` mounts them only when `ADMIN_SECRET` is set.
// Everything but the login page needs a valid login. A log line here never holds the secret, what was
// typed instead of it, or a Room's ID.

import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AdminService } from "../../application/admin-service";
import { isLoggedIn, isSecret, LOGIN_HOURS, newLogin } from "../../domain/admin-login";
import type { ActivityOrder } from "../../domain/room-overview";
import { AdminErrorPage, AdminFailedAndStuckPage, AdminLoginPage, AdminRoomPage, AdminRoomsPage } from "./admin";
import { notFound, number, textOf } from "./requests";
import { adminLoginUrl, adminUrl } from "./urls";

export interface AdminDeps {
    service: AdminService;
    /** The secret from `ADMIN_SECRET`. */
    secret: string;
    /** Whether browsers reach Dictastorm over HTTPS: then they send the login over nothing else. */
    isHttps: boolean;
    /** The time a login is made or checked at. */
    now?: () => Date;
}

const LOGIN_COOKIE = "admin";

/** `broken`: what a page says when Dictastorm can't reach its database. */
export function adminRoutes({ service, secret, isHttps, now = () => new Date() }: AdminDeps, broken: string) {
    // Strict: no other site can send a request as the Admin.
    const cookie = { path: adminUrl, httpOnly: true, sameSite: "Strict", secure: isHttps } as const;

    const refuse = (c: Context, { isRefused = false } = {}) => c.html(AdminLoginPage({ isRefused }), 401);

    return (
        new Hono()
            .use(async (c, next) => {
                await next();
                // After Log out, the browser's Back button shows nothing.
                c.header("Cache-Control", "no-store");
            })
            .get("/login", (c) => c.html(AdminLoginPage({})))
            .post("/login", async (c) => {
                if (!isSecret(secret, textOf((await c.req.formData()).get("secret")))) {
                    console.warn("An Admin login failed: wrong secret");
                    return refuse(c, { isRefused: true });
                }
                setCookie(c, LOGIN_COOKIE, newLogin(secret, now()), { ...cookie, maxAge: LOGIN_HOURS * 60 * 60 });
                console.log("The Admin logged in");
                return c.redirect(adminUrl, 303);
            })
            // Every route below needs a login, and so does an unknown URL. Keep new routes below this line.
            .use(async (c, next) => {
                if (!isLoggedIn(secret, getCookie(c, LOGIN_COOKIE) ?? "", now())) return refuse(c);
                await next();
            })
            .post("/logout", (c) => {
                deleteCookie(c, LOGIN_COOKIE, cookie);
                return c.redirect(adminLoginUrl, 303);
            })
            .get("/", async (c) => {
                const order: ActivityOrder = c.req.query("order") === "newest" ? "newest" : "longestWithout";
                const search = c.req.query("search")?.trim() ?? "";
                const rooms = (await service.rooms({ order, search })).unwrap();
                const failedAndStuck = (await service.failedAndStuck(now())).unwrap();
                return c.html(AdminRoomsPage({ rooms, order, search, failedAndStuck }));
            })
            .get("/failed-and-stuck", async (c) => {
                const failedAndStuck = (await service.failedAndStuck(now())).unwrap();
                return c.html(AdminFailedAndStuckPage({ failedAndStuck }));
            })
            .get("/rooms/:number", async (c) => {
                const found = await service.room(number(c.req.param("number")) ?? 0);
                if (found.isOk()) return c.html(AdminRoomPage(found.value));
                switch (found.error.kind) {
                    case "notFound":
                        return notFound(c);
                    default:
                        return found.error.kind satisfies never;
                }
            })
            .all("*", (c) => (c.req.path === `${adminUrl}/` ? c.redirect(adminUrl, 302) : notFound(c)))
            .onError((err, c) => {
                console.error(`${c.req.method} ${c.req.path} failed:`, err);
                return c.html(AdminErrorPage({ message: broken }), 500);
            })
    );
}
