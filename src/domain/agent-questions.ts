// Agent Questions (#171, ADR 0039): what an Agent may ask about a Model, and how many of its questions may be open.
// Each adds a Hot Spot to the Model. `state.ts` keeps them in their order among the Statements. Pure.

import { Err, Ok, type Result } from "ts-results-es";
import type { Agent } from "./agents";
import { dddElements } from "./ddd";
import { idFrom, idThere, modelFrom } from "./fields";
import type { Element, Model } from "./model";
import { dictatedOperations } from "./operations";
import type { RoomModel } from "./references";
import { kindName } from "./words";

export const AGENT_QUESTION_MAX = 200;

/** How many questions of one agent may be open in its Room before it can't ask another one. */
export const OPEN_QUESTIONS_MAX = 5;

/** What a question keeps of the Agent that asks. */
export type AskingAgent = Pick<Agent, "id" | "name">;

/** A question that an Agent asked about a Model. It is not a Statement: no Modeler dictated it. */
export interface AgentQuestion {
    /** 1 for the first one of its Model. It never changes, and is never used again. */
    number: number;
    /** Kept here, so that the question stays complete when the agent is removed. */
    agent: AskingAgent;
    /** As the agent wrote it, also if a Statement rewords the Hot Spot. */
    text: string;
    /** The ID of the Hot Spot that it added. */
    hotSpot: string;
    /** How many of the Model's Statements stand before it: its place in the list. */
    statementsBefore: number;
    /** Whether a Modeler removed the Hot Spot with the button, so that nothing brings it back. */
    removed: boolean;
}

/** The question is refused, and nothing was added. `reason` is for the agent: it says what to do instead. */
export type AgentQuestionRefused = { kind: "agentQuestionRefused"; reason: string };

const refused = (reason: string) => Err<AgentQuestionRefused>({ kind: "agentQuestionRefused", reason });

/** The text as the agent wrote it, if it may be asked. It is never cut off. */
export function questionText(text: string): Result<string, AgentQuestionRefused> {
    const length = [...text].length;
    const limit = `An Agent Question has 1 to ${AGENT_QUESTION_MAX} characters`;
    if (!text.trim()) return refused(`${limit}, and this one is empty.`);
    if (length > AGENT_QUESTION_MAX) return refused(`${limit}, and this one has ${length}. Ask a shorter one.`);
    return Ok(text);
}

/** The ID of a Model, or of something in one, as it stands in the Blueprint. */
const SUBJECT = /^m([1-9]\d{0,8})(\/.+)?$/;

/**
 * What a question is about, by its ID in the Blueprint: the number of the Model, and the ID of the Element; null for the
 * whole Model. Whether they exist is for `placeOfQuestion` and the Room to say.
 */
export function subjectOfQuestion(
    about: string,
): Result<{ model: number; element: string | null }, AgentQuestionRefused> {
    const [, model, inModel] = SUBJECT.exec(about) ?? [];
    if (model === undefined) {
        return refused(
            `"${about}" is no ID of an Element or a Model in the Blueprint. Take the ID of an Element as it stands there, ` +
                'such as "m3/unregister-agent", or that of a Model, such as "m3", for a question about the whole Model.',
        );
    }
    return Ok({ model: Number(model), element: inModel === undefined ? null : about });
}

/** A Model that is taken off its Wall takes no question. */
export const mayBeAskedAbout = ({ takenOff }: Pick<RoomModel, "takenOff">): Result<void, AgentQuestionRefused> =>
    takenOff
        ? refused("This Model is taken off its Wall, so nothing can be asked about it. Ask about another Model.")
        : Ok.EMPTY;

/**
 * The ID, in the Model, of the Element that a question is about; null for the whole Model. `id` is the ID that the Element
 * has in the Blueprint, such as "m3/unregister-agent". A Hot Spot can only be attached to an Element, so the ID of anything
 * else is refused.
 */
export function placeOfQuestion(
    id: string | null,
    { number, model }: Pick<RoomModel, "number" | "model">,
): Result<string | null, AgentQuestionRefused> {
    if (id === null) return Ok(null);
    if ((modelFrom(id) ?? number) !== number) {
        return refused(`"${id}" is in another Model than the one that you ask about. Ask about that Model instead.`);
    }
    const place = idThere(id);
    const element = elementOf(model, place);
    if (!element) {
        return refused(
            `There is no Element with the ID "${id}" in this Model. It may be gone by now. Read the Blueprint again.`,
        );
    }
    if (element.kind === "hot_spot") {
        return refused(
            `"${id}" is a Hot Spot, which asks: "${element.label}". Don't ask again what is already asked. If you have ` +
                "another question, ask about the Element that it concerns.",
        );
    }
    if (element.id !== place) {
        const owner = `${kindName(element.kind)} "${element.label}" (ID "${idFrom(number, element.id)}")`;
        return refused(
            `"${id}" is no Element. It belongs to the ${owner}. Ask there, and name the detail in the text.`,
        );
    }
    return Ok(place);
}

/**
 * The Element with this ID, or the one that the thing with this ID belongs to on the DDD Layer. The ID of something
 * computed begins with that of what it was computed from, e.g. "stock/aggregate".
 */
function elementOf(model: Model, id: string): Element | undefined {
    const element = model.elements.find((e) => e.id === id);
    if (element) return element;
    const dictated = [
        ...dddElements(model).map((d) => ({ id: d.id, owner: d.belongsTo })),
        ...dictatedOperations(model).map((o) => ({ id: o.id, owner: o.of })),
    ];
    const owner = dictated.find((d) => d.id === id)?.owner;
    if (owner !== undefined) return elementOf(model, owner);
    const [from] = [...model.elements, ...dictated]
        .filter((x) => id.startsWith(`${x.id}/`))
        .toSorted((a, b) => b.id.length - a.id.length);
    return from && elementOf(model, from.id);
}

/** Whether the Hot Spot of the question is still in its Model. */
export const hasHotSpot = ({ elements }: Model, { hotSpot, removed }: Pick<AgentQuestion, "hotSpot" | "removed">) =>
    !removed && elements.some((e) => e.id === hotSpot && e.kind === "hot_spot");

/** What tells whether a question is open: the number of its Model, and its Hot Spot. */
export type QuestionInRoom = { model: number } & Pick<AgentQuestion, "hotSpot" | "removed">;

/** How many of these questions are open: their Hot Spot is in a Model of the Room that isn't taken off. */
export const openQuestions = (questions: readonly QuestionInRoom[], room: readonly RoomModel[]): number =>
    questions.filter((q) => room.some((m) => m.number === q.model && !m.takenOff && hasHotSpot(m.model, q))).length;

/** Whether an agent with so many open questions may ask another one. */
export const mayAskAnother = (open: number): Result<void, AgentQuestionRefused> =>
    open < OPEN_QUESTIONS_MAX
        ? Ok.EMPTY
        : refused(
              `${open} Agent Questions are open that you asked in this Room, and at most ${OPEN_QUESTIONS_MAX} can be. You can ` +
                  "ask another one once the Modelers have resolved or removed some of their Hot Spots.",
          );
