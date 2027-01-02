import { describe, expect, test } from "bun:test";
import { None, type Option, Some } from "ts-results-es";
import type { AgentQuestion } from "./agent-questions";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { pdfOf } from "./pdf";
import type { Drawing, StatementInScript } from "./repositories";
import { drawingSource, type View } from "./views";

const model = (...changes: Change[]): Model => applyChanges(emptyModel(), changes);
const TITLE: Change = { op: "set_title", title: "Pizza Ordering" };
const EVENT: Change = { op: "add_element", id: "e1", kind: "domain_event", label: "Pizza Ordered" };
const COMPONENT: Change = { op: "add_element", id: "k1", kind: "component", label: "Shop" };

const said = (text: string, status: StatementInScript["status"] = "done"): StatementInScript => ({
    text,
    modeler: "Ann",
    status,
    summary: status === "done" ? `Did: ${text}` : null,
    modelBefore: null,
});
/** The View's drawing as it is stored when PlantUML drew the Model. */
const drawn = (of: Model, view: View, more: Partial<Drawing> = {}): Option<Drawing> =>
    Some({ version: 1, hash: drawingSource(of, view).hash, svg: `<svg>${view}</svg>`, error: null, ...more });
const both = (of: Model) => ({ time: drawn(of, "time"), responsibility: drawn(of, "responsibility") });
const pdf = (
    of: Model,
    drawings = both(of),
    statements: StatementInScript[] = [],
    agentQuestions: AgentQuestion[] = [],
) => pdfOf({ number: 7, model: of, statements, agentQuestions }, drawings);

describe("what the PDF of a Model has", () => {
    test("both Views, then the Statements, under the Title and in a file called after it", () => {
        const { name, content } = pdf(model(TITLE, EVENT, COMPONENT), undefined, [said("a"), said("b")]).unwrap();
        expect(name).toBe("pizza-ordering.pdf");
        expect(content).toEqual({
            title: "Pizza Ordering",
            views: [
                { view: "time", svg: "<svg>time</svg>" },
                { view: "responsibility", svg: "<svg>responsibility</svg>" },
            ],
            entries: [
                { kind: "statement", text: "a", modeler: "Ann", summary: "Did: a" },
                { kind: "statement", text: "b", modeler: "Ann", summary: "Did: b" },
            ],
        });
    });

    test("without a Component no Responsibility-based View, and without a Title the Model's number", () => {
        const { name, content } = pdf(model(EVENT)).unwrap();
        expect(name).toBe("event-storming.pdf");
        expect(content.title).toBe("Model 7");
        expect(content.views.map((v) => v.view)).toEqual(["time"]);
    });

    test("leaves out Statements that are waiting, being processed or failed", () => {
        const statements = [said("a"), said("failed", "failed"), said("now", "processing"), said("later", "pending")];
        const { content } = pdf(model(EVENT), undefined, statements).unwrap();
        expect(content.entries.map((s) => s.text)).toEqual(["a"]);
    });

    test("lists Agent Questions in their place, also those whose Hot Spot is gone, and without any Statement", () => {
        const asked = (number: number, statementsBefore: number): AgentQuestion => ({
            number,
            agent: { id: "a1", name: "Ann's Claude" },
            text: `q${number}`,
            hotSpot: `agent-question-${number}`,
            statementsBefore,
            removed: false,
        });
        const statements = [said("a"), said("later", "pending")];
        const { content } = pdf(model(EVENT), undefined, statements, [asked(1, 1), asked(2, 2)]).unwrap();
        expect(content.entries).toEqual([
            { kind: "statement", text: "a", modeler: "Ann", summary: "Did: a" },
            { kind: "agentQuestion", text: "q1", agent: "Ann's Claude" },
            { kind: "agentQuestion", text: "q2", agent: "Ann's Claude" },
        ]);
        const only = pdf(model(EVENT), undefined, [], [asked(1, 0)]).unwrap();
        expect(only.content.entries.map((e) => e.text)).toEqual(["q1"]);
    });

    test("there is none of an empty Model", () => {
        expect(pdf(emptyModel()).unwrapErr()).toEqual({ kind: "notFound" });
    });
});

describe("a View whose stored drawing isn't of the Model as it is now", () => {
    const now = model(TITLE, EVENT, COMPONENT);
    const before = model(TITLE, EVENT);

    test("is still being drawn while there is no drawing, or an older one", () => {
        const beingDrawn = (view: View) => ({ kind: "viewNotDrawn" as const, view, reason: "beingDrawn" as const });
        expect(pdf(now, { ...both(now), time: None }).unwrapErr()).toEqual(beingDrawn("time"));
        const older = drawn(before, "responsibility");
        expect(pdf(now, { ...both(now), responsibility: older }).unwrapErr()).toEqual(beingDrawn("responsibility"));
        const nothing = Some({ version: 1, hash: null, svg: null, error: null });
        expect(pdf(now, { ...both(now), responsibility: nothing }).unwrapErr()).toEqual(beingDrawn("responsibility"));
    });

    test("failed if drawing it did, also when there is an older one", () => {
        const failed = drawn(before, "time", { error: "PlantUML server: timeout" });
        expect(pdf(now, { ...both(now), time: failed }).unwrapErr()).toEqual({
            kind: "viewNotDrawn",
            view: "time",
            reason: "failed",
        });
    });

    test("doesn't matter if the PDF doesn't have that View", () => {
        expect(pdf(before, { ...both(before), responsibility: None }).isOk()).toBe(true);
    });

    test("is used after a failure, if Undo brought back the Model that it is of", () => {
        expect(pdf(now, { ...both(now), time: drawn(now, "time", { error: "timeout" }) }).isOk()).toBe(true);
    });
});
