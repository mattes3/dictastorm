// How an agent gets connected, in the words of OAuth (#172, ADR 0038). The routes in `web/agent-routes.ts` speak them
// with the agent, and `better-auth/agents.ts` implements this. Nothing outside the adapters knows of it.

import type { AsyncResult } from "ts-results-es";

/** The only scope: with it, an agent stays connected when its Modeler logs out. Every connection gets it, asked or not. */
export const SCOPE = "offline_access";

/** A request of an agent that wants to be connected, for its Modeler to allow or refuse. */
export interface AskedFor {
    /** The request as it was checked, signed and valid for 10 minutes. It comes back with the Modeler's answer. */
    request: string;
    /** The host that says what the agent is, such as `claude.ai`. The agent can't make it up. */
    vouchedFor: string;
    /** Where the browser takes the connection to. */
    goesTo: URL;
}

/** The agent asked for something wrong, and is told so there. */
export type SendBack = { kind: "sendBack"; to: string };

/** Nobody can be told but the Modeler: it isn't clear where the agent is, or the request is too old or was changed. */
export type BrokenRequest = { kind: "brokenRequest" };

export const BROKEN_REQUEST: BrokenRequest = { kind: "brokenRequest" };

export interface AgentAuthorization {
    /**
     * Checks what the agent asks for, with the query it came with. `address` is its Agent address. The Modeler who
     * added the agent has to be the one with these cookies: the check loads a document that the query names.
     */
    check(asked: {
        agent: string;
        address: string;
        query: URLSearchParams;
        cookies: string;
    }): AsyncResult<AskedFor, SendBack | BrokenRequest>;
    /** Gives where the browser takes the Modeler's answer. */
    answer(answer: { request: string; isAllowed: boolean; cookies: string }): AsyncResult<string, BrokenRequest>;
    /**
     * The endpoint for OAuth tokens. A new connection replaces the one that the agent had. An OAuth token that is used
     * again long after it was replaced ends the connection, because somebody may have copied it.
     */
    exchange(form: URLSearchParams): Promise<Response>;
}
