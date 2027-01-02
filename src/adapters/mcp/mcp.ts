// What a connected agent can do in its Room (#173, ADR 0040): an MCP server with two tools. `web/agent-routes.ts` has
// checked who is calling. Nothing is kept between two calls, so any process answers any of them (ADR 0006). No answer
// has the Room's ID: it is the link into the Room.

import { type CallToolResult, createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { type AsyncResult, Err } from "ts-results-es";
import { z } from "zod";
import type { AgentService } from "../../application/agent-service";
import type { BlueprintService, ReadableContext } from "../../application/blueprint-service";
import type { ModelService } from "../../application/model-service";
import {
    AGENT_QUESTION_MAX,
    type AgentQuestionRefused,
    OPEN_QUESTIONS_MAX,
    subjectOfQuestion,
} from "../../domain/agent-questions";
import type { Agent, NoAgent } from "../../domain/agents";
import { idFrom, modelId } from "../../domain/fields";
import type { RoomRestricted } from "../../domain/invitations";
import { ARCHETYPES } from "../../domain/platform";
import type { NotFound, VersionConflict } from "../../domain/repositories";
import type { RoomClosed } from "../../domain/room";
import { forLog } from "../for-log";

export interface AgentToolsDeps {
    models: Pick<ModelService, "ask">;
    blueprints: Pick<BlueprintService, "readable" | "textOf">;
    agents: Pick<AgentService, "mayEnter">;
}

/** Why an agent is refused that isn't let into its Room any more, and what to do, in words for the agent. */
export const WHY_NOT_LET_IN: Record<(NoAgent | RoomClosed | RoomRestricted)["kind"], string> = {
    noAgent:
        "This agent was removed from its Room. Ask your Modeler to add it again there and to give you the new Agent address.",
    roomClosed:
        "The Room of this agent is closed. Nothing can be read or asked until it is reopened. Tell your Modeler.",
    roomRestricted:
        "The Modeler of this agent may not enter its Room any more. They need an invite link from somebody who may.",
};

/** What an agent knows before its first call. Claude Code cuts off what is longer than 2 KB. */
const INSTRUCTIONS = `Dictastorm is where Modelers dictate event storming Models of the application to build. With these tools you read their Models as a Blueprint and ask the Modelers what the Blueprint leaves open. You can't change anything else there.

- Read the whole Blueprint first. Then ask what matters most for building the application.
- At most ${OPEN_QUESTIONS_MAX} of your Agent Questions can be open at a time, with at most ${AGENT_QUESTION_MAX} characters each. You can ask another one once the Modelers have resolved or removed one.
- Each question becomes a Hot Spot that everyone in the Room sees. Read the Hot Spots in the Blueprint first, and don't ask again what is asked there.
- Ask about an Element by its ID in the Blueprint. For a detail inside a Component, such as a field, an operation or an Entity, ask about the Component and name the detail in the text.
- Nobody sends you an answer. To learn whether a question is answered, read the Blueprint again: its Hot Spot is gone, and the Models say more than before.`;

const quoted = (names: readonly string[]) => names.map((n) => `"${n}"`).join(", ");

const WHICH_ARCHETYPES =
    `Name one or more archetypes, the sorts of application to build. Possible are ${quoted(ARCHETYPES)}. If you don't ` +
    "know which, ask the developer.";

const READ_INPUT = z.object({
    boundedContexts: z
        .array(z.number().int())
        .optional()
        .describe("The numbers of the Bounded Contexts to read. Leave it out to learn which there are."),
    archetypes: z
        .array(z.enum(ARCHETYPES, { error: WHICH_ARCHETYPES }), { error: WHICH_ARCHETYPES })
        .optional()
        .describe(`The sorts of application to build. Needed in each call that reads Bounded Contexts.`),
});

const ASK_INPUT = z.object({
    about: z
        .string()
        .describe(
            'The ID of an Element as it stands in the Blueprint, such as "m3/unregister-agent", or the ID of a Model, such ' +
                'as "m3", for a question about the whole Model.',
        ),
    text: z
        .string()
        .describe(`The question, with 1 to ${AGENT_QUESTION_MAX} characters, in the language of the Models.`),
});

const said = (text: string): CallToolResult => ({ content: [{ type: "text", text }] });
/** An error that the agent can act on. The protocol has others, for a broken request, which a model may never see. */
const refused = (text: string): CallToolResult => ({ ...said(text), isError: true });

const noSuchContext = (readable: ReadableContext[]) =>
    readable.length === 0
        ? "No Bounded Context of this Room has a Model on a Wall, so there is nothing to read yet."
        : "One of these Bounded Contexts isn't there. It needs a Model on a Wall. Possible are " +
          `${readable.map(({ number, name }) => `${number} ("${name}")`).join(", ")}.`;

/** Gives one request of this agent the answer of the MCP server. */
export function agentTools({ models, blueprints, agents }: AgentToolsDeps) {
    async function read(agent: Agent, input: z.infer<typeof READ_INPUT>): Promise<CallToolResult> {
        const { boundedContexts = [], archetypes = [] } = input;
        if (boundedContexts.length > 0 && archetypes.length === 0) return refused(WHICH_ARCHETYPES);
        const text = await (boundedContexts.length > 0
            ? blueprints
                  .textOf(agent.room, boundedContexts, archetypes)
                  .orElse((error) =>
                      error.kind === "notFound"
                          ? blueprints
                                .readable(agent.room)
                                .andThen((readable) => Err({ kind: "noSuchContext" as const, readable }))
                          : Err(error),
                  )
            : readableText(agent));
        if (text.isOk()) return said(text.value);
        switch (text.error.kind) {
            case "noSuchContext":
                return refused(noSuchContext(text.error.readable));
            case "notFound":
                // An erased Room takes its agents along.
                return refused(WHY_NOT_LET_IN.noAgent);
            case "roomClosed":
                return refused(WHY_NOT_LET_IN.roomClosed);
            default:
                return text.error satisfies never;
        }
    }

    const readableText = (agent: Agent): AsyncResult<string, NotFound | RoomClosed> =>
        blueprints
            .readable(agent.room)
            .map((boundedContexts) => JSON.stringify({ boundedContexts, archetypes: ARCHETYPES }, null, 2));

    async function ask(agent: Agent, { about, text }: z.infer<typeof ASK_INPUT>): Promise<CallToolResult> {
        const { id, name, room } = agent;
        const asked = await subjectOfQuestion(about)
            .toAsyncResult()
            .andThen(({ model, element }) =>
                models
                    .ask({ room, model }, { agent: { id, name }, text, element }, agents.mayEnter(agent))
                    .map(({ state }) => idFrom(model, state.agentQuestions.at(-1)!.hotSpot))
                    .mapErr((error) => (error.kind === "notFound" ? ({ kind: "noModel", model } as const) : error)),
            );
        return asked.isOk()
            ? said(
                  `Asked. It is now the Hot Spot "${asked.value}" in the Model. Once the Modelers have answered or removed ` +
                      "it, the Blueprint doesn't have that Hot Spot any more.",
              )
            : refused(whyNotAsked(asked.error));
    }

    function serverFor(agent: Agent): McpServer {
        const server = new McpServer(
            { name: "dictastorm", title: "Dictastorm", version: "1.0.0" },
            { instructions: INSTRUCTIONS, capabilities: { tools: { listChanged: false } } },
        );
        server.registerTool(
            "read_blueprint",
            {
                title: "Read the Blueprint",
                description:
                    "Gives the Blueprint of one or more Bounded Contexts as it is now: one JSON document that says what " +
                    "happens in the application, what does it, and how calls enter and leave it. Together, they are one " +
                    "application. Call it without arguments first, to learn which Bounded Contexts and archetypes there are. " +
                    "A Bounded Context without a Model on a Wall has nothing to read, so it isn't listed.",
                inputSchema: READ_INPUT,
                annotations: { readOnlyHint: true, openWorldHint: false },
            },
            (input) => orBroken("read_blueprint", () => read(agent, input)),
        );
        server.registerTool(
            "ask_agent_question",
            {
                title: "Ask an Agent Question",
                description:
                    "Asks the Modelers a question about an Element or a whole Model. It becomes a Hot Spot that everyone in " +
                    "the Room sees. Read the whole Blueprint and its Hot Spots first, and ask only what matters most: at " +
                    `most ${OPEN_QUESTIONS_MAX} of your questions can be open at a time.`,
                inputSchema: ASK_INPUT,
                annotations: {
                    readOnlyHint: false,
                    destructiveHint: false,
                    idempotentHint: false,
                    openWorldHint: false,
                },
            },
            (input) => orBroken("ask_agent_question", () => ask(agent, input)),
        );
        return server;
    }

    // The server never has news for an agent, so no agent may keep a stream open to wait for some.
    return (agent: Agent, request: Request): Promise<Response> =>
        createMcpHandler(() => serverFor(agent), { maxSubscriptions: 0 }).fetch(request);
}

function whyNotAsked(
    error:
        | AgentQuestionRefused
        | { kind: "noModel"; model: number }
        | NoAgent
        | RoomClosed
        | RoomRestricted
        | VersionConflict,
): string {
    switch (error.kind) {
        case "agentQuestionRefused":
            return error.reason;
        case "noModel":
            return `There is no Model with the ID "${modelId(error.model)}". It may be gone by now. Read the Blueprint again.`;
        case "versionConflict":
            return "The Model changed at the same moment, and nothing was asked. Ask again.";
        case "noAgent":
        case "roomClosed":
        case "roomRestricted":
            return WHY_NOT_LET_IN[error.kind];
        default:
            return error satisfies never;
    }
}

/** Without this, the SDK would give the agent the message of whatever was thrown, e.g. by Postgres. */
async function orBroken(tool: string, work: () => Promise<CallToolResult>): Promise<CallToolResult> {
    try {
        return await work();
    } catch (thrown) {
        console.error(`${tool} failed:`, forLog(thrown));
        return refused("Something went wrong in Dictastorm. Try again later.");
    }
}
