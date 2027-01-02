# Agents are connected through OAuth, each with an address of its own

A coding agent should read a Room's Blueprint and ask questions, through MCP. It has no browser of its own, so it can't log in like a Modeler, and the Room's ID would let it change everything. We decided that a logged-in Modeler adds each agent in the Room dialog and gets an **Agent address** for it, and that the agent is then connected through OAuth: it opens Dictastorm in the browser, and the Modeler allows it. Better Auth's OAuth provider keeps the connections, next to the logins ([ADR 0030](0030-modelers-may-log-in-with-a-mailed-code.md)). Decided in #172, after a prototype with Claude Code.

## The Agent address says which agent, not who

- It contains a random ID of the agent and not the Room's ID. It is no secret: whoever has it can only ask, and only the Modeler who added the agent can allow it. Anybody else learns neither the name of the agent nor that of the Room.
- The name comes from the Modeler, so no agent can pass itself off as another.
- The page that asks also says which host the program belongs to and where the connection goes. Somebody could send a Modeler a link with their own Agent address in it, and the Modeler would see that the connection leaves their computer.

## The URLs, and why these

None of Better Auth's own endpoints has a URL. Our routes call it on the server. Without `LOGIN_SECRET`, none of these exists.

| URL                                                            | Why it is needed                                                 |
| -------------------------------------------------------------- | ---------------------------------------------------------------- |
| `POST /app/agents/<agent>`                                     | The Agent address                                                |
| `GET /.well-known/oauth-protected-resource/app/agents/<agent>` | Tells the agent who can connect it                               |
| `GET /.well-known/oauth-authorization-server/app/connect`      | Tells the agent the next two                                     |
| `GET` and `POST /app/connect`                                  | The page that asks the Modeler, and the answer                   |
| `POST /app/connect/token`                                      | The agent fetches its OAuth tokens here, and new ones every hour |

Standards fix the two paths under `/.well-known`. Claude Code looks there and nowhere else when a Modeler runs `claude mcp login`. So a reverse proxy has to forward them too.

There is no endpoint to register a program, to look into an OAuth token or to revoke one. A program says what it is by the address of a document (a Client ID Metadata Document), as Claude Code does. Dictastorm loads that document, but only when the Modeler who added the agent asks for it. Nobody else can make it send a request.

## What connected means

"Token" always means an OAuth token here: the secret with which an agent gets in. It has nothing to do with the tokens that an LLM reads and writes. An agent has two kinds: an access token, which it sends with each call and which lasts an hour, and a refresh token, with which it fetches new ones.

- **OAuth tokens are random texts.** The database has only their hashes, and each call asks it. One thing more: Better Auth keeps its last answer to a refresh, encrypted with `LOGIN_SECRET`, for a session that asks at the same moment. It counts for a minute, and is deleted when the next agent fetches OAuth tokens. So an agent that was removed is refused at its next call, in every process.
- **Each agent has one connection.** All its OAuth tokens carry the ID of that connection, and only those of the current one count. Connecting the agent again makes a new one and ends the old one once the agent has fetched its tokens.
- **It outlives the login in the browser.** Every connection has the scope `offline_access`. A refresh token lasts 10 years without use, because an agent stays connected until it is removed.
- **A refresh token that is used again although the agent went on with a newer one ends the connection,** because somebody may have copied it. For 30 seconds after it was replaced it gives the same answer, since several sessions of one agent share it. If nothing newer was used, neither the refresh token nor the access token that came with it, the agent may have missed the answer, e.g. because the laptop went to sleep. Then it starts again from the old one, and the tokens it missed are deleted. If the old one and its successor are used at the same moment and each gets new tokens, the connection ends too. The price: a session that comes late with an old token, after another session of the same agent went on, also ends the connection, and the Modeler has to allow the agent again. We can't tell it from a copy, and chose to be safe. What is left: a copy that is used within the 30 seconds gets the same answer as the agent, and nobody notices. Better Auth would end every connection of the Modeler with the same program here, in every Room, and all copies of Claude Code are the same program. So our code looks first, and ends only the one.
- **An agent may enter only as long as its Modeler may.** Restricting the Room and removing an invited Modeler remove agents in the same transaction. Each call also checks this again.

## Consequences

- A new `LOGIN_SECRET` ends the logins, but not the connections: the hashes of the OAuth tokens don't depend on it. To end a connection, remove the agent. Who has the old secret and a copy of the database can still read the last answers in it, so after a leak the agents have to be connected again.
- Another `PUBLIC_URL` changes every Agent address, so the agents have to be connected again.
- Dictastorm has to reach the host of a program's document over HTTPS, e.g. `claude.ai`, when a Modeler connects an agent. When a connected agent fetches OAuth tokens, the program is what the database has of it. So no failure there ends a connection, also not one that another Modeler ran into with the same program. For this, Better Auth runs twice in each process: once with the documents, and once without them for the OAuth tokens.
- An agent that can only register itself dynamically can't be connected.
- What belongs to an agent, such as its OAuth tokens, refers to `agents (id)` with `ON DELETE CASCADE`.

## Considered Options

- **A secret to copy, such as an API key for each agent.** Rejected: it ends up in files and chats, and nobody is asked who uses it.
- **One address for all agents.** Rejected: the Modeler would have to choose a Room and an agent when allowing it, and a connection could be used for another agent.
- **`@better-auth/mcp`.** Rejected: it knows only one address. It builds on the OAuth provider that we use.
- **Signed OAuth tokens (JWT).** Rejected: they stay valid until they expire, also when the agent was removed.
- **Dynamic registration.** Rejected: anybody could fill the database with programs.
