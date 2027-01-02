// The web adapter (SPEC §5.1, §6): routes and HTTP only. Handlers call the application services;
// the markup comes from `page.tsx` and `wall.tsx`.

import { type Context, Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
// Imported as text so that `bun run build` puts it into the bundle.
import HTMX from "htmx.org/dist/htmx.min.js" with { type: "text" };
import { type AsyncResult, Err, None, Ok, type Option, Some } from "ts-results-es";
import type { BlueprintService, ExportChoice } from "../../application/blueprint-service";
import type { ModelError, ModelService } from "../../application/model-service";
import type { NotOpen } from "../../application/open-room";
import type { PdfService } from "../../application/pdf-service";
import type { RoomService } from "../../application/room-service";
import type { ScriptService } from "../../application/script-service";
import type { BoundedContextNameError, NoBoundedContext, NotRemovable } from "../../domain/bounded-contexts";
import { findGap } from "../../domain/gaps";
import { isLinkSecret, NO_READ_ONLY_LINK, type NoReadOnlyLink } from "../../domain/invitations";
import type { ModuleNameError, NoModule } from "../../domain/modules";
import { offeredInBox, offeredInDiagram } from "../../domain/offered-sentences";
import { ARCHETYPES, type Archetype } from "../../domain/platform";
import type { BoundedContextRef, ModelRef, ModuleRef, StoredModel, WallRef } from "../../domain/repositories";
import { FIRST_WALL, isRoomId, type Room, type RoomNameError, type Wall, wallOrder } from "../../domain/room";
import BLUEPRINT_SCHEMA_1 from "../../domain/schemas/blueprint/1.json";
import BLUEPRINT_SCHEMA_2 from "../../domain/schemas/blueprint/2.json";
import BLUEPRINT_SCHEMA_3 from "../../domain/schemas/blueprint/3.json";
import BLUEPRINT_SCHEMA_4 from "../../domain/schemas/blueprint/4.json";
import BLUEPRINT_SCHEMA_5 from "../../domain/schemas/blueprint/5.json";
import BLUEPRINT_SCHEMA_6 from "../../domain/schemas/blueprint/6.json";
import { sentenceLanguage } from "../../domain/sentences";
import { type ModelerNameError, modelerName } from "../../domain/state";
import { type Diagram, elementsWithInside, hasDiagram, type View } from "../../domain/views";
import { isVisitEntry } from "../../domain/visits";
import { forLog } from "../for-log";
import { agentTools } from "../mcp/mcp";
import { accessRoutes, inviteRoutes, type Refused, type RoomEnv } from "./access-routes";
import { type AdminDeps, adminRoutes } from "./admin-routes";
import { type AgentDeps, agentRoutes, agentsInRoomRoutes, type SayingOfAgents } from "./agent-routes";
import { BlueprintDialogBody, notDecidedText } from "./blueprint-dialog";
import BOUNDED_CONTEXTS_SCRIPT from "./bounded-contexts.client.js" with { type: "text" };
import {
    type Answer,
    BOUNDED_CONTEXT_GONE,
    BoundedContexts,
    BoundedContextsPage,
    type Place,
} from "./bounded-contexts-page";
import { diagramOf, type Open, openOf } from "./diagram-link";
import { FieldPanel, OPEN_ELEMENT, openElementOf } from "./field-panel";
import type { LoginState } from "./login";
import { type LoginDeps, loginRoutes, whoIsLoggedIn } from "./login-routes";
import {
    type Answered,
    type At,
    BoundedContextForm,
    contentDisposition,
    Dictation,
    Fragment,
    Main,
    NameField,
    Page,
    pumlFile,
    type Where,
} from "./page";
import SCRIPT from "./page.client.js" with { type: "text" };
import { notDrawnText } from "./pdf-dialog";
import { notFound, number, postedFromHere, routeOf, textOf } from "./requests";
import ROOM_SCRIPT from "./room.client.js" with { type: "text" };
import {
    type AccessNotChanged,
    type ApiKeyNotKept,
    type RefusedRoomName,
    RoomDialogBody,
    type RoomDialogTab,
} from "./room-dialog";
import { ScriptDialogBody } from "./script-dialog";
import { Explained, GapClosed, NothingToSay, WhatCanBeSaid } from "./sentences";
import {
    APP,
    adminUrl,
    agentAddress,
    connectAgentUrl,
    loginUrl,
    modelBy,
    modelsOnWallBy,
    modelUrl,
    openInviteUrl,
    ownPage,
    roomUrl,
    type WayIn,
    wallBy,
    wallUrl,
    wayByReadOnlyLink,
    wayByRoom,
} from "./urls";
import {
    ClosedRoomPage,
    ErrorPage,
    Landing,
    NoReadOnlyLinkPage,
    type RefusedWallName,
    RestrictedRoomPage,
    WallPage,
    WallUpdate,
    wallFingerprint,
} from "./wall";
import WALL_SCRIPT from "./wall.client.js" with { type: "text" };

export interface WebDeps {
    models: ModelService;
    rooms: RoomService;
    blueprints: BlueprintService;
    scripts: ScriptService;
    pdfs: PdfService;
    /** The admin pages; without them, every URL under /app/admin is not found. */
    admin?: AdminDeps;
    /** Logging in; without it, no page speaks of a login, and every URL under /app/login is not found. */
    login?: LoginDeps & {
        /** The coding agents of Rooms; without them, no page speaks of agents, and none of their URLs exists. */
        agents?: AgentDeps;
    };
    /** Where a browser reaches Dictastorm: forms from there may be posted here. */
    publicUrl: string;
    /** Plausible's script for every full page but the admin pages; without it, no page tracks anything. */
    plausibleScriptUrl?: string;
    /** The time at which a closed Room's page says when it will be erased. */
    now?: () => Date;
}

/**
 * The cookie that keeps the name of a Modeler who isn't logged in: one per browser, for every Room, kept as
 * long as browsers allow (400 days). The server keeps no list of them (#19).
 */
const MODELER_COOKIE = "modeler";
const MODELER_COOKIE_MAX_AGE = 400 * 24 * 60 * 60;

/** The name in this browser's cookie; a missing cookie, or one that is no valid name, is none. */
const browserName = (c: Context): Option<string> => modelerName(getCookie(c, MODELER_COOKIE) ?? "").toOption();

const keepInBrowser = (c: Context, name: string) =>
    setCookie(c, MODELER_COOKIE, name, { path: APP, maxAge: MODELER_COOKIE_MAX_AGE, sameSite: "Lax", httpOnly: true });

/** Asks for the Modeler's name in place of the field, keeping the Statement and its place to send along. */
const askForName = (
    c: Context<ModelEnv>,
    { text, inside }: { text: string; inside: string | null },
    name: string,
    reason: ModelerNameError["reason"] | null,
) =>
    c.html(
        <NameField base={c.var.at.base} text={text} inside={inside} name={name} reason={reason} />,
        reason ? 400 : 200,
        {
            "HX-Retarget": "#dictation",
            "HX-Reswap": "outerHTML",
        },
    );

/** The schema of each version of the Blueprint, by its file name. */
const BLUEPRINT_SCHEMAS: Record<string, string> = {
    "1.json": `${JSON.stringify(BLUEPRINT_SCHEMA_1, null, 4)}\n`,
    "2.json": `${JSON.stringify(BLUEPRINT_SCHEMA_2, null, 4)}\n`,
    "3.json": `${JSON.stringify(BLUEPRINT_SCHEMA_3, null, 4)}\n`,
    "4.json": `${JSON.stringify(BLUEPRINT_SCHEMA_4, null, 4)}\n`,
    "5.json": `${JSON.stringify(BLUEPRINT_SCHEMA_5, null, 4)}\n`,
    "6.json": `${JSON.stringify(BLUEPRINT_SCHEMA_6, null, 4)}\n`,
};

const BROKEN =
    "Dictastorm can't reach its database right now. Your last action may not have been saved; try again in a moment.";
const TRY_AGAIN = "Someone changed this Model at the same moment. Please try again.";

/**
 * Whether the form of an export's dialog sent the query, by its hidden `chosen`. Then what isn't named isn't ticked.
 * Otherwise the dialog opens, or a link names only a part.
 */
const isChosen = (c: Context): boolean => c.req.query("chosen") !== undefined;

/**
 * What is chosen for a Blueprint: the Bounded Contexts that the query names in `context`, and Models in `model`, which
 * only old links have. Each Model stands for its Bounded Context, and so does the open one if nothing is chosen yet. A
 * broken number is 0, which none of them has.
 */
function chosenContexts(c: Context, open: number): Pick<ExportChoice, "boundedContexts" | "models"> {
    const numbers = (name: string) => c.req.queries(name)?.map((n) => number(n) ?? 0);
    const boundedContexts = numbers("context");
    return {
        boundedContexts: boundedContexts ?? [],
        models: numbers("model") ?? (boundedContexts || isChosen(c) ? [] : [open]),
    };
}

/** The archetypes chosen for a Blueprint, or the web application if nothing is chosen yet. With an unknown one, it is none of them. */
function chosenArchetypes(c: Context): Archetype[] {
    const named = c.req.queries("archetype");
    if (!named) return isChosen(c) ? [] : ["web application"];
    const known = ARCHETYPES.filter((a) => named.includes(a));
    return named.every((n) => known.some((a) => a === n)) ? known : [];
}

/** The Bounded Context that the path names. A number that is none is 0, which no Bounded Context has. */
const boundedContextRef = (room: string, named: { boundedContext: string }): BoundedContextRef => ({
    room,
    boundedContext: number(named.boundedContext) ?? 0,
});

/** The Module that the path names, in the same way. */
const moduleRef = (room: string, named: { boundedContext: string; module: string }): ModuleRef => ({
    ...boundedContextRef(room, named),
    module: number(named.module) ?? 0,
});

/** The numbers of the Models that the query names. A broken number is 0, which no Model has. */
const modelsNamed = (c: Context): number[] => (c.req.queries("model") ?? []).map((n) => number(n) ?? 0);

/** What is chosen for a Blueprint, by the dialog's form or by a link. */
const blueprintChoice = (c: Context<ModelEnv>): ExportChoice => ({
    ...chosenContexts(c, c.var.ref.model),
    archetypes: chosenArchetypes(c),
    strict: c.req.query("strict") !== undefined,
});

/** Answers into the status line, in place of the Statements the request asked for. */
const intoStatusLine = (c: Context, status: 409 | 500, text: string) =>
    c.html(<span class="error">{text}</span>, status, { "HX-Retarget": "#status-line", "HX-Reswap": "innerHTML" });

/**
 * Tells the page that answered from the Room dialog that the Room changed, so that it polls at once.
 * Fired on <body>, since the form that sent the request is swapped away with the dialog's body.
 */
const ROOM_CHANGED = { "HX-Trigger": JSON.stringify({ roomChanged: { target: "body" } }) };

const open = (c: Context): Open => openOf(c.req.url, c.req.header("HX-Current-URL") ?? null);

/** The Element whose field panel the page shows, so that the response brings the panel as it is now. */
const openElement = (c: Context): string | null => openElementOf(c.req.header(OPEN_ELEMENT));

type ModelEnv = { Variables: RoomEnv["Variables"] & { stored: StoredModel; ref: ModelRef; at: At & Where } };

type WallEnv = { Variables: RoomEnv["Variables"] & { room: Room; wall: Wall } };

/** A View's SVG file name in its URL. */
const SVG_FILES = new Map<string, View>([
    ["time.svg", "time"],
    ["responsibility.svg", "responsibility"],
]);

export function webApp({
    models,
    rooms,
    blueprints,
    scripts,
    pdfs,
    admin,
    login,
    publicUrl,
    plausibleScriptUrl,
    now = () => new Date(),
}: WebDeps) {
    const isLoginOn = login !== undefined;
    const loggedIn = whoIsLoggedIn(login?.service);

    /** The ID of the Login that this request comes with. */
    const loginOf = async (c: Context): Promise<Option<string>> => (await loggedIn(c)).map((modeler) => modeler.id);

    const loginState = async (c: Context): Promise<LoginState> =>
        login ? ((await loginOf(c)).isSome() ? "loggedIn" : "loggedOut") : "switchedOff";

    /** The name the Modeler dictates as: that of their login, or without one the browser's. */
    async function modelerOf(c: Context): Promise<Option<string>> {
        const modeler = await loggedIn(c);
        return modeler.isSome() ? modeler.value.name : browserName(c);
    }

    /** Keeps a name just given: with the login, for every device, or without one in the browser. */
    async function keepModeler(c: Context, name: string): Promise<void> {
        const modeler = await loggedIn(c);
        if (login && modeler.isSome()) (await login.service.rename(modeler.value, name)).unwrap();
        else keepInBrowser(c, name);
    }

    /** The start page. Browsers don't keep the one that shows who is logged in. */
    async function landing(c: Context, refused: { name?: string; reason?: RoomNameError["reason"] } = {}) {
        const modeler = login && (await loggedIn(c));
        const isLoggedIn = modeler?.isSome();
        if (isLoggedIn) c.header("Cache-Control", "no-store");
        const visited = isLoggedIn ? (await rooms.visited(modeler.value.id)).unwrap() : undefined;
        return c.html(
            <Landing {...refused} loggedIn={modeler} visited={visited} plausibleScriptUrl={plausibleScriptUrl} />,
            refused.reason ? 400 : 200,
        );
    }

    /**
     * Records that the logged-in Modeler entered the Room (#150). Every route that answers with a full page of a Room
     * calls this, once nothing refuses the Modeler any more. What an open page fetches, such as its polls, is no visit.
     * A Room that was closed or restricted at this moment may not let them in: the error says so.
     * Whoever reads the Room by its read-only link doesn't enter it, so that is recorded with the link (#160).
     */
    function visit<E extends RoomEnv>(c: Context<E>): AsyncResult<void, Refused | NoReadOnlyLink> {
        if (c.req.header("HX-Request")) return Ok.EMPTY.toAsyncResult();
        const { id, way } = c.var;
        return Ok.EMPTY.toAsyncResult()
            .map(() => loginOf(c))
            .andThen((login): AsyncResult<void, Refused | NoReadOnlyLink> => {
                if (login.isNone()) return Ok.EMPTY.toAsyncResult();
                return way.isReadOnly
                    ? rooms.visitByReadOnlyLink(way.secret, login.value)
                    : rooms.visit(id, login.value);
            });
    }

    /**
     * Answers a request that got into no Room, Wall or Model: the 404, that the Room is closed or restricted, or that
     * its read-only link doesn't work any more. A request from an open page has that page load again, and then it says so. A switch, so that a new kind
     * of error must be answered here too.
     */
    async function notOpen(c: Context, error: Refused | NoReadOnlyLink) {
        const loadAgain: Record<string, string> = c.req.header("HX-Request") ? { "HX-Refresh": "true" } : {};
        switch (error.kind) {
            case "notFound":
                return notFound(c);
            case "roomClosed":
                return c.html(
                    <ClosedRoomPage closedAt={error.closedAt} now={now()} plausibleScriptUrl={plausibleScriptUrl} />,
                    403,
                    loadAgain,
                );
            case "roomRestricted":
                return c.html(
                    <RestrictedRoomPage
                        login={await loginState(c)}
                        from={backAfterLogin(c)}
                        plausibleScriptUrl={plausibleScriptUrl}
                    />,
                    403,
                    loadAgain,
                );
            case "noReadOnlyLink":
                return c.html(<NoReadOnlyLinkPage plausibleScriptUrl={plausibleScriptUrl} />, 404, loadAgain);
            default:
                return error satisfies never;
        }
    }

    /** Where whoever a restricted Room refuses comes back after logging in: the page they asked for, or the Room. */
    function backAfterLogin(c: Context): string {
        const { pathname, search } = new URL(c.req.url);
        const isPage = c.req.method === "GET" && !c.req.header("HX-Request");
        return ownPage(isPage ? pathname + search : roomUrl(c.req.param("room") ?? ""));
    }

    /**
     * The one check for every URL that starts with a Room's ID (#151): a restricted Room lets in only invited
     * Modelers. It isn't in `openRoom`, because the jobs use that too, and they have no Modeler. The whole request is
     * read first, so that nobody gets in who was removed while they were still sending it.
     */
    async function onlyWhoMayEnter(c: Context<RoomEnv>, next: () => Promise<void>) {
        // Browsers keep no page of a Room, so that Back shows none to a Modeler who was removed.
        c.header("Cache-Control", "no-store");
        const id = c.req.param("room") ?? "";
        if (!isRoomId(id)) return notFound(c);
        if (c.req.raw.body) await c.req.raw.clone().arrayBuffer();
        const found = await rooms.read(id);
        if (found.isErr()) return notOpen(c, found.error);
        if (found.value.restricted) {
            const admitted = await rooms.admit(id, await loginOf(c));
            if (admitted.isErr()) return notOpen(c, admitted.error);
        }
        c.set("id", id);
        c.set("way", wayByRoom(id));
        await next();
    }

    /**
     * The check for every URL below a read-only link (#159, ADR 0032), on every request: the secret is that of a Room's
     * link now, and the Room is not closed. It asks nobody who they are. No other site gets the link as a `Referer`.
     */
    async function onlyByReadOnlyLink(c: Context<RoomEnv>, next: () => Promise<void>) {
        c.header("Cache-Control", "no-store");
        c.header("Referrer-Policy", "no-referrer");
        const secret = c.req.param("secret") ?? "";
        const opened = isLinkSecret(secret) ? await rooms.openReadOnlyLink(secret) : Err(NO_READ_ONLY_LINK);
        if (opened.isErr()) return notOpen(c, opened.error);
        c.set("id", opened.value.id);
        c.set("way", wayByReadOnlyLink(secret));
        await next();
    }

    /**
     * Answers from the Room dialog with its body: the Room's name as it is now,
     * and one it refused, or why it did not keep an API Key, if so. A change makes the page poll at once.
     */
    async function answerFromRoomDialog(
        c: Context,
        id: string,
        {
            tab,
            refused,
            notKept,
            accessNotChanged,
            isInviteLinkNew,
            isReadOnlyLinkNew,
            added,
            agentRefused,
            changed = false,
        }: {
            tab?: RoomDialogTab;
            refused?: RefusedRoomName;
            notKept?: ApiKeyNotKept;
            accessNotChanged?: AccessNotChanged;
            isInviteLinkNew?: boolean;
            isReadOnlyLinkNew?: boolean;
            changed?: boolean;
        } & SayingOfAgents = {},
    ) {
        const found = await rooms.read(id);
        if (found.isErr()) return notOpen(c, found.error);
        const agents = login?.agents && (await login.agents.service.inRoom(id, await loginOf(c))).unwrap();
        // Last, because it asks again whether they may enter: some answers take a while, such as that to an API Key.
        const access = await rooms.access(id, await loginOf(c));
        if (access.isErr()) return notOpen(c, access.error);
        return c.html(
            <RoomDialogBody
                room={found.value}
                access={{
                    ...access.value,
                    login: await loginState(c),
                    agents: agents && {
                        agents: agents.map((agent) => ({ ...agent, address: agentAddress(publicUrl, agent.id) })),
                        added,
                        refused: agentRefused,
                    },
                }}
                accessNotChanged={accessNotChanged}
                isInviteLinkNew={isInviteLinkNew}
                isReadOnlyLinkNew={isReadOnlyLinkNew}
                tab={tab}
                refused={refused}
                notKept={notKept}
            />,
            refused || notKept || accessNotChanged || agentRefused ? 400 : 200,
            changed ? ROOM_CHANGED : {},
        );
    }

    /** Shows the Wall again, saying why a name was refused, for it or for a new Wall. */
    async function answerRefusedWallName<E extends RoomEnv>(
        c: Context<E>,
        { room, wall }: { room: Room; wall: Wall },
        refused: RefusedWallName,
    ) {
        const entered = await visit(c);
        if (entered.isErr()) return notOpen(c, entered.error);
        const shown = await shownOn(c.var.way, room, wall, { withCounts: false });
        return c.html(<WallPage {...shown} refused={refused} plausibleScriptUrl={plausibleScriptUrl} />, 400);
    }

    /**
     * What the Bounded Contexts page shows, if the Modeler may still enter the Room. That is asked last: they may have
     * been removed while this was read, or while their change waited for the Room's turn.
     */
    const shownToWhoMayEnter = (c: Context, id: string) =>
        rooms.boundedContextsWithModels(id).andThen((shown) =>
            Ok.EMPTY.toAsyncResult()
                .map(() => loginOf(c))
                .andThen((login) => rooms.admit(id, login))
                .map(() => shown),
        );

    /**
     * Answers a change on the Bounded Contexts page with what that shows now, and says at `at` why the change was not
     * made, if so. If another Modeler removed `at` meanwhile, the page sees that itself. After the change, the focus
     * goes to `next`, where `at` is gone by it.
     */
    async function answerFromBoundedContexts(
        c: Context,
        id: string,
        change: AsyncResult<
            unknown,
            NotOpen | BoundedContextNameError | ModuleNameError | NoBoundedContext | NoModule | NotRemovable
        >,
        { at, name = "", next = at }: { at: Place; name?: string; next?: Place },
    ) {
        const result = await change;
        const answerWith = async (answer: Answer) => {
            const found = await shownToWhoMayEnter(c, id);
            if (found.isErr()) return notOpen(c, found.error);
            return c.html(<BoundedContexts {...found.value} answer={answer} />, result.isOk() ? 200 : 400);
        };
        if (result.isOk()) return answerWith({ at: next });
        switch (result.error.kind) {
            case "notFound":
            case "roomClosed":
                return notOpen(c, result.error);
            case "invalidBoundedContextName":
            case "invalidModuleName":
                return answerWith({ at, refused: { name, reason: result.error.reason } });
            case "notRemovable":
                return answerWith({ at, notRemoved: result.error.reason });
            case "noBoundedContext":
            case "noModule":
                return answerWith({ at });
            default:
                return result.error satisfies never;
        }
    }

    /**
     * What a Wall shows: the Room's Walls and Bounded Contexts, the Models hanging on it in the Wall's order, and those
     * taken off. Pages never call PlantUML (ADR 0009). The Models come with their counts, unless
     * `withCounts` is false, so that a full page appears at once and its first poll brings them.
     */
    async function shownOn(way: WayIn, room: Room, wall: Wall, { withCounts = true } = {}) {
        const ref = { room: room.id, wall: wall.number };
        const [walls, boundedContexts, modelsOnWall, takenOff] = await Promise.all([
            rooms.walls(room.id),
            rooms.boundedContexts(room.id),
            rooms.modelsOnWall(ref, wall.order, { withCounts }),
            rooms.takenOff(ref),
        ]);
        return {
            way,
            room,
            wall,
            walls: walls.unwrap(),
            boundedContexts: boundedContexts.unwrap(),
            modelsOnWall: modelsOnWall.unwrap(),
            takenOff: takenOff.unwrap(),
        };
    }

    /** Answers taking a Model off its Wall or hanging it back: the Models on its Wall, or a 404. */
    async function answerWithItsWall(
        c: Context<ModelEnv>,
        moved: AsyncResult<WallRef, NotOpen>,
        shown: { tookOff?: { number: number; title: string | null } } = {},
    ) {
        const found = await moved.andThen((ref) => rooms.wall(ref));
        if (found.isErr()) return notOpen(c, found.error);
        const onWall = await shownOn(c.var.way, found.value.room, found.value.wall);
        return c.html(<WallUpdate {...onWall} {...shown} />);
    }

    /** The diagram's stored drawing, if there is one yet. Pages never call PlantUML (ADR 0009). */
    async function drawingOf(ref: ModelRef, diagram: Diagram) {
        return (await models.drawing(ref, diagram)).unwrap();
    }

    /**
     * The Statements and what goes with them, after the request has changed the Model. The
     * diagram is sent only if the page shows another one. A name just given brings the field
     * back, saying who dictates.
     */
    async function fragment(c: Context<ModelEnv>, stored: StoredModel, answers: Answered, named: Option<string>) {
        const shown = open(c);
        const sentKey = c.req.header("Diagram-Key") ?? null;
        const [drawing, boundedContexts] = await Promise.all([
            drawingOf(c.var.ref, diagramOf(shown)),
            rooms.boundedContexts(c.var.ref.room),
        ]);
        return c.html(
            <>
                <Fragment
                    {...c.var.at}
                    boundedContext={stored.boundedContext}
                    boundedContexts={boundedContexts.unwrap()}
                    state={stored.state}
                    version={stored.version}
                    open={shown}
                    sentKey={sentKey}
                    drawing={drawing}
                    openElement={openElement(c)}
                    answers={answers}
                />
                {named.isSome() && <Dictation base={c.var.at.base} modeler={named} oob />}
            </>,
        );
    }

    /** Answers a change: the fragment, a 404, or the request to try again. */
    async function changed(
        c: Context<ModelEnv>,
        change: AsyncResult<StoredModel, ModelError>,
        answers: Answered,
        named: Option<string> = None,
    ) {
        const result = await change;
        if (result.isOk()) return fragment(c, result.value, answers, named);
        switch (result.error.kind) {
            case "notFound":
            case "roomClosed":
                return notOpen(c, result.error);
            case "versionConflict":
                return intoStatusLine(c, 409, TRY_AGAIN);
            default:
                return result.error satisfies never;
        }
    }

    /** The routes of a Model that only read. Its own URL and the read-only link share them. */
    const readingModel = new Hono<ModelEnv>()
        // One lookup for every route under a Model: anything unknown gets the same 404.
        .use(async (c, next) => {
            const { id: room, way } = c.var;
            const num = number(c.req.param("model"));
            if (num === null) return notFound(c);
            const ref = { room, model: num };
            const found = await models
                .read(ref)
                .andThen((stored) => rooms.wall({ room, wall: stored.wall }).map((where) => ({ stored, ...where })));
            if (found.isErr()) return notOpen(c, found.error);
            const { stored, wall } = found.value;
            c.set("ref", ref);
            c.set("stored", stored);
            c.set("at", {
                base: modelBy(way, num),
                newModel: modelsOnWallBy(way, wall.number),
                isReadOnly: way.isReadOnly,
                wall: { url: wallBy(way, wall.number), name: wall.name },
                room: found.value.room,
            });
            await next();
        })
        .get("/", async (c) => {
            const shown = open(c);
            const { stored, at, ref } = c.var;
            const entered = await visit(c);
            if (entered.isErr()) return notOpen(c, entered.error);
            const [drawing, boundedContexts, modeler] = await Promise.all([
                drawingOf(ref, diagramOf(shown)),
                rooms.boundedContexts(ref.room),
                at.isReadOnly ? None : modelerOf(c),
            ]);
            return c.html(
                <Page
                    {...at}
                    boundedContext={stored.boundedContext}
                    boundedContexts={boundedContexts.unwrap()}
                    state={stored.state}
                    version={stored.version}
                    open={shown}
                    drawing={drawing}
                    modeler={modeler}
                    plausibleScriptUrl={plausibleScriptUrl}
                />,
            );
        })
        .get("/main", async (c) => {
            const shown = open(c);
            const { stored, at, ref } = c.var;
            const drawing = await drawingOf(ref, diagramOf(shown));
            return c.html(
                <Main
                    {...at}
                    state={stored.state}
                    version={stored.version}
                    open={shown}
                    drawing={drawing}
                    openElement={openElement(c)}
                    withToolbar
                />,
            );
        })
        // The stored SVG; its URL carries the drawing's hash, so it may be cached for good. That of a restricted Room,
        // and every one below a read-only link, is asked for again each time, so that a Modeler who was removed or a
        // replaced link doesn't get it.
        .get("/views/:file", async (c) => {
            const view = SVG_FILES.get(c.req.param("file"));
            if (!view) return notFound(c);
            const drawing = (await drawingOf(c.var.ref, view)).unwrapOr(null);
            if (!drawing?.svg) return notFound(c);
            const current = c.req.query("v") === drawing.hash;
            if (c.var.at.room.restricted || c.var.at.isReadOnly) {
                const etag = `"${drawing.hash}"`;
                const headers = { "Cache-Control": "private, no-cache", ETag: etag };
                if (c.req.header("If-None-Match") === etag) return c.body(null, 304, headers);
                return c.body(drawing.svg, 200, { ...headers, "Content-Type": "image/svg+xml; charset=utf-8" });
            }
            return c.body(drawing.svg, 200, {
                "Content-Type": "image/svg+xml; charset=utf-8",
                "Cache-Control": current ? "private, max-age=31536000, immutable" : "no-cache",
            });
        })
        // The field panel of the Element that a Modeler clicked, named in the request's header.
        .get("/field-panel", (c) =>
            c.html(
                <FieldPanel
                    base={c.var.at.base}
                    model={c.var.stored.state.model}
                    open={open(c)}
                    element={openElement(c)}
                />,
            ),
        )
        // What to say about the Gap whose red text a Modeler clicked in the diagram. The drawing may be older than the Model.
        .get("/gaps/:gap", (c) => {
            const { model } = c.var.stored.state;
            const gap = findGap(model, c.req.param("gap"));
            return c.html(gap ? <Explained base={c.var.at.base} model={model} gap={gap} /> : <GapClosed />);
        })
        // What else can be said about the open diagram, or with `?box=<ID>`, about that box in it.
        .get("/sentences", (c) => {
            const { model } = c.var.stored.state;
            const { inside } = open(c);
            const element = elementsWithInside(model).find((e) => e.id === inside);
            if (inside && !element) return c.html(<NothingToSay />);
            const box = c.req.query("box");
            const offered =
                element && box ? offeredInBox(model, element, box) : offeredInDiagram(model, element ?? null);
            if (!offered) return c.html(<NothingToSay />);
            return c.html(<WhatCanBeSaid offered={offered} language={sentenceLanguage(model)} />);
        })
        .get("/statements", (c) => fragment(c, c.var.stored, "polling", None))
        .get("/download", (c) => {
            const diagram = diagramOf(open(c));
            const { state } = c.var.stored;
            if (!hasDiagram(state.model, diagram)) return notFound(c);
            // `?inline` serves the same text for Copy.
            const { text, headers } = pumlFile(state, diagram, c.req.query("inline") !== undefined);
            return c.text(text, 200, headers);
        })
        // The Blueprint dialog's body, for what is ticked in it; when the dialog opens, that is the Bounded Context of
        // the open Model and the web application.
        .get("/export", async (c) => {
            const options = await blueprints.options(c.var.ref, blueprintChoice(c));
            if (options.isErr()) return notOpen(c, options.error);
            return c.html(<BlueprintDialogBody base={c.var.at.base} options={options.value} />);
        })
        // The chosen Bounded Contexts as one Blueprint; without a choice, that of the open Model for a web application.
        // `?inline` serves the same text for Copy.
        .get("/blueprint", async (c) => {
            const file = await blueprints.exportBoundedContexts(c.var.ref, blueprintChoice(c));
            if (file.isErr()) {
                return file.error.kind === "notDecided"
                    ? c.text(notDecidedText(file.error.undecided), 409)
                    : notOpen(c, file.error);
            }
            const { name, text } = file.value;
            return c.body(text, 200, {
                "Content-Type": "application/json; charset=utf-8",
                ...contentDisposition(name, c.req.query("inline") !== undefined),
            });
        })
        // The Script dialog's body, for the Models ticked in it; when the dialog opens, that is the open one.
        .get("/script-dialog", async (c) => {
            const choices = await scripts.choices(c.var.ref, isChosen(c) ? modelsNamed(c) : [c.var.ref.model]);
            if (choices.isErr()) return notOpen(c, choices.error);
            return c.html(<ScriptDialogBody base={c.var.at.base} choices={choices.value} />);
        })
        // The chosen Models as one Script. `?inline` serves the same text for Copy.
        .get("/script", async (c) => {
            const file = await scripts.exportModels(c.var.ref, modelsNamed(c));
            if (file.isErr()) return notOpen(c, file.error);
            const { name, text } = file.value;
            return c.body(text, 200, {
                "Content-Type": "text/markdown; charset=utf-8",
                ...contentDisposition(name, c.req.query("inline") !== undefined),
            });
        })
        // The open Model as a PDF. The dialog shows the text of a 409.
        .get("/pdf", async (c) => {
            const file = await pdfs.exportModel(c.var.ref);
            if (file.isOk()) {
                const { name, bytes } = file.value;
                return c.body(bytes, 200, { "Content-Type": "application/pdf", ...contentDisposition(name, false) });
            }
            switch (file.error.kind) {
                case "viewNotDrawn":
                    return c.text(notDrawnText(file.error), 409);
                case "pdfNotWritten":
                    return c.text(file.error.message, 409);
                case "notFound":
                case "roomClosed":
                    return notOpen(c, file.error);
                default:
                    return file.error satisfies never;
            }
        });

    const model = new Hono<ModelEnv>()
        .route("/", readingModel)
        // A Statement, from the Modeler named by the login or the cookie. Without a name, the field asks for
        // one first; the answer brings the name and the Statement, if there is one, together.
        .post("/statements", async (c) => {
            const form = await c.req.formData();
            const text = textOf(form.get("text"));
            // The field asking for a name sends the place the Statement was dictated in; otherwise it is what is open.
            const sent = form.get("inside");
            const inside = (sent === null ? open(c).inside : textOf(sent)) || null;
            const given = form.get("modeler");
            if (typeof given === "string") {
                const named = modelerName(given);
                if (named.isErr()) return askForName(c, { text, inside }, given, named.error.reason);
                await keepModeler(c, named.value);
                return changed(c, models.dictate(c.var.ref, text, named.value, inside), "statement", Some(named.value));
            }
            if (!text.trim()) return fragment(c, c.var.stored, "statement", None);
            const modeler = await modelerOf(c);
            if (modeler.isNone()) return askForName(c, { text, inside }, "", null);
            return changed(c, models.dictate(c.var.ref, text, modeler.value, inside), "statement");
        })
        // ✎ by “you are: <name>”: the field asking for the name, to change it.
        .get("/modeler", async (c) =>
            askForName(c, { text: "", inside: null }, (await modelerOf(c)).unwrapOr(""), null),
        )
        .post("/statements/:id/retry", (c) => changed(c, models.retry(c.var.ref, c.req.param("id")), "retry"))
        .post("/statements/:id/remove", (c) => changed(c, models.remove(c.var.ref, c.req.param("id")), "remove"))
        // Removes the Hot Spot of an Agent Question, which stays in the list.
        .post("/agent-questions/:question/remove", (c) =>
            changed(c, models.removeHotSpot(c.var.ref, number(c.req.param("question")) ?? 0), "hotSpot"),
        )
        .post("/undo", (c) => changed(c, models.undo(c.var.ref), "undo"))
        // The Title typed on the page; an empty one takes it away.
        .post("/title", async (c) => {
            const typed = textOf((await c.req.formData()).get("title"));
            return changed(c, models.typeTitle(c.var.ref, typed), "title");
        })
        // Chooses the Model's Bounded Context, and answers with the select. If the Room doesn't have it any more,
        // the select shows the one that stays.
        .post("/bounded-context", async (c) => {
            const { ref, at, stored } = c.var;
            const chosen = number(textOf((await c.req.formData()).get("boundedContext"))) ?? 0;
            const result = await rooms.chooseBoundedContext(ref, chosen);
            if (result.isErr() && result.error.kind !== "noBoundedContext") return notOpen(c, result.error);
            const boundedContexts = (await rooms.boundedContexts(ref.room)).unwrap();
            return c.html(
                <BoundedContextForm
                    base={at.base}
                    boundedContext={result.isOk() ? chosen : stored.boundedContext}
                    boundedContexts={boundedContexts}
                    problem={result.isOk() ? undefined : BOUNDED_CONTEXT_GONE}
                />,
                result.isOk() ? 200 : 400,
            );
        })
        .post("/take-off", (c) =>
            answerWithItsWall(c, rooms.takeOff(c.var.ref), {
                tookOff: { number: c.var.ref.model, title: c.var.stored.state.model.title },
            }),
        )
        .post("/hang-back", (c) => answerWithItsWall(c, rooms.hangBack(c.var.ref)));

    /** Looks up the Wall in the request's URL: a Wall and its Room, or the 404 for anything unknown. */
    async function lookUpWall(c: Context<WallEnv>, next: () => Promise<void>) {
        const { id } = c.var;
        const num = number(c.req.param("wall"));
        if (num === null) return notFound(c);
        const found = await rooms.wall({ room: id, wall: num });
        if (found.isErr()) return notOpen(c, found.error);
        c.set("room", found.value.room);
        c.set("wall", found.value.wall);
        await next();
    }

    const wallRefOf = (c: Context<WallEnv>): WallRef => ({ room: c.var.room.id, wall: c.var.wall.number });

    /** The routes of a Wall that only read, shared in the same way. */
    const readingWall = new Hono<WallEnv>()
        // One lookup for every route under a Wall: anything unknown gets the same 404.
        .use(lookUpWall)
        .get("/", async (c) => {
            const entered = await visit(c);
            if (entered.isErr()) return notOpen(c, entered.error);
            return c.html(
                <WallPage
                    {...(await shownOn(c.var.way, c.var.room, c.var.wall, { withCounts: false }))}
                    plausibleScriptUrl={plausibleScriptUrl}
                />,
            );
        })
        // The Wall's poll: 204 while the fingerprint it sent is still that of what it shows, so
        // that htmx swaps nothing and no thumbnail is built again.
        .get("/models", async (c) => {
            const shown = await shownOn(c.var.way, c.var.room, c.var.wall);
            if (c.req.query("fingerprint") === wallFingerprint(shown)) return c.body(null, 204);
            return c.html(<WallUpdate {...shown} />);
        });

    const wall = new Hono<WallEnv>()
        .route("/", readingWall)
        // Sets the Wall's order for everyone in the Room, and answers with the Models in it.
        .post("/order", async (c) => {
            const set = await wallOrder(textOf((await c.req.formData()).get("order")))
                .toAsyncResult()
                .andThen((order) => rooms.setWallOrder(wallRefOf(c), order));
            if (set.isErr()) {
                switch (set.error.kind) {
                    case "invalidWallOrder":
                        return c.text("Bad request", 400);
                    case "notFound":
                    case "roomClosed":
                        return notOpen(c, set.error);
                    default:
                        return set.error satisfies never;
                }
            }
            if (!c.req.header("HX-Request")) return c.redirect(wallUrl(wallRefOf(c)), 303);
            return c.html(<WallUpdate {...(await shownOn(c.var.way, c.var.room, set.value))} />);
        })
        // Renames the Wall and leads back to it, or shows it again with why the name was refused.
        .post("/name", async (c) => {
            const name = textOf((await c.req.formData()).get("name"));
            const renamed = await rooms.renameWall(wallRefOf(c), name);
            if (renamed.isOk()) return c.redirect(wallUrl(wallRefOf(c)), 303);
            switch (renamed.error.kind) {
                case "notFound":
                case "roomClosed":
                    return notOpen(c, renamed.error);
                case "invalidWallName":
                    return answerRefusedWallName(c, c.var, { what: "wall", name, reason: renamed.error.reason });
                default:
                    return renamed.error satisfies never;
            }
        })
        // New: hangs a new, empty Model on the Wall and sends the browser to it.
        .post("/models", async (c) => {
            const created = await rooms.newModel(wallRefOf(c));
            if (created.isErr()) return notOpen(c, created.error);
            return c.redirect(modelUrl(created.value), 303);
        });

    const room = new Hono<RoomEnv>()
        // The Room dialog's body, fetched fresh when the dialog opens.
        .get("/dialog", (c) => answerFromRoomDialog(c, c.var.id))
        // Renames the Room from the Room dialog, and answers with the dialog's body.
        .post("/name", async (c) => {
            const { id } = c.var;
            const name = textOf((await c.req.formData()).get("name"));
            const renamed = await rooms.rename(id, name);
            if (renamed.isOk()) return answerFromRoomDialog(c, id, { changed: true });
            switch (renamed.error.kind) {
                case "notFound":
                case "roomClosed":
                    return notOpen(c, renamed.error);
                case "invalidRoomName":
                    return answerFromRoomDialog(c, id, { refused: { name, reason: renamed.error.reason } });
                default:
                    return renamed.error satisfies never;
            }
        })
        // Who may enter the Room (#151), from the Room dialog too.
        .route(
            "/",
            accessRoutes({
                rooms,
                isLoginOn,
                loginOf,
                publicUrl,
                answer: (c, id, saying) => answerFromRoomDialog(c, id, { ...saying, tab: "access" }),
                notOpen,
            }),
        )
        // Its agents (#172), from the Room dialog too.
        .route(
            "/",
            login?.agents
                ? agentsInRoomRoutes({
                      service: login.agents.service,
                      loginOf,
                      publicUrl,
                      answer: (c, id, saying) => answerFromRoomDialog(c, id, { ...saying, tab: "access" }),
                      notOpen,
                  })
                : new Hono<RoomEnv>(),
        )
        // Sets the Room's API Key from the Room dialog, once Claude has taken it, and answers with
        // the dialog's body. Neither the answer nor a log line ever holds the key (ADR 0004).
        .post("/api-key", async (c) => {
            const { id } = c.var;
            const set = await rooms.setApiKey(id, await loginOf(c), textOf((await c.req.formData()).get("apiKey")));
            if (set.isOk()) return answerFromRoomDialog(c, id, { changed: true });
            switch (set.error.kind) {
                case "notFound":
                case "roomClosed":
                case "roomRestricted":
                    return notOpen(c, set.error);
                case "invalidApiKey":
                    return answerFromRoomDialog(c, id, { notKept: set.error.reason });
                case "apiKeyRefused":
                case "outOfCredit":
                case "claudeBusy":
                case "statement":
                case "versionConflict":
                    return answerFromRoomDialog(c, id, { notKept: set.error.kind });
                default:
                    return set.error satisfies never;
            }
        })
        // Removes the Room's API Key from the Room dialog, and answers with the dialog's body.
        .post("/api-key/remove", async (c) => {
            const removed = await rooms.removeApiKey(c.var.id);
            if (removed.isErr()) return notOpen(c, removed.error);
            return answerFromRoomDialog(c, c.var.id, { changed: true });
        })
        // The page of the Room's Bounded Contexts. What changes one of them or a Module answers with all it shows.
        .get("/bounded-contexts", async (c) => {
            const found = await shownToWhoMayEnter(c, c.var.id);
            if (found.isErr()) return notOpen(c, found.error);
            const entered = await visit(c);
            if (entered.isErr()) return notOpen(c, entered.error);
            return c.html(<BoundedContextsPage {...found.value} plausibleScriptUrl={plausibleScriptUrl} />);
        })
        .post("/bounded-contexts", async (c) => {
            const { id } = c.var;
            const name = textOf((await c.req.formData()).get("name"));
            const at = { what: "newBoundedContext" } as const;
            return answerFromBoundedContexts(c, id, rooms.addBoundedContext(id, name), { at, name });
        })
        .post("/bounded-contexts/:boundedContext/name", async (c) => {
            const ref = boundedContextRef(c.var.id, c.req.param());
            const name = textOf((await c.req.formData()).get("name"));
            const at = { what: "boundedContext", boundedContext: ref.boundedContext } as const;
            return answerFromBoundedContexts(c, ref.room, rooms.renameBoundedContext(ref, name), { at, name });
        })
        .post("/bounded-contexts/:boundedContext/remove", (c) => {
            const ref = boundedContextRef(c.var.id, c.req.param());
            return answerFromBoundedContexts(c, ref.room, rooms.removeBoundedContext(ref), {
                at: { what: "boundedContext", boundedContext: ref.boundedContext },
                next: { what: "newBoundedContext" },
            });
        })
        .post("/bounded-contexts/:boundedContext/modules", async (c) => {
            const ref = boundedContextRef(c.var.id, c.req.param());
            const name = textOf((await c.req.formData()).get("name"));
            const at = { what: "newModule", boundedContext: ref.boundedContext } as const;
            return answerFromBoundedContexts(c, ref.room, rooms.addModule(ref, name), { at, name });
        })
        .post("/bounded-contexts/:boundedContext/modules/:module/name", async (c) => {
            const { room, ...place } = moduleRef(c.var.id, c.req.param());
            const name = textOf((await c.req.formData()).get("name"));
            const at = { what: "module", ...place } as const;
            return answerFromBoundedContexts(c, room, rooms.renameModule({ room, ...place }, name), { at, name });
        })
        .post("/bounded-contexts/:boundedContext/modules/:module/remove", (c) => {
            const { room, ...place } = moduleRef(c.var.id, c.req.param());
            return answerFromBoundedContexts(c, room, rooms.removeModule({ room, ...place }), {
                at: { what: "module", ...place },
                next: { what: "newModule", boundedContext: place.boundedContext },
            });
        })
        // A Room's link opens its first Wall, which every Room has.
        .get("/", async (c) => {
            const { id } = c.var;
            const found = await rooms.read(id);
            if (found.isErr()) return notOpen(c, found.error);
            return c.redirect(wallUrl({ room: id, wall: FIRST_WALL }), 302);
        })
        // Adds a Wall for the + tab and opens it, or shows the Wall it was asked on again with why a name was refused.
        .post("/walls", async (c) => {
            const { id } = c.var;
            const form = await c.req.formData();
            const name = textOf(form.get("name"));
            const added = await rooms.addWall(id, name);
            if (added.isOk()) return c.redirect(wallUrl(added.value), 303);
            switch (added.error.kind) {
                case "notFound":
                case "roomClosed":
                    return notOpen(c, added.error);
                case "invalidWallName": {
                    const from = number(textOf(form.get("from")));
                    const found = await rooms.wall({ room: id, wall: from ?? FIRST_WALL });
                    if (found.isErr()) return notOpen(c, found.error);
                    return answerRefusedWallName(c, found.value, { what: "newWall", name, reason: added.error.reason });
                }
                default:
                    return added.error satisfies never;
            }
        });

    // Everything Dictastorm answers lives under APP; the routes here are relative to it.
    const underApp = new Hono<RoomEnv>()
        .get("/", (c) => landing(c))
        .post("/rooms", async (c) => {
            const name = textOf((await c.req.formData()).get("name"));
            const created = await rooms.create(name, (await loginOf(c)).unwrapOr(undefined));
            if (created.isErr()) {
                switch (created.error.kind) {
                    case "invalidRoomName":
                        return landing(c, { name, reason: created.error.reason });
                    default:
                        return created.error.kind satisfies never;
                }
            }
            return c.redirect(wallUrl(created.value), 303);
        })
        // Takes a Room off the Modeler's own list. It asks nothing of the Room, which may let them in no more.
        .use("/visited-rooms/*", postedFromHere(publicUrl))
        .post("/visited-rooms/take-off", async (c) => {
            if (!login) return notFound(c);
            const entry = textOf((await c.req.formData()).get("entry"));
            const modeler = await loginOf(c);
            if (modeler.isSome() && isVisitEntry(entry)) (await rooms.forgetVisit(entry, modeler.value)).unwrap();
            return c.redirect(APP, 303);
        })
        .get("/page.js", (c) => c.body(SCRIPT, 200, { "Content-Type": "text/javascript" }))
        .get("/wall.js", (c) => c.body(WALL_SCRIPT, 200, { "Content-Type": "text/javascript" }))
        .get("/room.js", (c) => c.body(ROOM_SCRIPT, 200, { "Content-Type": "text/javascript" }))
        .get("/bounded-contexts.js", (c) => c.body(BOUNDED_CONTEXTS_SCRIPT, 200, { "Content-Type": "text/javascript" }))
        .get("/htmx.min.js", (c) => c.body(HTMX, 200, { "Content-Type": "text/javascript" }))
        // The Blueprint's schema, for readers that have no Room. The schemas of older versions stay here too.
        .get("/schemas/blueprint/:file{[123456]\\.json}", (c) =>
            c.body(BLUEPRINT_SCHEMAS[c.req.param("file")]!, 200, { "Content-Type": "application/json; charset=utf-8" }),
        )
        .route("/invite", inviteRoutes({ rooms, isLoginOn, loginOf, publicUrl, now }))
        // Before every route of a Room. Keep new ones below a Room's URL, so that this covers them.
        .use("/rooms/:room/*", onlyWhoMayEnter)
        .route("/rooms/:room/models/:model", model)
        .route("/rooms/:room/walls/:wall", wall)
        .route("/rooms/:room", room)
        // Before every route below a read-only link. Only what reads may come here: no route that changes something.
        .use("/read/:secret/*", onlyByReadOnlyLink)
        .route("/read/:secret/models/:model", readingModel)
        .route("/read/:secret/walls/:wall", readingWall)
        .get("/read/:secret", (c) => c.redirect(wallBy(c.var.way, FIRST_WALL), 302));

    return (
        new Hono()
            // The server's root sends a browser to Dictastorm, so that http://localhost:3000 still
            // works. So does APP with a slash at its end, as a proxy or a Modeler may write it.
            .get("/", (c) => c.redirect(APP, 302))
            .get(`${APP}/`, (c) => c.redirect(APP, 302))
            .route(APP, underApp)
            .route(
                "/",
                login?.agents
                    ? agentRoutes({
                          ...login.agents,
                          loginOf,
                          publicUrl,
                          now,
                          serve: agentTools({ models, blueprints, agents: login.agents.service }),
                      })
                    : new Hono(),
            )
            .route(loginUrl(), login ? loginRoutes(login, publicUrl, loggedIn, browserName) : new Hono())
            .route(adminUrl, admin ? adminRoutes(admin, BROKEN) : new Hono())
            .notFound(notFound)
            .onError((err, c) => {
                // A request that Hono itself refused, such as a form that another site posted.
                if (err instanceof HTTPException) return err.getResponse();
                // Bugs and broken infrastructure (ADR 0010). htmx 4 swaps a 5xx response like any other.
                console.error(`${routeOf(c)} failed:`, forLog(err));
                if (c.req.header("HX-Request")) return intoStatusLine(c, 500, BROKEN);
                // Analytics would get the URL of the page, and with it an invite link or what an agent asked for.
                const isUntracked = [openInviteUrl, connectAgentUrl].some((url) => c.req.path.startsWith(url));
                return c.html(
                    <ErrorPage message={BROKEN} plausibleScriptUrl={isUntracked ? undefined : plausibleScriptUrl} />,
                    500,
                );
            })
    );
}
