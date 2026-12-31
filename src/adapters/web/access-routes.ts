// The routes that say who may enter a Room (#151, ADR 0031): its invite link, and from the Room dialog, a new one,
// restricting the Room, lifting that and removing an invited Modeler. The check that lets only them into a restricted
// Room is the middleware `onlyWhoMayEnter` in `app.tsx`, which comes before every URL below a Room's.

import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { type AsyncResult, Err, type Option } from "ts-results-es";
import type { NotOpen } from "../../application/open-room";
import type { RoomService } from "../../application/room-service";
import {
    isInviteSecret,
    NOT_LOGGED_IN,
    type NotLoggedIn,
    type NotRemoved,
    type RoomRestricted,
} from "../../domain/invitations";
import { FIRST_WALL } from "../../domain/room";
import { notFound, number, postedFromHere } from "./requests";
import type { AccessNotChanged } from "./room-dialog";
import { openInviteUrl, wallUrl } from "./urls";
import { ClosedRoomPage, LogInToEnterPage, NoInviteLinkPage, RestrictedRoomPage } from "./wall";

/** Why somebody doesn't get into a Room. */
export type Refused = NotOpen | RoomRestricted;

/** `id`: that of the Room. */
export type RoomEnv = { Variables: { id: string } };

/** The ID of the Login that a request comes with. */
type LoginOf = (c: Context) => Promise<Option<string>>;

/**
 * The cookie that keeps the secret of an invite link while a Modeler logs in: no other URL than the link itself has it,
 * and browsers send the cookie nowhere else.
 */
const INVITE_COOKIE = "invite";
const INVITE_COOKIE_MAX_AGE = 60 * 60;

/** The routes below `openInviteUrl`. */
export function inviteRoutes({
    rooms,
    isLoginOn,
    loginOf,
    publicUrl,
    now,
}: {
    rooms: Pick<RoomService, "openInviteLink">;
    isLoginOn: boolean;
    loginOf: LoginOf;
    publicUrl: string;
    now: () => Date;
}) {
    /**
     * Opens an invite link: into the Room, or first to the login if the Room is restricted. The secret then waits in a
     * cookie, and the way back leads to `openInviteUrl`.
     */
    async function openInviteLink(c: Context, secret: string) {
        if (!isInviteSecret(secret)) return c.html(NoInviteLinkPage(), 404);
        const cookie = { path: openInviteUrl, httpOnly: true, sameSite: "Lax" } as const;
        const opened = await rooms.openInviteLink(secret, await loginOf(c));
        if (opened.isErr() && opened.error.kind === "roomRestricted" && isLoginOn) {
            const secure = publicUrl.startsWith("https:");
            setCookie(c, INVITE_COOKIE, secret, { ...cookie, secure, maxAge: INVITE_COOKIE_MAX_AGE });
            return c.html(LogInToEnterPage(), 401);
        }
        if (getCookie(c, INVITE_COOKIE) !== undefined) deleteCookie(c, INVITE_COOKIE, cookie);
        if (opened.isOk()) return c.redirect(wallUrl({ room: opened.value, wall: FIRST_WALL }), 303);
        switch (opened.error.kind) {
            case "noInviteLink":
                return c.html(NoInviteLinkPage(), 404);
            case "roomClosed":
                return c.html(ClosedRoomPage({ closedAt: opened.error.closedAt, now: now() }), 403);
            case "roomRestricted":
                return c.html(RestrictedRoomPage({ login: "switchedOff" }), 403);
            default:
                return opened.error satisfies never;
        }
    }

    return (
        new Hono()
            // An invite link gets into no Referer, no cache and no analytics.
            .use(async (c, next) => {
                await next();
                c.header("Referrer-Policy", "no-referrer");
                c.header("Cache-Control", "no-store");
            })
            .get("/", (c) => openInviteLink(c, getCookie(c, INVITE_COOKIE) ?? ""))
            .get("/:secret", (c) => openInviteLink(c, c.req.param("secret")))
    );
}

/** What the Room dialog says about a change of who may enter. */
interface Saying {
    accessNotChanged?: AccessNotChanged;
    isInviteLinkNew?: boolean;
}

/**
 * The routes below a Room's URL that change who may enter it. `answer` is the Room dialog's body, saying why if nothing
 * was changed or that the invite link is a new one, and `notOpen` tells whoever doesn't get into the Room.
 */
export function accessRoutes({
    rooms,
    isLoginOn,
    loginOf,
    publicUrl,
    answer,
    notOpen,
}: {
    rooms: Pick<RoomService, "newInviteLink" | "restrict" | "liftRestriction" | "removeInvited">;
    isLoginOn: boolean;
    loginOf: LoginOf;
    publicUrl: string;
    answer: (c: Context, id: string, saying?: Saying) => Promise<Response>;
    notOpen: (c: Context, error: Refused) => Promise<Response>;
}) {
    type Change = AsyncResult<Saying, Refused | NotLoggedIn | NotRemoved>;

    async function answerChanged(c: Context<RoomEnv>, change: Change) {
        const { id } = c.var;
        const result = await change;
        if (result.isOk()) return answer(c, id, result.value);
        switch (result.error.kind) {
            case "notFound":
            case "roomClosed":
            case "roomRestricted":
                return notOpen(c, result.error);
            case "notLoggedIn":
                return answer(c, id, { accessNotChanged: "notLoggedIn" });
            case "notRemoved":
                return answer(c, id, { accessNotChanged: result.error.reason });
            default:
                return result.error satisfies never;
        }
    }

    /** Changes who may enter as a logged-in Modeler. Where login is switched off, there is nothing to change. */
    async function asLoggedIn(c: Context<RoomEnv>, change: (login: string) => Change) {
        if (!isLoginOn) return notFound(c);
        const login = await loginOf(c);
        return answerChanged(c, login.isSome() ? change(login.value) : Err(NOT_LOGGED_IN).toAsyncResult());
    }

    // At each route and not before all of them: mounted at the Room's URL, that would come before its other routes too.
    const fromHere = postedFromHere(publicUrl);

    return new Hono<RoomEnv>()
        .post("/invite-link", fromHere, async (c) =>
            answerChanged(
                c,
                rooms.newInviteLink(c.var.id, await loginOf(c)).map(() => ({ isInviteLinkNew: true })),
            ),
        )
        .post("/restrict", fromHere, (c) => asLoggedIn(c, (login) => rooms.restrict(c.var.id, login)))
        .post("/lift-restriction", fromHere, (c) =>
            asLoggedIn(c, (login) => rooms.liftRestriction(c.var.id, login).map(() => ({}))),
        )
        .post("/invited/:invited/remove", fromHere, (c) =>
            asLoggedIn(c, (login) =>
                rooms.removeInvited(c.var.id, login, number(c.req.param("invited")) ?? 0).map(() => ({})),
            ),
        );
}
