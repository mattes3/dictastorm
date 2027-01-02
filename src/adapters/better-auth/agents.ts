// The connections of agents (#172, ADR 0038), kept by Better Auth's OAuth provider in Postgres. Each Agent address is a
// "resource" there, and a program such as Claude Code a "client", which all its copies share. Tokens are random texts,
// and the database has only their hashes.
//
// What is ours here: a token belongs to an agent by `referenceId`, and it counts only while its `authorizationCodeId`,
// which all tokens of one connection share, is the agent's `connection`.

import { createHash } from "node:crypto";
import { APIError } from "better-auth/api";
import type { Pool, PoolClient } from "pg";
import { AsyncResult, None, Ok, Some } from "ts-results-es";
import type { AgentConnections } from "../../application/ports";
import { type AgentAuthorization, type AskedFor, SCOPE } from "../agent-authorization";

const DAY = 24 * 60 * 60;

/** How long an agent can go on before it has to fetch a new access token. */
export const ACCESS_SECONDS = 60 * 60;

/** An agent stays connected until it is removed. Better Auth wants a limit, so this is one that nobody reaches. */
export const UNUSED_SECONDS = 10 * 365 * DAY;

/**
 * For how long a refresh token still works after it was replaced, with the same answer: several sessions of an agent
 * share one, and may use it at the same moment.
 */
export const REUSE_SECONDS = 30;

/**
 * What Better Auth is told. After that time it would end every connection of the Modeler with the same program, in every
 * Room. It is longer than ours, so that `exchange` always comes first and ends only the one.
 */
export const REUSE_SECONDS_OF_BETTER_AUTH = 2 * REUSE_SECONDS;

/** What the query of an agent may say. The rest is ours to say, or not needed. */
const PASSED_ON = [
    "response_type",
    "client_id",
    "redirect_uri",
    "state",
    "code_challenge",
    "code_challenge_method",
] as const;

/** The parts of Better Auth's API that are used here. */
interface OAuthApi {
    oauth2Authorize(given: {
        method: "GET";
        body: Record<string, never>;
        query: Record<string, string>;
        headers: Headers;
        asResponse: true;
    }): Promise<Response>;
    oauth2Consent(given: {
        body: { accept: boolean; oauth_query: string };
        headers: Headers;
        asResponse: true;
    }): Promise<Response>;
}

interface Options {
    pool: Pool;
    api: OAuthApi;
    /** Takes a request to one of Better Auth's own endpoints. */
    handler: (request: Request) => Promise<Response>;
    inTransaction: <T>(work: (client: PoolClient) => Promise<T>) => Promise<T>;
    /** Where Better Auth thinks that its endpoints are. */
    baseUrl: string;
    /** The path to which Better Auth sends the browser when the Modeler is to be asked. */
    askPath: string;
}

/** The hash under which Better Auth keeps a token. */
const hashOf = (token: string) => createHash("sha256").update(token).digest("base64url");

const refused = (error: "invalid_grant" | "invalid_client" | "unsupported_grant_type") =>
    Response.json(
        { error },
        { status: error === "invalid_client" ? 401 : 400, headers: { "Cache-Control": "no-store" } },
    );

/** What Better Auth answers, or nothing if it refused the request. Some refusals are answers, and some are thrown. */
async function answerOf(asked: Promise<Response>): Promise<Response | undefined> {
    try {
        const response = await asked;
        if (response.status >= 500) throw new Error(`Better Auth failed with ${response.status}`);
        return response.status < 400 ? response : undefined;
    } catch (thrown) {
        if (thrown instanceof APIError && thrown.statusCode < 500) return undefined;
        throw thrown;
    }
}

export function agentsOf({
    pool,
    api,
    handler,
    inTransaction,
    baseUrl,
    askPath,
}: Options): AgentConnections & AgentAuthorization {
    const endConnection = async (client: PoolClient, connection: string) => {
        await client.query(`DELETE FROM agent_access_tokens WHERE "authorizationCodeId" = $1`, [connection]);
        await client.query(`DELETE FROM agent_refresh_tokens WHERE "authorizationCodeId" = $1`, [connection]);
    };

    /**
     * Makes the connection that this new refresh token begins the agent's only one, or says that there is no agent any
     * more. Two that begin at the same moment come one after the other, and the last one counts.
     */
    const begin = (hash: string) =>
        inTransaction(async (client) => {
            const found = await client.query<{ connection: string; agent: string; login: string }>(
                `SELECT t."authorizationCodeId" AS connection, r.id AS agent, t."userId" AS login
                 FROM agent_refresh_tokens t JOIN agent_resources r ON t.resources @> to_jsonb(r.identifier)
                 WHERE t.token = $1`,
                [hash],
            );
            const [began] = found.rows;
            if (!began) return false;
            const agents = await client.query<{ connection: string | null }>(
                "SELECT connection FROM agents WHERE id = $1 AND login = $2 FOR UPDATE",
                [began.agent, began.login],
            );
            const [agent] = agents.rows;
            if (!agent) {
                await endConnection(client, began.connection);
                return false;
            }
            if (agent.connection !== null && agent.connection !== began.connection)
                await endConnection(client, agent.connection);
            for (const table of ["agent_access_tokens", "agent_refresh_tokens"])
                await client.query(`UPDATE ${table} SET "referenceId" = $1 WHERE "authorizationCodeId" = $2`, [
                    began.agent,
                    began.connection,
                ]);
            await client.query("UPDATE agents SET connection = $1 WHERE id = $2", [began.connection, began.agent]);
            return true;
        });

    /**
     * Whether a refresh token may be replaced now. One that was replaced a while ago ends its connection, and the agent
     * has to be allowed again.
     */
    const mayRefresh = (hash: string) =>
        inTransaction(async (client) => {
            const found = await client.query<{ connection: string; isReused: boolean; counts: boolean }>(
                `SELECT t."authorizationCodeId" AS connection,
                        t.revoked IS NOT NULL AND t.revoked < now() - make_interval(secs => $2) AS "isReused",
                        a.connection = t."authorizationCodeId" AS counts
                 FROM agent_refresh_tokens t JOIN agents a ON a.id = t."referenceId"
                 WHERE t.token = $1 FOR UPDATE OF a`,
                [hash, REUSE_SECONDS],
            );
            const [token] = found.rows;
            if (!token) return false;
            if (token.counts && !token.isReused) return true;
            await endConnection(client, token.connection);
            await client.query("UPDATE agents SET connection = NULL WHERE connection = $1", [token.connection]);
            return false;
        });

    /** Forgets what no longer works, of the connection with this refresh token, and whether that one still counts. */
    const tidyUp = (hash: string) =>
        inTransaction(async (client) => {
            const found = await client.query<{ connection: string; counts: boolean }>(
                `SELECT t."authorizationCodeId" AS connection, a.connection = t."authorizationCodeId" AS counts
                 FROM agent_refresh_tokens t JOIN agents a ON a.id = t."referenceId" WHERE t.token = $1`,
                [hash],
            );
            const [token] = found.rows;
            if (!token) return false;
            // The agent was connected again while this one was being refreshed.
            if (!token.counts) {
                await endConnection(client, token.connection);
                return false;
            }
            await client.query(
                `DELETE FROM agent_access_tokens WHERE "authorizationCodeId" = $1 AND "expiresAt" < now()`,
                [token.connection],
            );
            return true;
        });

    return {
        isOf: (agent, credentials) => {
            const token = /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i.exec(credentials)?.[1];
            if (!token) return Ok(false).toAsyncResult();
            return new AsyncResult(
                pool
                    .query(
                        `SELECT 1 FROM agent_access_tokens t
                         JOIN agents a ON a.id = t."referenceId" AND a.connection = t."authorizationCodeId"
                         WHERE t.token = $1 AND a.id = $2 AND t."expiresAt" > now()`,
                        [hashOf(token), agent],
                    )
                    .then(({ rows }) => Ok(rows.length > 0)),
            );
        },

        async check({ agent, address, query, cookies }): Promise<AskedFor> {
            // Better Auth gives tokens only for an address that it knows. It goes with the agent.
            await pool.query(
                `INSERT INTO agent_resources (id, identifier, name) SELECT $1, $2, id FROM agents WHERE id = $1
                 ON CONFLICT (id) DO UPDATE SET identifier = excluded.identifier`,
                [agent, address],
            );
            const passedOn = PASSED_ON.flatMap((name) => {
                const value = query.get(name);
                return value === null ? [] : [[name, value] as const];
            });
            const asked = api.oauth2Authorize({
                method: "GET",
                body: {},
                // With `consent`, the Modeler is asked each time, also if they allowed the same program before.
                query: { ...Object.fromEntries(passedOn), scope: SCOPE, prompt: "consent", resource: address },
                headers: new Headers({ Cookie: cookies }),
                asResponse: true,
            });
            const location = (await answerOf(asked))?.headers.get("Location");
            if (!location || !URL.canParse(location, baseUrl)) return { kind: "broken" };
            const to = new URL(location, baseUrl);
            if (to.origin !== new URL(baseUrl).origin) return { kind: "sendBack", to: location };
            if (to.pathname !== askPath) return { kind: "broken" };
            return {
                kind: "toAllow",
                request: to.search.slice(1),
                vouchedFor: new URL(to.searchParams.get("client_id") ?? "").host,
                goesTo: new URL(to.searchParams.get("redirect_uri") ?? ""),
            };
        },

        async answer({ request, isAllowed, cookies }) {
            const asked = api.oauth2Consent({
                body: { accept: isAllowed, oauth_query: request },
                headers: new Headers({ Cookie: cookies }),
                asResponse: true,
            });
            const response = await answerOf(asked);
            if (!response) return None;
            const { url } = (await response.json()) as { url?: string };
            return url && new URL(url, baseUrl).origin !== new URL(baseUrl).origin ? Some(url) : None;
        },

        async exchange(form) {
            const grant = form.get("grant_type");
            if (grant !== "authorization_code" && grant !== "refresh_token") return refused("unsupported_grant_type");
            // Better Auth would load the document of a program that it doesn't know. Only a Modeler can have that done.
            const client = await pool.query(`SELECT 1 FROM agent_clients WHERE "clientId" = $1`, [
                form.get("client_id") ?? "",
            ]);
            if (client.rows.length === 0) return refused("invalid_client");
            const given = form.get("refresh_token") ?? "";
            if (grant === "refresh_token" && !(await mayRefresh(hashOf(given)))) return refused("invalid_grant");

            const response = await handler(
                new Request(`${baseUrl}/oauth2/token`, {
                    method: "POST",
                    headers: { "Content-Type": "application/x-www-form-urlencoded" },
                    body: form.toString(),
                }),
            );
            if (!response.ok) return response;
            const { refresh_token } = (await response.clone().json()) as { refresh_token?: string };
            const hash = hashOf(refresh_token ?? "");
            const counts = await (grant === "authorization_code" ? begin(hash) : tidyUp(hash));
            return counts ? response : refused("invalid_grant");
        },
    };
}
