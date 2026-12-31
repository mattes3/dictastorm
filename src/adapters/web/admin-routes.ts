// The routes under /app/admin (#113, ADR 0020). `app.tsx` mounts them only when `ADMIN_SECRET` is set.
// Everything but the login page needs a valid login. A log line here never holds the secret, what was
// typed instead of it, or a Room's ID.

import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AdminService } from "../../application/admin-service";
import { isLoggedIn, isSecret, LOGIN_HOURS, newLogin } from "../../domain/admin-login";
import type { OnItsWall, WrongTitle } from "../../domain/erasing-models";
import type { NotFound } from "../../domain/repositories";
import { ERASED_AFTER_DAYS, type NotErasable } from "../../domain/room";
import type { ActivityOrder } from "../../domain/room-overview";
import { forLog } from "../for-log";
import {
    AdminCloseRoomPage,
    AdminEraseModelPage,
    AdminEraseRoomPage,
    AdminErrorPage,
    AdminFailedAndStuckPage,
    AdminLiftRestrictionPage,
    AdminLoginPage,
    AdminRemoveApiKeyPage,
    AdminRoomPage,
    AdminRoomsPage,
} from "./admin";
import { notFound, number, routeOf, textOf } from "./requests";
import { adminLoginUrl, adminRoomUrl, adminUrl } from "./urls";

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

/** The Room's and the Model's number in the URL. No Room and no Model has the number 0. */
const modelIn = (c: Context): [room: number, model: number] => [
    number(c.req.param("number")) ?? 0,
    number(c.req.param("model")) ?? 0,
];

/** The Room's number in the URL. */
const roomIn = (c: Context): number => modelIn(c)[0];

/** `broken`: what a page says when Dictastorm can't reach its database. */
export function adminRoutes({ service, secret, isHttps, now = () => new Date() }: AdminDeps, broken: string) {
    // Strict: no other site can send a request as the Admin.
    const cookie = { path: adminUrl, httpOnly: true, sameSite: "Strict", secure: isHttps } as const;

    const refuse = (c: Context, { isRefused = false } = {}) => c.html(AdminLoginPage({ isRefused }), 401);

    /** Says why something can't be done now. */
    const refused = (c: Context, message: string) => c.html(AdminErrorPage({ message }), 409);

    /** The page that asks for the Model's Title, or why the Model can't be erased. */
    async function askToEraseModel(c: Context, isWrongTitle = false): Promise<Response> {
        const asked = await service.modelToErase(...modelIn(c));
        if (asked.isErr()) return notErased(c, asked.error);
        return c.html(AdminEraseModelPage({ ...asked.value, isWrongTitle }), isWrongTitle ? 422 : 200);
    }

    /** The page that asks for the Room's name, or why the Room can't be erased. */
    async function askToEraseRoom(c: Context, isWrongName = false): Promise<Response> {
        const found = await service.room(roomIn(c));
        if (found.isErr()) return notErased(c, found.error);
        const { room } = found.value;
        if (!room.closedAt) return notErased(c, { kind: "roomNotClosed" });
        return c.html(AdminEraseRoomPage({ room, isWrongName }), isWrongName ? 422 : 200);
    }

    /** Says why a Model or a Room was not erased, or asks again when something else was typed. */
    function notErased(
        c: Context,
        error: NotFound | OnItsWall | WrongTitle | NotErasable,
    ): Response | Promise<Response> {
        switch (error.kind) {
            case "notFound":
                return notFound(c);
            case "onItsWall":
                return refused(c, "This Model hangs on its Wall. Only one that is taken off can be erased.");
            case "roomNotClosed":
                return refused(c, "This Room is open. Only a closed one can be erased.");
            case "wrongTitle":
                return askToEraseModel(c, true);
            case "wrongName":
                return askToEraseRoom(c, true);
            default:
                return error satisfies never;
        }
    }

    const noApiKeyInClosedRoom = (c: Context) => refused(c, "This Room is closed, so it has no API Key.");

    const tooLateToReopen = (c: Context) =>
        refused(c, `This Room was closed for ${ERASED_AFTER_DAYS} days, so it can't be reopened any more.`);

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
                return c.html(AdminRoomsPage({ rooms, order, search, failedAndStuck, now: now() }));
            })
            .get("/failed-and-stuck", async (c) => {
                const failedAndStuck = (await service.failedAndStuck(now())).unwrap();
                return c.html(AdminFailedAndStuckPage({ failedAndStuck }));
            })
            .get("/rooms/:number", async (c) => {
                const found = await service.room(roomIn(c));
                if (found.isOk()) return c.html(AdminRoomPage({ ...found.value, now: now() }));
                switch (found.error.kind) {
                    case "notFound":
                        return notFound(c);
                    default:
                        return found.error.kind satisfies never;
                }
            })
            .get("/rooms/:number/models/:model/erase", (c) => askToEraseModel(c))
            .post("/rooms/:number/models/:model/erase", async (c) => {
                const [room, model] = modelIn(c);
                const erased = await service.eraseModel(room, model, textOf((await c.req.formData()).get("title")));
                if (erased.isErr()) return notErased(c, erased.error);
                console.log(`The Admin erased Model ${model} of Room ${room}`);
                return c.redirect(adminRoomUrl(room), 303);
            })
            .get("/rooms/:number/api-key/remove", async (c) => {
                const found = await service.room(roomIn(c));
                if (found.isErr()) return notFound(c);
                const { room } = found.value;
                return room.closedAt ? noApiKeyInClosedRoom(c) : c.html(AdminRemoveApiKeyPage({ room }));
            })
            .post("/rooms/:number/api-key/remove", async (c) => {
                const room = roomIn(c);
                const removed = await service.removeApiKey(room);
                if (removed.isErr()) return removed.error.kind === "roomClosed" ? noApiKeyInClosedRoom(c) : notFound(c);
                console.log(`The Admin removed the API Key of Room ${room}`);
                return c.redirect(adminRoomUrl(room), 303);
            })
            .get("/rooms/:number/lift-restriction", async (c) => {
                const found = await service.room(roomIn(c));
                if (found.isErr()) return notFound(c);
                const { room } = found.value;
                return room.restricted
                    ? c.html(AdminLiftRestrictionPage({ room }))
                    : c.redirect(adminRoomUrl(room.number), 303);
            })
            .post("/rooms/:number/lift-restriction", async (c) => {
                const room = roomIn(c);
                const lifted = await service.liftRestriction(room);
                if (lifted.isErr()) return notFound(c);
                console.log(`The Admin lifted the restriction of Room ${room}`);
                return c.redirect(adminRoomUrl(room), 303);
            })
            .get("/rooms/:number/close", async (c) => {
                const found = await service.room(roomIn(c));
                if (found.isErr()) return notFound(c);
                const { room } = found.value;
                return room.closedAt
                    ? c.redirect(adminRoomUrl(room.number), 303)
                    : c.html(AdminCloseRoomPage({ room }));
            })
            .post("/rooms/:number/close", async (c) => {
                const room = roomIn(c);
                const closed = await service.closeRoom(room, now());
                if (closed.isErr()) return notFound(c);
                if (closed.value) console.log(`The Admin closed Room ${room}`);
                return c.redirect(adminRoomUrl(room), 303);
            })
            .post("/rooms/:number/reopen", async (c) => {
                const room = roomIn(c);
                const reopened = await service.reopenRoom(room, now());
                if (reopened.isErr())
                    return reopened.error.kind === "tooLateToReopen" ? tooLateToReopen(c) : notFound(c);
                if (reopened.value) console.log(`The Admin reopened Room ${room}`);
                return c.redirect(adminRoomUrl(room), 303);
            })
            .get("/rooms/:number/erase", (c) => askToEraseRoom(c))
            .post("/rooms/:number/erase", async (c) => {
                const room = roomIn(c);
                const erased = await service.eraseRoom(room, textOf((await c.req.formData()).get("name")));
                if (erased.isErr()) return notErased(c, erased.error);
                console.log(`The Admin erased Room ${room}`);
                return c.redirect(adminUrl, 303);
            })
            .all("*", (c) => (c.req.path === `${adminUrl}/` ? c.redirect(adminUrl, 302) : notFound(c)))
            .onError((err, c) => {
                console.error(`${routeOf(c)} failed:`, forLog(err));
                return c.html(AdminErrorPage({ message: broken }), 500);
            })
    );
}
