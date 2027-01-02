// The routes for coding agents (#172, ADR 0038): adding and removing one from the Room dialog, connecting it, and the
// Agent address. `app.tsx` mounts them only when login is switched on. An agent is connected with OAuth, and what that
// needs is behind `AgentAuthorization`. No log line here has an OAuth token.

import { type Context, Hono } from "hono";
import type { AgentService } from "../../application/agent-service";
import { type Agent, isAgentId } from "../../domain/agents";
import { type AgentAuthorization, SCOPE } from "../agent-authorization";
import { WHY_NOT_LET_IN } from "../mcp/mcp";
import type { LoginOf, Refused, RoomEnv } from "./access-routes";
import { type AgentNotAdded, AllowAgentPage, BrokenRequestPage, NoAgentPage, NotYourAgentPage } from "./agents";
import { notFound, notFromElsewhere, postedFromHere, textOf } from "./requests";
import {
    aboutAgentUrl,
    aboutConnectingUrl,
    agentAddress,
    agentTokenUrl,
    agentUrl,
    connectAgentUrl,
    connectsAgents,
    loginUrl,
} from "./urls";
import { ClosedRoomPage, RestrictedRoomPage } from "./wall";

export interface AgentDeps {
    service: AgentService;
    authorization: AgentAuthorization;
}

/** What the Room dialog says after an agent was to be added. */
export interface SayingOfAgents {
    added?: string;
    agentRefused?: { name: string; reason: AgentNotAdded };
}

/** The routes below a Room's URL. `answer` is the Room dialog's body, and `notOpen` tells whoever doesn't get in. */
export function agentsInRoomRoutes({
    service,
    loginOf,
    publicUrl,
    answer,
    notOpen,
}: Pick<AgentDeps, "service"> & {
    loginOf: LoginOf;
    publicUrl: string;
    answer: (c: Context, id: string, saying?: SayingOfAgents) => Promise<Response>;
    notOpen: (c: Context, error: Refused) => Promise<Response>;
}) {
    const fromHere = postedFromHere(publicUrl);
    return new Hono<RoomEnv>()
        .post("/agents", fromHere, async (c) => {
            const name = textOf((await c.req.formData()).get("name"));
            const added = await service.add(c.var.id, await loginOf(c), name);
            if (added.isOk()) return answer(c, c.var.id, { added: added.value });
            switch (added.error.kind) {
                case "notFound":
                case "roomClosed":
                case "roomRestricted":
                    return notOpen(c, added.error);
                case "notLoggedIn":
                    return answer(c, c.var.id, { agentRefused: { name, reason: "notLoggedIn" } });
                case "invalidAgentName":
                    return answer(c, c.var.id, { agentRefused: { name, reason: added.error.reason } });
                default:
                    return added.error satisfies never;
            }
        })
        .post("/agents/:agent/remove", fromHere, async (c) => {
            const removed = await service.remove(c.var.id, await loginOf(c), c.req.param("agent"));
            return removed.isOk() ? answer(c, c.var.id) : notOpen(c, removed.error);
        });
}

/** The routes outside of any Room, from the server's root. */
export function agentRoutes({
    service,
    authorization,
    loginOf,
    publicUrl,
    now,
    serve,
}: AgentDeps & {
    loginOf: LoginOf;
    publicUrl: string;
    now: () => Date;
    /** Answers a call of an agent that was let in. */
    serve: (agent: Agent, request: Request) => Promise<Response>;
}) {
    /** The ID of the agent that a request to connect names by its address, or none of our form. */
    const agentIn = (query: URLSearchParams): string => {
        const address = query.get("resource") ?? "";
        const start = agentAddress(publicUrl, "");
        return address.startsWith(start) ? address.slice(start.length) : "";
    };

    /** The agent, if whoever asks may allow it, or the page that says why not. */
    async function toAllow(c: Context, agent: string, login: string) {
        const found = await service.toAllow(agent, login);
        if (found.isOk()) return found.value;
        switch (found.error.kind) {
            case "noAgent":
                return c.html(NoAgentPage(), 404);
            case "notYourAgent":
                return c.html(NotYourAgentPage(), 403);
            case "roomClosed":
                return c.html(ClosedRoomPage({ closedAt: found.error.closedAt, now: now() }), 403);
            case "roomRestricted":
                return c.html(RestrictedRoomPage({ login: "loggedIn" }), 403);
            default:
                return found.error satisfies never;
        }
    }

    const connecting = new Hono()
        .use(async (c, next) => {
            await next();
            c.header("Cache-Control", "no-store");
            // With `no-referrer`, browsers would hide from us where the answer was posted from.
            c.header("Referrer-Policy", "same-origin");
            // No other site can show the page in a frame, and have the Modeler press Allow without seeing it.
            c.header("Content-Security-Policy", "frame-ancestors 'none'");
        })
        .get("/", async (c) => {
            const { pathname, search, searchParams } = new URL(c.req.url);
            const agent = agentIn(searchParams);
            if (!isAgentId(agent) || !(await service.exists(agent)).unwrap()) return c.html(NoAgentPage(), 404);
            const login = await loginOf(c);
            if (login.isNone()) return c.redirect(loginUrl(pathname + search), 303);
            const allowable = await toAllow(c, agent, login.value);
            if (allowable instanceof Response) return allowable;
            const asked = await authorization.check({
                agent,
                address: agentAddress(publicUrl, agent),
                query: searchParams,
                cookies: c.req.header("Cookie") ?? "",
            });
            if (asked.isOk()) {
                const { agent, roomName } = allowable;
                return c.html(
                    AllowAgentPage({
                        ...asked.value,
                        agent: agent.name,
                        room: roomName,
                        isConnected: agent.isConnected,
                    }),
                );
            }
            switch (asked.error.kind) {
                case "sendBack":
                    return c.redirect(asked.error.to, 303);
                case "brokenRequest":
                    return c.html(BrokenRequestPage(), 400);
                default:
                    return asked.error satisfies never;
            }
        })
        .post("/", postedFromHere(publicUrl), async (c) => {
            const form = await c.req.formData();
            const request = textOf(form.get("request"));
            const login = await loginOf(c);
            if (login.isNone()) return c.html(BrokenRequestPage(), 400);
            const allowable = await toAllow(c, agentIn(new URLSearchParams(request)), login.value);
            if (allowable instanceof Response) return allowable;
            const to = await authorization.answer({
                request,
                isAllowed: textOf(form.get("answer")) === "allow",
                cookies: c.req.header("Cookie") ?? "",
            });
            return to.isOk() ? c.redirect(to.value, 303) : c.html(BrokenRequestPage(), 400);
        });

    return (
        new Hono()
            .route(connectAgentUrl, connecting)
            .post(agentTokenUrl, async (c) => authorization.exchange(new URLSearchParams(await c.req.text())))
            .get(aboutConnectingUrl, (c) =>
                c.json({
                    issuer: connectsAgents(publicUrl),
                    authorization_endpoint: connectsAgents(publicUrl),
                    token_endpoint: new URL(agentTokenUrl, publicUrl).href,
                    scopes_supported: [SCOPE],
                    response_types_supported: ["code"],
                    grant_types_supported: ["authorization_code", "refresh_token"],
                    token_endpoint_auth_methods_supported: ["none"],
                    code_challenge_methods_supported: ["S256"],
                    client_id_metadata_document_supported: true,
                    authorization_response_iss_parameter_supported: true,
                }),
            )
            .get(aboutAgentUrl(":agent"), async (c) => {
                const agent = c.req.param("agent") ?? "";
                if (!isAgentId(agent) || !(await service.exists(agent)).unwrap()) return notFound(c);
                return c.json({
                    resource: agentAddress(publicUrl, agent),
                    authorization_servers: [connectsAgents(publicUrl)],
                    scopes_supported: [SCOPE],
                    bearer_methods_supported: ["header"],
                });
            })
            // The Agent address. Each call is checked here, and then MCP answers it (#173).
            .post(agentUrl(":agent"), notFromElsewhere(publicUrl), async (c) => {
                c.header("Cache-Control", "no-store");
                const agent = c.req.param("agent") ?? "";
                if (!isAgentId(agent)) return notFound(c);
                const checked = await service.check(agent, c.req.header("Authorization") ?? "");
                if (checked.isOk()) return serve(checked.value, c.req.raw);
                switch (checked.error.kind) {
                    case "noAgent":
                        return c.json({ error: WHY_NOT_LET_IN.noAgent }, 404);
                    case "notConnected":
                        c.header(
                            "WWW-Authenticate",
                            `Bearer resource_metadata="${new URL(aboutAgentUrl(agent), publicUrl).href}"`,
                        );
                        return c.json({ error: "This agent is not connected." }, 401);
                    case "roomClosed":
                    case "roomRestricted":
                        return c.json({ error: WHY_NOT_LET_IN[checked.error.kind] }, 403);
                    default:
                        return checked.error satisfies never;
                }
            })
            // Programs ask here for a stream with news, or to end a session. There is neither.
            .on(["GET", "DELETE"], agentUrl(":agent"), (c) =>
                c.text("This address is for a coding agent.", 405, { Allow: "POST" }),
            )
    );
}
