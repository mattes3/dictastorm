// The connections of agents (#172, ADR 0038), kept by Better Auth's OAuth provider in Postgres. Each Agent address is a
// "resource" there, and a program such as Claude Code a "client", which all its copies share.
//
// A "token" in this file is an OAuth token, never one of an LLM. OAuth tokens are random texts, and the database has only
// their hashes.
//
// What is ours here: a token belongs to an agent by `referenceId`, and it counts only while its `authorizationCodeId`,
// which all tokens of one connection share, is the agent's `connection`.

import { createHash } from "node:crypto";
import { APIError } from "better-auth/api";
import type { Pool, PoolClient } from "pg";
import { AsyncResult, Err, Ok, type Result } from "ts-results-es";
import type { AgentConnections } from "../../application/ports";
import {
    type AgentAuthorization,
    type AskedFor,
    BROKEN_REQUEST,
    type BrokenRequest,
    SCOPE,
    type SendBack,
} from "../agent-authorization";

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

/** How often, and after how many milliseconds, to ask again for a session that refreshed just after another one. */
const AGAIN = { times: 5, after: 100 };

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

/** What the form of an agent that fetches OAuth tokens may say. Better Auth gets nothing else, which it might refuse. */
const IN_FORM = [
    "grant_type",
    "client_id",
    "code",
    "code_verifier",
    "redirect_uri",
    "refresh_token",
    "scope",
    "resource",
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
    /** Takes a request to Better Auth's endpoint for OAuth tokens. It loads no document. */
    handler: (request: Request) => Promise<Response>;
    inTransaction: <T>(work: (client: PoolClient) => Promise<T>) => Promise<T>;
    /** Where Better Auth thinks that its endpoints are. */
    baseUrl: string;
    /** The path to which Better Auth sends the browser when the Modeler is to be asked. */
    askPath: string;
}

/** The hash under which Better Auth keeps an OAuth token. */
const hashOf = (token: string) => createHash("sha256").update(token).digest("base64url");

type Refusal =
    | "invalid_request"
    | "invalid_grant"
    | "invalid_client"
    | "invalid_scope"
    | "invalid_target"
    | "unsupported_grant_type";

const refused = (error: Refusal) =>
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

    /** Ends this connection, and the agent is not connected any more, unless it has a newer one. */
    const disconnect = async (client: PoolClient, connection: string) => {
        await endConnection(client, connection);
        await client.query("UPDATE agents SET connection = NULL WHERE connection = $1", [connection]);
    };

    /**
     * Makes what changes the connection of this refresh token's agent come one after the other. Not `FOR UPDATE`: that
     * would also wait for Better Auth, which may be adding an OAuth token that we are about to delete.
     */
    const takeTurn = (client: PoolClient, hash: string) =>
        client.query(
            `SELECT 1 FROM agents WHERE id = (SELECT "referenceId" FROM agent_refresh_tokens WHERE token = $1)
             FOR NO KEY UPDATE`,
            [hash],
        );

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
                "SELECT connection FROM agents WHERE id = $1 AND login = $2 FOR NO KEY UPDATE",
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
     * Why a refresh token may not be replaced now, if so. What is wrong with the request itself is found first, because
     * Better Auth checks it only after this, and such a request must change nothing.
     *
     * If the token was replaced a while ago and nothing newer was used since, the agent never got the answer, e.g. because
     * its laptop went to sleep: then it starts from this token again, and what it missed is gone. If something newer was
     * used, be it a refresh token or an access token, somebody may have copied this one: that ends the connection, and the
     * agent has to be allowed again. It may also have been a late session of the same agent, but we can't tell.
     */
    const mayRefresh = (form: URLSearchParams): Promise<Result<void, Refusal>> =>
        inTransaction(async (client) => {
            const hash = hashOf(form.get("refresh_token") ?? "");
            // Before the token is read, so that who had to wait sees what the one before did to it.
            await takeTurn(client, hash);
            const found = await client.query<{
                id: string;
                program: string;
                resources: string[];
                connection: string;
                isReused: boolean;
                isNewest: boolean;
                counts: boolean;
            }>(
                `SELECT t.id, t."clientId" AS program, t.resources, t."authorizationCodeId" AS connection,
                        NOT EXISTS (SELECT 1 FROM agent_refresh_tokens o WHERE o.id <> t.id
                            AND o."authorizationCodeId" = t."authorizationCodeId" AND o.revoked >= t.revoked) AS "isNewest",
                        t.revoked IS NOT NULL AND t.revoked < $2 AS "isReused",
                        a.connection = t."authorizationCodeId" AS counts
                 FROM agent_refresh_tokens t JOIN agents a ON a.id = t."referenceId"
                 WHERE t.token = $1`,
                // By our clock, as Better Auth wrote the time by it too. That of Postgres may be another one.
                [hash, new Date(Date.now() - REUSE_SECONDS * 1000)],
            );
            const [token] = found.rows;
            if (!token || token.program !== form.get("client_id")) return Err("invalid_grant");
            const scopes = form.get("scope")?.split(" ") ?? [];
            if (!scopes.every((scope) => scope === SCOPE)) return Err("invalid_scope");
            if (!form.getAll("resource").every((address) => token.resources.includes(address)))
                return Err("invalid_target");
            if (token.counts && !token.isReused) return Ok.EMPTY;
            if (token.counts && token.isNewest) {
                await client.query(`DELETE FROM agent_access_tokens WHERE "authorizationCodeId" = $1`, [
                    token.connection,
                ]);
                // Asked while deleting, so that an access token can't get in unseen in between.
                const missed = await client.query<{ arrived: boolean }>(
                    `DELETE FROM agent_refresh_tokens WHERE "authorizationCodeId" = $1 AND revoked IS NULL
                     RETURNING arrived`,
                    [token.connection],
                );
                if (!missed.rows.some(({ arrived }) => arrived)) {
                    await client.query(
                        `UPDATE agent_refresh_tokens SET revoked = NULL, "rotatedAt" = NULL,
                            "rotationReplayResponse" = NULL, "rotationReplayExpiresAt" = NULL WHERE id = $1`,
                        [token.id],
                    );
                    return Ok.EMPTY;
                }
            }
            await disconnect(client, token.connection);
            return Err("invalid_grant");
        });

    /** Forgets what no longer works, of the connection with this refresh token, and whether that one still counts. */
    const tidyUp = (hash: string) =>
        inTransaction(async (client) => {
            await takeTurn(client, hash);
            const found = await client.query<{ connection: string; counts: boolean; isSplit: boolean }>(
                `SELECT t."authorizationCodeId" AS connection, a.connection = t."authorizationCodeId" AS counts,
                        1 < (SELECT count(*) FROM agent_refresh_tokens o
                            WHERE o."authorizationCodeId" = t."authorizationCodeId" AND o.revoked IS NULL) AS "isSplit"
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
            // An old token and its successor were used at the same moment, and each got new ones. Better Auth replaces a
            // token after `mayRefresh`, so only now it shows. One of the two may be a copy.
            if (token.isSplit) {
                await disconnect(client, token.connection);
                return false;
            }
            await client.query(
                `DELETE FROM agent_access_tokens WHERE "authorizationCodeId" = $1 AND "expiresAt" < now()`,
                [token.connection],
            );
            return true;
        });

    /** Better Auth keeps its last answers, encrypted, for who asks again. This deletes those that don't count any more. */
    const forgetAnswers = () =>
        pool.query(
            `UPDATE agent_refresh_tokens SET "rotationReplayResponse" = NULL WHERE id IN (
                SELECT id FROM agent_refresh_tokens
                WHERE "rotationReplayResponse" IS NOT NULL AND "rotationReplayExpiresAt" < $1
                FOR UPDATE SKIP LOCKED)`,
            [new Date()],
        );

    /** Better Auth deletes the OAuth tokens of a code that comes a second time. Then its connection has ended. */
    const endIfWithoutTokens = (connection: string) =>
        pool.query(
            `UPDATE agents SET connection = NULL WHERE connection = $1
                AND NOT EXISTS (SELECT 1 FROM agent_refresh_tokens WHERE "authorizationCodeId" = $1)`,
            [connection],
        );

    /** Whether this access token gets this agent in. The first time, it is kept that the agent has it. */
    const getsIn = async (token: string, agent: string) => {
        const found = await pool.query<{ refresh: string; arrived: boolean }>(
            `SELECT r.id AS refresh, r.arrived FROM agent_access_tokens t
             JOIN agents a ON a.id = t."referenceId" AND a.connection = t."authorizationCodeId"
             JOIN agent_refresh_tokens r ON r.id = t."refreshId"
             WHERE t.token = $1 AND a.id = $2 AND t."expiresAt" > now()`,
            [hashOf(token), agent],
        );
        const [access] = found.rows;
        if (!access || access.arrived) return access !== undefined;
        // If it was deleted meanwhile, the agent is out.
        const kept = await pool.query("UPDATE agent_refresh_tokens SET arrived = true WHERE id = $1", [access.refresh]);
        return kept.rowCount === 1;
    };

    const check = async ({
        agent,
        address,
        query,
        cookies,
    }: Parameters<AgentAuthorization["check"]>[0]): Promise<Result<AskedFor, SendBack | BrokenRequest>> => {
        // Better Auth gives OAuth tokens only for an address that it knows. It goes with the agent.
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
        if (!location || !URL.canParse(location, baseUrl)) return Err(BROKEN_REQUEST);
        const to = new URL(location, baseUrl);
        if (to.origin !== new URL(baseUrl).origin) return Err({ kind: "sendBack" as const, to: location });
        if (to.pathname !== askPath) return Err(BROKEN_REQUEST);
        return Ok({
            request: to.search.slice(1),
            vouchedFor: new URL(to.searchParams.get("client_id") ?? "").host,
            goesTo: new URL(to.searchParams.get("redirect_uri") ?? ""),
        });
    };

    const answer = async ({
        request,
        isAllowed,
        cookies,
    }: Parameters<AgentAuthorization["answer"]>[0]): Promise<Result<string, BrokenRequest>> => {
        const asked = api.oauth2Consent({
            body: { accept: isAllowed, oauth_query: request },
            headers: new Headers({ Cookie: cookies }),
            asResponse: true,
        });
        const response = await answerOf(asked);
        if (!response) return Err(BROKEN_REQUEST);
        const { url } = (await response.json()) as { url?: string };
        return url && new URL(url, baseUrl).origin !== new URL(baseUrl).origin ? Ok(url) : Err(BROKEN_REQUEST);
    };

    return {
        isOf: (agent, credentials) => {
            const token = /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i.exec(credentials)?.[1];
            if (!token) return Ok(false).toAsyncResult();
            return new AsyncResult(getsIn(token, agent).then((isIn) => Ok(isIn)));
        },

        check: (asked) => new AsyncResult(check(asked)),
        answer: (given) => new AsyncResult(answer(given)),

        async exchange(given) {
            const form = new URLSearchParams(
                IN_FORM.flatMap((name) => given.getAll(name).map((value) => [name, value])),
            );
            // We read the first value of a field and Better Auth the last, so a second one would get past our checks.
            // Only `resource` may be repeated, and both read all of it.
            if (IN_FORM.some((name) => name !== "resource" && form.getAll(name).length > 1))
                return refused("invalid_request");
            const grant = form.get("grant_type");
            if (grant !== "authorization_code" && grant !== "refresh_token") return refused("unsupported_grant_type");
            const client = await pool.query(`SELECT 1 FROM agent_clients WHERE "clientId" = $1`, [
                form.get("client_id") ?? "",
            ]);
            if (client.rows.length === 0) return refused("invalid_client");
            if (grant === "refresh_token") {
                const allowed = await mayRefresh(form);
                if (allowed.isErr()) return refused(allowed.error);
            }

            const ask = () =>
                handler(
                    new Request(`${baseUrl}/oauth2/token`, {
                        method: "POST",
                        headers: { "Content-Type": "application/x-www-form-urlencoded" },
                        body: form.toString(),
                    }),
                );
            let response = await ask();
            // Another session may have used the token at the same moment. Its answer is there for this one in no time.
            for (let i = 0; grant === "refresh_token" && response.status === 400 && i < AGAIN.times; i++) {
                await Bun.sleep(AGAIN.after);
                response = await ask();
            }
            if (!response.ok) {
                if (grant === "authorization_code") await endIfWithoutTokens(hashOf(form.get("code") ?? ""));
                return response;
            }
            await forgetAnswers();
            const { refresh_token } = (await response.clone().json()) as { refresh_token?: string };
            const hash = hashOf(refresh_token ?? "");
            const counts = await (grant === "authorization_code" ? begin(hash) : tidyUp(hash));
            return counts ? response : refused("invalid_grant");
        },
    };
}
