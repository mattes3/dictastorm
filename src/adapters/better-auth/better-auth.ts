// The logins of Modelers, kept by Better Auth in Postgres (#149, ADR 0030), and what it needs for the connections of
// agents (#172), which are in `agents.ts`. Its words "user", "account" and "session" stay in this folder. None of its own
// endpoints is mounted: the routes in `web/login-routes.ts` and `web/agent-routes.ts` come here through interfaces.

import { createHmac } from "node:crypto";
import { createCimdClientDiscovery } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { type ClientDiscovery, type ClientMetadataResourceFetch, oauthProvider } from "@better-auth/oauth-provider";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { emailOTP } from "better-auth/plugins/email-otp";
import { Pool, type PoolClient } from "pg";
import { AsyncResult, Err, None, Ok, type Result, Some } from "ts-results-es";
import type { AgentConnections, LoggedInModeler, Logins } from "../../application/ports";
import {
    CODE_DIGITS,
    CODE_MINUTES,
    CODE_TRIES,
    type CodeRefused,
    LOGIN_DAYS,
    mayMailCode,
    type TooManyCodes,
} from "../../domain/login";
import { type AgentAuthorization, SCOPE } from "../agent-authorization";
import { ACCESS_SECONDS, agentsOf, REUSE_SECONDS_OF_BETTER_AUTH, UNUSED_SECONDS } from "./agents";

const DAY = 24 * 60 * 60;
const HOUR = 60 * 60;

export interface LoginStore {
    logins: Logins;
    agents: AgentConnections & AgentAuthorization;
    /** Ends the connections to Postgres. */
    close(): Promise<void>;
}

interface Options {
    databaseUrl: string;
    /** `LOGIN_SECRET`. */
    secret: string;
    /** Where a browser reaches Dictastorm. With `https:`, browsers send the login over nothing else. */
    publicUrl: string;
    /** The only path that browsers send the login to. */
    path: string;
    /** The path below which agents are connected. With `publicUrl`, it is the name by which they know Dictastorm. */
    connectPath: string;
    /** Loads the document that says what an agent is. By default from the internet, and from no address inside a network. */
    fetchDocument?: ClientMetadataResourceFetch;
}

/**
 * What Better Auth knows of programs. One says what it is by the address of a document, which is loaded while a Modeler
 * connects an agent, and only then. For the OAuth tokens of an agent, a program is what the database has of it: no
 * failure to load the document may keep a connected agent out, and nobody but a Modeler can have one loaded.
 */
function programs(given: { documents: ClientMetadataResourceFetch; isForOAuthTokens: boolean }): ClientDiscovery {
    const byDocument = createCimdClientDiscovery({
        fetchClientMetadataResource: given.documents,
        metadataProfile: "mcp-2026-07-28",
        // So long a program is known without its document, if that can't be loaded for now.
        metadataStaleIfError: "24h",
    });
    return given.isForOAuthTokens ? { ...byDocument, resolve: (_, _address, known) => known } : byDocument;
}

/**
 * Better Auth as Dictastorm uses it, once for the OAuth tokens of agents and once for everything else. Exported for its
 * CLI, which writes the SQL for a migration from it; how to run that is in migration 012.
 */
export function auth({
    pool,
    secret,
    publicUrl,
    path,
    connectPath,
    fetchDocument = fetchClientMetadataResource,
    isForOAuthTokens = false,
}: Omit<Options, "databaseUrl"> & { pool: Pool; isForOAuthTokens?: boolean }) {
    const hidden = async (text: string) => hide(secret, text);
    return betterAuth({
        database: pool,
        secret,
        baseURL: publicUrl,
        basePath: connectPath,
        // It counts by IP address, which a reverse proxy hides.
        rateLimit: { enabled: false },
        // Its messages may quote what it refused. What matters to us is thrown, and logged by the web adapter.
        logger: { disabled: true },
        telemetry: { enabled: false },
        user: { modelName: "logins" },
        account: { modelName: "login_accounts" },
        session: {
            modelName: "login_sessions",
            expiresIn: LOGIN_DAYS * DAY,
            updateAge: DAY,
            // Else a login that was ended would stay valid in other processes for a while.
            cookieCache: { enabled: false },
        },
        // It keeps the email address as the key of a code, so the database gets it only hidden.
        verification: { modelName: "login_codes", storeIdentifier: { hash: hidden } },
        advanced: {
            cookiePrefix: "login",
            useSecureCookies: publicUrl.startsWith("https:"),
            defaultCookieAttributes: { path, httpOnly: true, sameSite: "lax" },
            ipAddress: { disableIpTracking: true },
        },
        plugins: [
            emailOTP({
                otpLength: CODE_DIGITS,
                expiresIn: CODE_MINUTES * 60,
                allowedAttempts: CODE_TRIES,
                storeOTP: { hash: hidden },
                sendVerificationOTP: async () => {
                    throw new Error("Codes are mailed through the port Mailer");
                },
            }),
            oauthProvider({
                loginPage: path,
                consentPage: connectPath,
                scopes: [SCOPE],
                grantTypes: ["authorization_code", "refresh_token"],
                extensions: [{ clientDiscovery: programs({ documents: fetchDocument, isForOAuthTokens }) }],
                // So OAuth tokens are random texts that only the database can check, and one that was deleted counts nowhere.
                disableJwtPlugin: true,
                // Any program may ask for any address: the Modeler who added the agent decides.
                enforcePerClientResources: false,
                accessTokenExpiresIn: ACCESS_SECONDS,
                refreshTokenExpiresIn: UNUSED_SECONDS,
                refreshTokenReuseInterval: REUSE_SECONDS_OF_BETTER_AUTH,
                silenceWarnings: { oauthAuthServerConfig: true, openidConfig: true },
                schema: {
                    oauthClient: { modelName: "agent_clients" },
                    oauthResource: { modelName: "agent_resources" },
                    oauthClientResource: { modelName: "agent_client_resources" },
                    oauthRefreshToken: { modelName: "agent_refresh_tokens" },
                    oauthAccessToken: { modelName: "agent_access_tokens" },
                    oauthConsent: { modelName: "agent_consents" },
                    oauthClientAssertion: { modelName: "agent_client_assertions" },
                },
            }),
        ],
    });
}

/** A text that only who knows the secret can compare with another one. */
const hide = (secret: string, text: string) => createHmac("sha256", secret).update(`login:${text}`).digest("base64url");

/** Any constant: codes are counted one after the other in every process, so the limits hold. */
const COUNTING = 7_204_118_904;

export function betterAuthLogins({ databaseUrl, ...options }: Options): LoginStore {
    // Better Auth's Postgres setup wants a pool of `pg`, so there is a second, small one beside that of Bun.sql.
    const pool = new Pool({ connectionString: databaseUrl, max: 5 });
    // Without this, a connection that breaks while nobody uses it would end the process.
    pool.on("error", (error: Error & { code?: string }) =>
        console.error(`A connection for the logins broke: ${error.code ?? error.name}`),
    );
    const better = auth({ pool, ...options });
    const address = (email: string) => hide(options.secret, email);

    async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
        const client = await pool.connect();
        let broken = false;
        try {
            await client.query("BEGIN");
            const result = await work(client);
            await client.query("COMMIT");
            return result;
        } catch (thrown) {
            await client.query("ROLLBACK").catch(() => {
                broken = true;
            });
            throw thrown;
        } finally {
            client.release(broken);
        }
    }

    /** Counts a code for this address and gives its number, unless the limit is reached. */
    const count = (email: string) =>
        inTransaction(async (client): Promise<Result<string, TooManyCodes>> => {
            const now = new Date();
            await client.query("SELECT pg_advisory_xact_lock($1)", [COUNTING]);
            await client.query("DELETE FROM login_code_mails WHERE mailed_at <= $1", [
                new Date(now.getTime() - HOUR * 1000),
            ]);
            const counted = await client.query<{ inAll: number; toAddress: number }>(
                `SELECT count(*)::int AS "inAll", (count(*) FILTER (WHERE address = $1))::int AS "toAddress"
                 FROM login_code_mails`,
                [address(email)],
            );
            const mayMail = mayMailCode(counted.rows[0]!);
            if (mayMail.isErr()) return mayMail;
            const added = await client.query<{ number: string }>(
                "INSERT INTO login_code_mails (address, mailed_at) VALUES ($1, $2) RETURNING number",
                [address(email), now],
            );
            return Ok(added.rows[0]!.number);
        });

    /**
     * Makes a code in place of an earlier one. Better Auth gives up when two requests for the same address do this at
     * the same moment, e.g. after a double click. Then the later one has to try again.
     */
    const newCode = async (email: string, triesLeft = 10): Promise<string> => {
        try {
            return await better.api.createVerificationOTP({ body: { email, type: "sign-in" } });
        } catch (thrown) {
            if (triesLeft === 0 || !isCrossed(thrown)) throw thrown;
            await Bun.sleep(Math.random() * 20);
            return newCode(email, triesLeft - 1);
        }
    };

    /** What Better Auth finds the code for this address by. The database has it only hidden. */
    const keyOf = (email: string) => `sign-in-otp-${email}`;

    /** Makes the code for this address worth nothing, if there is one. */
    const forgetCode = async (email: string) =>
        (await better.$context).internalAdapter.deleteVerificationByIdentifier(keyOf(email));

    const session = async (cookies: string) => {
        try {
            const { headers, response } = await better.api.getSession({
                headers: new Headers({ Cookie: cookies }),
                returnHeaders: true,
            });
            return { found: response, cookies: headers.getSetCookie() };
        } catch (thrown) {
            // It was ended in another process at the moment it was to be extended here.
            if (thrown instanceof APIError && thrown.status === "UNAUTHORIZED") return { found: null, cookies: [] };
            throw thrown;
        }
    };

    const logins: Logins = {
        issueCode: (email) =>
            new AsyncResult(count(email)).map(async (number) => ({ email, code: await newCode(email), number })),

        // Another request may have made a newer code for this address meanwhile, and that one stays. Better Auth can
        // only delete whichever there is. It keeps a code's hash, a colon and the number of wrong tries.
        withdrawCode: ({ email, code, number }) =>
            done(async () => {
                await pool.query("DELETE FROM login_codes WHERE identifier = $1 AND split_part(value, ':', 1) = $2", [
                    hide(options.secret, keyOf(email)),
                    hide(options.secret, code),
                ]);
                await pool.query("DELETE FROM login_code_mails WHERE number = $1", [number]);
            }),

        logIn: (email, code) =>
            new AsyncResult(
                better.api
                    .signInEmailOTP({ body: { email, otp: code }, headers: new Headers(), returnHeaders: true })
                    .then(
                        ({ headers, response }) =>
                            Ok({ modeler: modelerOf(response.user), cookies: headers.getSetCookie() }),
                        (thrown: unknown) => {
                            if (isRefusal(thrown)) return Err<CodeRefused>({ kind: "codeRefused" });
                            throw thrown;
                        },
                    ),
            ),

        find: (cookies) =>
            new AsyncResult(
                session(cookies).then(({ found, cookies }) =>
                    Ok({ modeler: found ? Some(modelerOf(found.user)) : None, cookies }),
                ),
            ),

        rename: (id, name) =>
            done(async () => void (await (await better.$context).internalAdapter.updateUser(id, { name }))),

        logOut: (cookies) =>
            new AsyncResult(
                session(cookies).then(async ({ found }) => {
                    // Better Auth's own log-out hides it when the login could not be ended. This throws.
                    if (found) await (await better.$context).internalAdapter.deleteSession(found.session.token);
                    const { headers } = await better.api.signOut({
                        headers: new Headers({ Cookie: cookies }),
                        returnHeaders: true,
                    });
                    return Ok(headers.getSetCookie());
                }),
            ),

        erase: ({ id, email }) =>
            done(async () => {
                await (await better.$context).internalAdapter.deleteUser(id);
                await forgetCode(email);
                await pool.query("DELETE FROM login_code_mails WHERE address = $1", [address(email)]);
            }),
    };
    const agents = agentsOf({
        pool,
        api: better.api,
        handler: auth({ pool, ...options, isForOAuthTokens: true }).handler,
        inTransaction,
        baseUrl: new URL(options.connectPath, options.publicUrl).href,
        askPath: options.connectPath,
    });
    return { logins, agents, close: () => pool.end() };
}

/** Runs something that can only fail because something is broken, which throws (ADR 0010). */
const done = (work: () => Promise<void>): AsyncResult<void, never> => new AsyncResult(work().then(() => Ok.EMPTY));

/** Better Auth has no login without a name, so none is an empty one there. */
const modelerOf = ({ id, name, email }: { id: string; name: string; email: string }): LoggedInModeler => ({
    id,
    name: name ? Some(name) : None,
    email,
});

/** What Better Auth says about a code that it doesn't take. */
const REFUSALS = ["INVALID_OTP", "OTP_EXPIRED", "TOO_MANY_ATTEMPTS"];

const isRefusal = (thrown: unknown) => thrown instanceof APIError && REFUSALS.includes(String(thrown.body?.code));

/** Whether another request replaced the code at the same moment. */
const isCrossed = (thrown: unknown) =>
    (thrown instanceof APIError && thrown.body?.code === "FAILED_TO_CREATE_VERIFICATION") ||
    (thrown instanceof Error && "code" in thrown && thrown.code === UNIQUE_VIOLATION);

const UNIQUE_VIOLATION = "23505";
