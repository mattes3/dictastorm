// The agents of a Room (#172, ADR 0038): coding agents that Modelers add and connect. Pure.

import { Err, Ok, type Result } from "ts-results-es";
import { isRoomId } from "./room";

export const AGENT_NAME_MAX = 40;

export type AgentNameError = { kind: "invalidAgentName"; reason: "empty" | "tooLong" | "taken" };

/** Another agent of the Room has the name. */
export const AGENT_NAME_TAKEN: AgentNameError = { kind: "invalidAgentName", reason: "taken" };

/** No Room has this agent, or not any more. */
export type NoAgent = { kind: "noAgent" };

export const NO_AGENT: NoAgent = { kind: "noAgent" };

/** Another Modeler added the agent, so only they can allow it. */
export type NotYourAgent = { kind: "notYourAgent" };

export const NOT_YOUR_AGENT: NotYourAgent = { kind: "notYourAgent" };

/** What the request brings doesn't show that it comes from this agent, or its connection has ended. */
export type NotConnected = { kind: "notConnected" };

export const NOT_CONNECTED: NotConnected = { kind: "notConnected" };

/** A coding agent that a Modeler added to a Room. */
export interface Agent {
    /** Stays the same when the agent is connected again. Its Agent address has it, so it is no secret. */
    id: string;
    /** The ID of its Room. Neither the agent nor its address ever gets it. */
    room: string;
    /** The ID of the Login of the Modeler who added it. */
    login: string;
    name: string;
    /** False until the Modeler has allowed it and it has come back. */
    isConnected: boolean;
}

/** The name of an agent as kept: trimmed, 1 to 40 characters, and unique among the Room's agents, ignoring case. */
export function agentName(raw: string, agents: Pick<Agent, "name">[]): Result<string, AgentNameError> {
    const name = raw.trim();
    if (!name) return Err({ kind: "invalidAgentName", reason: "empty" });
    if (name.length > AGENT_NAME_MAX) return Err({ kind: "invalidAgentName", reason: "tooLong" });
    const lower = name.toLowerCase();
    if (agents.some((a) => a.name.toLowerCase() === lower)) return Err(AGENT_NAME_TAKEN);
    return Ok(name);
}

/** Whether a string can be the ID of an agent, which has the form of a Room's ID; anything else is not looked up. */
export const isAgentId = isRoomId;
