// The pages on which a Modeler allows a coding agent, and the part of the Room dialog that lists the agents (#172). Pure,
// like wall.tsx. No page here loads Plausible: their URLs hold what the agent asked for.

import type { AgentInRoom } from "../../application/agent-service";
import { AGENT_NAME_MAX, type AgentNameError } from "../../domain/agents";
import type { LoginState } from "./login";
import { agentsUrl, connectAgentUrl, loginUrl, removeAgentUrl, roomUrl } from "./urls";
import { Shell } from "./wall";

/** Why an agent was not added. */
export type AgentNotAdded = AgentNameError["reason"] | "notLoggedIn";

const NOT_ADDED: Record<AgentNotAdded, string> = {
    empty: "Give the agent a name.",
    tooLong: `The name of an agent has at most ${AGENT_NAME_MAX} characters.`,
    taken: "Another agent in this Room has this name.",
    notLoggedIn: "Log in to add an agent.",
};

/** An agent in the Room dialog, with its Agent address. */
export interface ShownAgent extends AgentInRoom {
    address: string;
}

export interface AgentsProps {
    room: string;
    agents: ShownAgent[];
    login: Exclude<LoginState, "switchedOff">;
    /** The ID of the agent that was just added: then its address stands there to read. */
    added?: string;
    /** A name that was refused, and why. */
    refused?: { name: string; reason: AgentNotAdded };
}

/** The agents of the Room, and adding one. Each form answers with the dialog's body, as `swaps` says. */
export const Agents = ({ room, agents, login, added, refused, swaps }: AgentsProps & { swaps: object }) => {
    const isNew = agents.find((a) => a.id === added);
    return (
        <>
            <p>
                A coding agent, such as Claude Code, can work with this Room. Each one has a name and an Agent address.
            </p>
            {agents.length > 0 && (
                <ul>
                    {agents.map((agent) => (
                        <li>
                            <form hx-post={removeAgentUrl(room, agent.id)} {...swaps}>
                                <span class="invited">
                                    {agent.name}
                                    {!agent.isConnected && <span class="count"> not connected yet</span>}
                                </span>
                                {agent.isYours && (
                                    <button type="button" data-copy-link={agent.address}>
                                        Copy Agent address
                                    </button>
                                )}
                                <button type="submit" aria-label={`Remove ${agent.name}`}>
                                    Remove
                                </button>
                            </form>
                        </li>
                    ))}
                </ul>
            )}
            {isNew && (
                <p class="note" role="status">
                    {isNew.name} was added. Give your coding agent this address: <code>{isNew.address}</code> It then
                    opens Dictastorm in your browser, where you allow it. The address is no secret: only you can allow
                    the agent.
                </p>
            )}
            {login === "loggedIn" ? (
                <form hx-post={agentsUrl(room)} {...swaps}>
                    <input
                        id="room-dialog-agent"
                        name="name"
                        value={refused?.name ?? ""}
                        required
                        maxlength={AGENT_NAME_MAX}
                        autocomplete="off"
                        aria-label="Name of the agent"
                        placeholder="Name, such as Anna's laptop"
                        aria-invalid={refused ? "true" : undefined}
                        aria-describedby={refused ? "room-dialog-agent-refused" : undefined}
                    />
                    <button type="submit">Add agent</button>
                    {refused && (
                        <p id="room-dialog-agent-refused" class="error">
                            {NOT_ADDED[refused.reason]}
                        </p>
                    )}
                </form>
            ) : (
                <p>
                    <a href={loginUrl(roomUrl(room))}>Log in</a> to add an agent.
                </p>
            )}
        </>
    );
};

/** Where a connection goes to, in words that say whether it leaves the computer. */
function placeOf(goesTo: URL): string {
    // A link of an app's own, such as `github-app://oauth/callback`. What follows in it is no host.
    if (!["http:", "https:"].includes(goesTo.protocol)) return `an app on this computer (${goesTo.protocol}//)`;
    return ["localhost", "127.0.0.1", "[::1]"].includes(goesTo.hostname) ? "this computer" : goesTo.host;
}

/** Asks the Modeler who added the agent whether to connect it. */
export const AllowAgentPage = ({
    agent,
    room,
    isConnected,
    request,
    vouchedFor,
    goesTo,
}: {
    agent: string;
    room: string;
    isConnected: boolean;
    request: string;
    vouchedFor: string;
    goesTo: URL;
}) => {
    return (
        <Shell title="Connect an agent – Dictastorm" fitsPhone>
            <main class="narrow">
                <h1>Connect {agent}?</h1>
                <p>
                    The coding agent <strong>{agent}</strong> wants to work with the Room <strong>{room}</strong>.
                </p>
                <p>If you allow it, the agent can:</p>
                <ul>
                    <li>read the Blueprint of every Bounded Context in the Room</li>
                    <li>ask questions about its Models, which everyone in the Room sees as Hot Spots</li>
                </ul>
                <p>It can't change anything else, and it can't enter any other Room.</p>
                <p>
                    The program that asks calls itself one of <strong>{vouchedFor}</strong>, and the connection goes to{" "}
                    <strong>{placeOf(goesTo)}</strong>. Allow it only if you have just started this yourself.
                </p>
                {isConnected && (
                    <p>
                        <strong>
                            {agent} is already connected. If you go on, the earlier connection ends. To connect another
                            device, add another agent.
                        </strong>
                    </p>
                )}
                <form method="post" action={connectAgentUrl}>
                    <input type="hidden" name="request" value={request} />
                    <button type="submit" name="answer" value="allow">
                        Allow
                    </button>
                    <button type="submit" name="answer" value="refuse">
                        Refuse
                    </button>
                </form>
            </main>
        </Shell>
    );
};

/** What anybody but the Modeler who added the agent sees. It names neither the agent nor the Room. */
export const NotYourAgentPage = () => (
    <Shell title="Connect an agent – Dictastorm" fitsPhone>
        <main class="narrow">
            <h1>You can't allow this agent</h1>
            <p>
                Only the Modeler who added an agent can allow it. Did you add it with another login? Then log out on the
                start page, log in with that one, and start again from your coding agent.
            </p>
        </main>
    </Shell>
);

/** What an Agent address leads to whose agent was removed, or that never was one. */
export const NoAgentPage = () => (
    <Shell title="Connect an agent – Dictastorm" fitsPhone>
        <main class="narrow">
            <h1>This Agent address doesn't work</h1>
            <p>
                The agent was removed, or the address isn't complete. Add an agent in the Room dialog, on the Access
                tab, and give its address to your coding agent.
            </p>
        </main>
    </Shell>
);

/** Shown when the request can't be used, and there is no telling the agent so. */
export const BrokenRequestPage = () => (
    <Shell title="Connect an agent – Dictastorm" fitsPhone>
        <main class="narrow">
            <h1>That didn't work</h1>
            <p>
                Dictastorm couldn't check what the coding agent asked for, or you took longer than 10 minutes. Start
                again from your coding agent.
            </p>
        </main>
    </Shell>
);
