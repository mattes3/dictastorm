// The agents of a Room (#172, ADR 0038): adding, listing and removing them, who may allow one, and whether a request
// comes from one that may enter. `login` is the ID of a Modeler's Login, and `None` is somebody who isn't logged in.
// Restricting a Room and removing an invited Modeler, in `invitations.ts`, remove agents too.

import { type AsyncResult, Err, Ok, type Option, Some } from "ts-results-es";
import {
    type Agent,
    type AgentNameError,
    agentName,
    NO_AGENT,
    NOT_CONNECTED,
    NOT_YOUR_AGENT,
    type NoAgent,
    type NotConnected,
    type NotYourAgent,
} from "../domain/agents";
import { NOT_LOGGED_IN, type NotLoggedIn, type RoomRestricted } from "../domain/invitations";
import type { Room, RoomClosed } from "../domain/room";
import { admit, admitInTurn } from "./invitations";
import { type NotOpen, openRoom } from "./open-room";
import type { AgentConnections, ForReading, InTransaction, Transactions } from "./ports";
import { randomId } from "./random-id";

/** An agent, as everyone in the Room sees it. */
export interface AgentInRoom extends Pick<Agent, "id" | "name" | "isConnected"> {
    /** Whether whoever asks added it. */
    isYours: boolean;
}

export interface AgentServiceDeps {
    transactions: Transactions;
    connections: AgentConnections;
    /** A fresh ID: 22 base64url characters from 128 random bits. */
    newAgentId?: () => string;
    now?: () => Date;
}

export type AgentService = ReturnType<typeof agentService>;

export function agentService({
    transactions,
    connections,
    newAgentId = randomId,
    now = () => new Date(),
}: AgentServiceDeps) {
    const find = ({ agents }: Pick<ForReading, "agents">, id: string): AsyncResult<Agent, NoAgent> =>
        agents.find(id).andThen((found) => found.toResult(NO_AGENT));

    /** The Room of the agent, if it is open and the agent's Modeler may enter it as it is now. */
    const roomOf = (
        { rooms, invitations }: Pick<ForReading, "rooms" | "invitations">,
        agent: Agent,
    ): AsyncResult<Room, NoAgent | RoomClosed | RoomRestricted> =>
        openRoom(rooms, agent.room)
            .andThen((room) => admit(invitations, room, Some(agent.login)))
            // An erased Room takes its agents along.
            .mapErr((error) => (error.kind === "notFound" ? NO_AGENT : error));

    return {
        /** The agents of a Room that whoever asks may enter, the one added first coming first. */
        inRoom(room: string, login: Option<string>): AsyncResult<AgentInRoom[], never> {
            return transactions.read(({ agents }) =>
                agents.inRoom(room).map((found) =>
                    found.map(({ id, name, isConnected, login: owner }) => ({
                        id,
                        name,
                        isConnected,
                        isYours: login.isSome() && login.value === owner,
                    })),
                ),
            );
        },

        /** Adds an agent for a logged-in Modeler, and gives its ID. It isn't connected yet. */
        add(
            room: string,
            login: Option<string>,
            name: string,
        ): AsyncResult<string, NotOpen | RoomRestricted | NotLoggedIn | AgentNameError> {
            if (login.isNone()) return Err(NOT_LOGGED_IN).toAsyncResult();
            const id = newAgentId();
            return transactions.run((tx) =>
                admitInTurn(tx, room, login)
                    .andThen(() => tx.agents.inRoom(room))
                    .andThen((agents) => agentName(name, agents))
                    .andThen((name) => tx.agents.add({ id, room, login: login.value, name }, now()))
                    .andThen((isAdded) => (isAdded ? Ok(id) : Err(NOT_LOGGED_IN))),
            );
        },

        /** Removes an agent. Whoever may enter the Room may do that, also without a login. */
        remove(room: string, login: Option<string>, id: string): AsyncResult<void, NotOpen | RoomRestricted> {
            return transactions.run((tx) => admitInTurn(tx, room, login).map(() => tx.agents.remove(room, id)));
        },

        /** Whether there is an agent with this ID. */
        exists(id: string): AsyncResult<boolean, never> {
            return transactions.read(({ agents }) => agents.find(id).map((found) => found.isSome()));
        },

        /**
         * The agent and the name of its Room, for the Modeler with this Login to allow it. Anybody but the one who
         * added it learns neither name.
         */
        toAllow(
            id: string,
            login: string,
        ): AsyncResult<{ agent: Agent; roomName: string }, NoAgent | NotYourAgent | RoomClosed | RoomRestricted> {
            return transactions.read((repositories) =>
                find(repositories, id)
                    .andThen((agent) => (agent.login === login ? Ok(agent) : Err(NOT_YOUR_AGENT)))
                    .andThen((agent) => roomOf(repositories, agent).map(({ name }) => ({ agent, roomName: name }))),
            );
        },

        /**
         * The agent that a request to its Agent address comes from, or why it is refused. `credentials` is what the
         * request brings to prove that. It is asked anew for each call, so an agent that was removed is refused at
         * its next one, in every process.
         */
        check(
            id: string,
            credentials: string,
        ): AsyncResult<Agent, NoAgent | NotConnected | RoomClosed | RoomRestricted> {
            return transactions.read((repositories) =>
                find(repositories, id)
                    .andThen((agent) =>
                        connections.isOf(id, credentials).andThen((isOf) => (isOf ? Ok(agent) : Err(NOT_CONNECTED))),
                    )
                    .andThen((agent) => roomOf(repositories, agent).map(() => agent)),
            );
        },

        /**
         * Whether an agent that `check` let in may still enter its Room, for the transaction of a change that it makes.
         * That has the Room's turn, and so has whoever removes an agent there or restricts the Room, so none of this
         * happens before the transaction ends.
         */
        mayEnter:
            ({ id }: Pick<Agent, "id">) =>
            (tx: InTransaction): AsyncResult<Room, NoAgent | RoomClosed | RoomRestricted> =>
                find(tx, id).andThen((agent) => roomOf(tx, agent)),
    };
}
