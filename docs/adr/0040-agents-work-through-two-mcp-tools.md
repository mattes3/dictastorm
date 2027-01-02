# Agents work through two MCP tools, on a server that keeps nothing between two calls

A connected Agent ([ADR 0038](0038-agents-are-connected-through-oauth-with-an-address-of-their-own.md)) should read the Blueprint and ask Agent Questions ([ADR 0039](0039-agent-questions-are-not-statements.md)), and nothing else. MCP is the standard by which coding agents find out what a server offers. Its revision of 2026-07-28 has no sessions any more: each request stands alone. Claude Code speaks it already. An agent that speaks an earlier one begins with a handshake. We decided that each Agent address is an MCP server over Streamable HTTP, built with the official SDK (`@modelcontextprotocol/server`), which answers both on the same address, and that it keeps nothing between two calls. So any process answers any call ([ADR 0006](0006-stateless-server-all-state-in-postgres.md)). Decided in #173.

There are two tools:

- **`read_blueprint`** gives the Blueprint of the Bounded Contexts that the agent names by their numbers. Without any, it tells which there are and which archetypes are possible. The archetypes have to be named in each call, and there is no default, because a wrong guess would lead to a wrong application.
- **`ask_agent_question`** takes the ID of an Element or a Model as it stands in the Blueprint, and a text.

## Consequences

- Every refusal that the agent can do something about is the result of a tool, marked as an error, because a model sees that. Errors of the protocol may reach only the program around it.
- An agent that isn't let in gets an HTTP status instead, before MCP sees the request.
- The SDK would hand the message of anything thrown to the agent. It could have the Room's ID in it, so each tool catches it, logs it, and says only that something went wrong.
- What agents are told beforehand is in the instructions of the server. Claude Code cuts them off after 2 KB, and other programs may ignore them, so the descriptions of the tools repeat what matters most.
- The server never sends news. `GET` and `DELETE` on an Agent address, which ask for a stream or end a session, get a 405, and a request to wait for news is refused. An agent reads the Blueprint again instead.
- A request with the `Origin` of another site is refused, as the specification demands.
- A large Blueprint comes in one piece. What a program does with a long answer is up to it.

## Considered Options

- **A third tool that lists the Bounded Contexts.** Rejected: an agent should have exactly two things that it can do, and the list is only ever a step to the Blueprint.
- **The Blueprint as an MCP resource.** Rejected: many agents read resources only when a person picks them, and the archetypes would have to be in the address.
- **Sessions.** Rejected: they would have to be in Postgres, hold nothing that we need, and are gone from the current specification.
- **Write the protocol ourselves.** Two tools need little of it. Rejected: two revisions with different rules would be ours to keep up with.
- **Only the current revision.** Rejected: it would shut out agents that are not up to date, and the SDK serves them without any code of ours.
