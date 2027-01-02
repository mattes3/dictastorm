// The URLs of Rooms, Walls and Models, built in one place for the pages and the routes. Names are
// never part of a URL, so renaming a Room or a Wall leaves every link working.

import type { BoundedContextRef, ModelRef, ModuleRef, WallRef } from "../../domain/repositories";
import type { ActivityOrder } from "../../domain/room-overview";

/**
 * Where all of Dictastorm lives on its server, so that a reverse proxy can send one prefix to it
 * and the rest of the site elsewhere (#56). Fixed: it is not a setting.
 */
export const APP = "/app";

/** One of the scripts the pages load. */
export const scriptUrl = (file: "htmx.min.js" | "page.js" | "wall.js" | "room.js" | "bounded-contexts.js") =>
    `${APP}/${file}`;

/** Starting a Room posts here. */
export const roomsUrl = `${APP}/rooms`;

/** A Room's link: whoever has it may enter, unless the Room is restricted. The invite link is another one. */
export const roomUrl = (room: string) => `${roomsUrl}/${room}`;

/**
 * Where a browser reaches the server: `PUBLIC_URL`, when the server sits behind another address,
 * or else localhost on the server's port.
 */
export const publicUrl = (given: string | undefined, port: number) => given || `http://localhost:${port}`;

/** A Room's full link, for the server log. */
export const roomLink = (base: string, room: string) => new URL(roomUrl(room), base).href;

/** The Room dialog's body, fetched fresh when the dialog opens. */
export const roomDialogUrl = (room: string) => `${roomUrl(room)}/dialog`;

/** Renames a Room. */
export const roomNameUrl = (room: string) => `${roomUrl(room)}/name`;

/**
 * The page that opens an invite link whose secret the browser keeps in a cookie, so that no URL has it on the way
 * through the login (#151).
 */
export const openInviteUrl = `${APP}/invite`;

/** An invite link. It has a secret of its own and doesn't give away the Room's ID. */
export const inviteUrl = (secret: string) => `${openInviteUrl}/${secret}`;

/** Replaces a Room's invite link. */
export const newInviteLinkUrl = (room: string) => `${roomUrl(room)}/invite-link`;

/** A Room's read-only link. It has a secret of its own, which stays in every URL below it, so that no reader gets the Room's ID. */
export const readOnlyUrl = (secret: string) => `${APP}/read/${secret}`;

/** Creates a Room's read-only link. */
export const createReadOnlyLinkUrl = (room: string) => `${roomUrl(room)}/read-only-link`;

/** Replaces a Room's read-only link. */
export const replaceReadOnlyLinkUrl = (room: string) => `${createReadOnlyLinkUrl(room)}/replace`;

/** Removes a Room's read-only link. */
export const removeReadOnlyLinkUrl = (room: string) => `${createReadOnlyLinkUrl(room)}/remove`;

/** The way by which a page got into its Room: every URL on the page that reads something is below `url`. */
export type WayIn = {
    /** The Room's own URL, or its read-only link. */
    url: string;
} & (
    | { isReadOnly: false }
    /** By the read-only link with this secret. Then the page has nothing that changes the Room, and not the Room's ID. */
    | { isReadOnly: true; secret: string }
);

export const wayByRoom = (room: string): WayIn => ({ url: roomUrl(room), isReadOnly: false });

export const wayByReadOnlyLink = (secret: string): WayIn => ({ url: readOnlyUrl(secret), isReadOnly: true, secret });

/** A Wall's page, by this way into its Room. */
export const wallBy = (way: WayIn, wall: number) => `${way.url}/walls/${wall}`;

/** The Models on a Wall, by this way into its Room. */
export const modelsOnWallBy = (way: WayIn, wall: number) => `${wallBy(way, wall)}/models`;

/** A Model's page, by this way into its Room. */
export const modelBy = (way: WayIn, model: number) => `${way.url}/models/${model}`;

/** Restricts a Room to invited Modelers. */
export const restrictUrl = (room: string) => `${roomUrl(room)}/restrict`;

/** Lifts a Room's restriction. */
export const liftRestrictionUrl = (room: string) => `${roomUrl(room)}/lift-restriction`;

/** Removes the invited Modeler with this number from a restricted Room. */
export const removeInvitedUrl = (room: string, invited: number) => `${roomUrl(room)}/invited/${invited}/remove`;

/** Sets a Room's API Key. */
export const apiKeyUrl = (room: string) => `${roomUrl(room)}/api-key`;

/** Removes a Room's API Key. */
export const apiKeyRemoveUrl = (room: string) => `${apiKeyUrl(room)}/remove`;

/** A Room's Walls: adding a Wall posts here. */
export const wallsUrl = (room: string) => `${roomUrl(room)}/walls`;

/** A Wall's page. */
export const wallUrl = (ref: WallRef) => wallBy(wayByRoom(ref.room), ref.wall);

/** Renames a Wall. */
export const wallNameUrl = (ref: WallRef) => `${wallUrl(ref)}/name`;

/** The Models on a Wall: the Wall polls them here, and New posts here to hang a new one. */
export const modelsOnWallUrl = (ref: WallRef) => modelsOnWallBy(wayByRoom(ref.room), ref.wall);

/** A Wall's order: the order select posts here. */
export const wallOrderUrl = (ref: WallRef) => `${wallUrl(ref)}/order`;

/** The page of a Room's Bounded Contexts; adding one posts here. */
export const boundedContextsUrl = (room: string) => `${roomUrl(room)}/bounded-contexts`;

/** Renames a Bounded Context. */
export const boundedContextNameUrl = (ref: BoundedContextRef) =>
    `${boundedContextsUrl(ref.room)}/${ref.boundedContext}/name`;

/** Removes a Bounded Context. */
export const boundedContextRemoveUrl = (ref: BoundedContextRef) =>
    `${boundedContextsUrl(ref.room)}/${ref.boundedContext}/remove`;

/** The Modules of a Bounded Context: adding one posts here. */
export const modulesUrl = (ref: BoundedContextRef) => `${boundedContextsUrl(ref.room)}/${ref.boundedContext}/modules`;

/** Renames a Module. */
export const moduleNameUrl = (ref: ModuleRef) => `${modulesUrl(ref)}/${ref.module}/name`;

/** Removes a Module. */
export const moduleRemoveUrl = (ref: ModuleRef) => `${modulesUrl(ref)}/${ref.module}/remove`;

/** A Model's page; its requests, Views and Download hang below it. */
export const modelUrl = (ref: ModelRef) => modelBy(wayByRoom(ref.room), ref.model);

/** The page of another Model in the same Room, from the URL of a Model's page. */
export const otherModelUrl = (base: string, model: number) => base.replace(/[^/]+$/, String(model));

/** Takes a Model off its Wall. */
export const takeOffUrl = (ref: ModelRef) => `${modelUrl(ref)}/take-off`;

/** Hangs a Model taken off back on its Wall. */
export const hangBackUrl = (ref: ModelRef) => `${modelUrl(ref)}/hang-back`;

/** The admin pages; the first one lists the Rooms. No URL below it holds a Room's ID (ADR 0020). */
export const adminUrl = `${APP}/admin`;

/** The login page; the secret is posted here too. */
export const adminLoginUrl = `${adminUrl}/login`;

export const adminLogoutUrl = `${adminUrl}/logout`;

/** The list of Rooms in this order, for this search. */
export function adminRoomsUrl({ order, search }: { order: ActivityOrder; search: string }): string {
    const query = new URLSearchParams();
    if (order === "newest") query.set("order", order);
    if (search) query.set("search", search);
    return query.size === 0 ? adminUrl : `${adminUrl}?${query}`;
}

/** A Room's page for the Admin, under the Room's number. */
export const adminRoomUrl = (number: number) => `${adminUrl}/rooms/${number}`;

/** Asks whether to close the Room with this number; the answer is posted here too. */
export const adminCloseRoomUrl = (number: number) => `${adminRoomUrl(number)}/close`;

/** Reopens the Room with this number. */
export const adminReopenRoomUrl = (number: number) => `${adminRoomUrl(number)}/reopen`;

/** Asks whether to erase the closed Room with this number; the name typed is posted here too. */
export const adminEraseRoomUrl = (number: number) => `${adminRoomUrl(number)}/erase`;

/** Asks whether to erase a Model of the Room with this number; the Title typed is posted here too. */
export const adminEraseModelUrl = (number: number, model: number) => `${adminRoomUrl(number)}/models/${model}/erase`;

/** Asks whether to remove the API Key of the Room with this number; the answer is posted here too. */
export const adminRemoveApiKeyUrl = (number: number) => `${adminRoomUrl(number)}/api-key/remove`;

/** Asks whether to lift the restriction of the Room with this number; the answer is posted here too. */
export const adminLiftRestrictionUrl = (number: number) => `${adminRoomUrl(number)}/lift-restriction`;

/** The list of failed and stuck Statements. */
export const adminFailedAndStuckUrl = `${adminUrl}/failed-and-stuck`;

/** Where a Modeler logs in; every other URL about the login is below it. Without `LOGIN_SECRET`, none of them exists. */
const loginRoot = `${APP}/login`;

/** The page to log in on, for a Modeler who then goes back to the page `from`, one of Dictastorm's own. */
export const loginUrl = (from: string = APP) =>
    from === APP ? loginRoot : `${loginRoot}?${new URLSearchParams({ from })}`;

/** The mailed code is posted here. */
export const loginCodeUrl = `${loginRoot}/code`;

/** Asks a logged-in Modeler for their name; it is posted here too. */
export const loginNameUrl = (from: string = APP) =>
    from === APP ? `${loginRoot}/name` : `${loginRoot}/name?${new URLSearchParams({ from })}`;

export const logoutUrl = `${loginRoot}/logout`;

/** Asks whether to delete the login; the answer is posted here too. */
export const deleteLoginUrl = `${loginRoot}/delete`;

/**
 * Takes a Room off the list of the Rooms that the Modeler visited; the entry on the list is posted here, and not the
 * Room's ID, which whoever only read the Room must not get. It isn't below the Room's own URL, because it doesn't enter
 * the Room: it also works for one that lets the Modeler in no more.
 */
export const takeOffVisitedUrl = `${APP}/visited-rooms/take-off`;

/** Any address will do: it only tells our own paths from everything else. */
const HERE = "http://dictastorm.invalid";

/**
 * The page of Dictastorm that a request names to go back to, or the start page if it names anything else. The
 * browser reads a URL as the URL parser here does, so what comes out can't lead to another site.
 */
export function ownPage(given: string | null | undefined): string {
    if (!given?.startsWith("/") || !URL.canParse(given, HERE)) return APP;
    const { origin, pathname, search } = new URL(given, HERE);
    const isIn = (root: string) => pathname === root || pathname.startsWith(`${root}/`);
    return origin === HERE && isIn(APP) && !isIn(loginRoot) ? pathname + search : APP;
}

/** Where a coding agent is connected (#172). Without `LOGIN_SECRET`, this and every other URL for agents doesn't exist. */
export const connectAgentUrl = `${APP}/connect`;

/** Where an agent fetches its OAuth tokens. */
export const agentTokenUrl = `${connectAgentUrl}/token`;

/** The name by which agents know Dictastorm when they are connected. */
export const connectsAgents = (base: string) => new URL(connectAgentUrl, base).href;

/** The path of an Agent address. */
export const agentUrl = (agent: string) => `${APP}/agents/${agent}`;

/** The Agent address: what a Modeler gives to a coding agent. It is no secret, and doesn't give away the Room's ID. */
export const agentAddress = (base: string, agent: string) => new URL(agentUrl(agent), base).href;

/** What an agent reads first about its address. Standards fix the start of this path and of the next one. */
export const aboutAgentUrl = (agent: string) => `/.well-known/oauth-protected-resource${agentUrl(agent)}`;

/** What an agent reads about how to get connected. */
export const aboutConnectingUrl = `/.well-known/oauth-authorization-server${connectAgentUrl}`;

/** The agents of a Room: adding one posts here. */
export const agentsUrl = (room: string) => `${roomUrl(room)}/agents`;

/** Removes an agent from its Room. */
export const removeAgentUrl = (room: string, agent: string) => `${agentsUrl(room)}/${agent}/remove`;
