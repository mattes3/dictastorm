import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { gapsOf } from "./gaps";
import { generateInsidePuml } from "./inside";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model } from "./model";
import { outlineOf } from "./outline";
import SCHEMA from "./schemas/blueprint/4.json";
import { complete, emptyState, startProcessing, submit, undo } from "./state";
import { withNotes } from "./summary";

const rule = (id: string, of: string, text: string, more: { rejection?: string; cannotBeBroken?: boolean } = {}) =>
    ({ op: "add_rule", id, of, text, ...more }) satisfies Change;
const step = (id: string, of: string, text: string, more: { on?: string; before?: string } = {}) =>
    ({ op: "add_step", id, of, text, ...more }) satisfies Change;
const rejection = (of: string, name: string) => ({ op: "add_rejection", of, name }) satisfies Change;

/** The Shopping Cart with a Value Object and an Entity, a price calculator, a Policy and another System. */
const PIZZA = applyChanges(emptyModel(), [
    { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
    { op: "add_element", id: "order", kind: "component", label: "Order" },
    { op: "add_element", id: "kitchen", kind: "system", label: "Kitchen" },
    { op: "add_element", id: "add", kind: "command", label: "Add Pizza" },
    { op: "add_element", id: "bake", kind: "command", label: "Bake Pizza" },
    { op: "add_element", id: "added", kind: "domain_event", label: "Pizza Added" },
    { op: "add_element", id: "ready", kind: "domain_event", label: "Oven Ready" },
    { op: "add_element", id: "policy", kind: "policy", label: "Bake Every Pizza" },
    { op: "add_element", id: "view", kind: "read_model", label: "Cart View" },
    { op: "add_link", from: "add", to: "cart" },
    { op: "add_link", from: "bake", to: "kitchen" },
    { op: "add_link", from: "cart", to: "added", command: "add" },
    { op: "add_link", from: "added", to: "policy" },
    { op: "add_link", from: "policy", to: "bake" },
    { op: "add_ddd_element", id: "line", kind: "value_object", name: "Line Item", belongsTo: "cart" },
    { op: "add_ddd_element", id: "coupon", kind: "entity", name: "Coupon", belongsTo: "cart" },
]);
/** The Shopping Cart, whose Command Add Pizza has three steps. */
const STEPS = applyChanges(PIZZA, [
    step("find", "add", "Find the Line Item for this pizza."),
    step("raise", "add", "If there is one, raise its quantity."),
    step("new", "add", "Otherwise add a new Line Item."),
]);

const stepsOf = (model: Model) => model.ddd?.steps?.map((s) => s.id);
const inside = (model: Model, id: string) =>
    generateInsidePuml(model, model.elements.find((e) => e.id === id)!, []).replaceAll("<U+00A0>", " ");
const refusal = (model: Model, ...changes: Change[]) => {
    try {
        applyChanges(model, changes);
    } catch (e) {
        return (e as Error).message;
    }
    throw new Error("the changes were not refused");
};
const dddOf = (model: Model) =>
    blueprintOf({ chosen: [{ number: 7, boundedContext: DEFAULT_CONTEXT, model }], outside: [] }).models[0]!.ddd;
const componentIn = (model: Model, id: string) => dddOf(model).components.find((c) => c.from === `m7/${id}`)!;

describe("the steps of an operation", () => {
    test("go to the end, or before another step", () => {
        expect(stepsOf(STEPS)).toEqual(["find", "raise", "new"]);
        const checked = applyChanges(STEPS, [step("check", "add", "Check the pizza ID.", { before: "find" })]);
        expect(stepsOf(checked)).toEqual(["check", "find", "raise", "new"]);
    });

    test("keep their order when one moves, and Undo brings the old order back", () => {
        const move = (id: string, before: string | null) => applyChanges(STEPS, [{ op: "move_step", id, before }]);
        expect(stepsOf(move("new", "find"))).toEqual(["new", "find", "raise"]);
        expect(stepsOf(move("find", "new"))).toEqual(["raise", "find", "new"]);
        expect(stepsOf(move("find", null))).toEqual(["raise", "new", "find"]);

        const submitted = submit({ ...emptyState(), model: STEPS }, { id: "s", text: "x", modeler: "Ann" });
        const moved = complete(startProcessing(submitted, "s"), "s", move("new", "find"), "Moved a step");
        expect(stepsOf(undo(moved).model)).toEqual(["find", "raise", "new"]);
    });

    test("can be changed and removed one by one", () => {
        const model = applyChanges(STEPS, [
            { op: "change_step", id: "raise", text: "  Raise its quantity. " },
            { op: "remove_step", id: "find" },
        ]);
        expect(model.ddd?.steps).toEqual([
            { id: "raise", of: "add", text: "Raise its quantity." },
            { id: "new", of: "add", text: "Otherwise add a new Line Item." },
        ]);
    });

    test("stay within their operation", () => {
        const other = step("issue", "policy", "Issue Bake Pizza.", { on: "added" });
        expect(refusal(STEPS, other, { op: "move_step", id: "find", before: "issue" })).toContain(
            '"issue" is no step of the same operation',
        );
        expect(refusal(STEPS, { op: "move_step", id: "find", before: "find" })).toContain("before itself");
        expect(refusal(STEPS, step("find", "add", "Again."))).toContain('ID "find" already exists');
        expect(refusal(STEPS, step("s", "add", " "))).toContain("needs a sentence");
    });
});

describe("where Business Rules, steps and Rejections may be", () => {
    test("a step or a Rejection only on an operation", () => {
        expect(refusal(PIZZA, step("s", "cart", "Check."))).toContain("Component");
        expect(refusal(PIZZA, rejection("line", "Too Many"))).toContain('Value Object "Line Item"');
        expect(refusal(PIZZA, step("s", "view", "Add it."))).toContain("Read Model");
        expect(refusal(PIZZA, step("s", "gone", "Add it."))).toContain('no Element with ID "gone"');
    });

    test("on a Policy only together with a Domain Event that it reacts to, and nowhere else with one", () => {
        expect(refusal(PIZZA, step("s", "policy", "Issue."))).toContain('"added"');
        expect(refusal(PIZZA, step("s", "policy", "Issue.", { on: "ready" }))).toContain('"added"');
        expect(refusal(PIZZA, step("s", "add", "Issue.", { on: "added" }))).toContain("only for a Policy");
    });

    test("not on a Command that another System handles or whose original is in another Model", () => {
        expect(refusal(PIZZA, step("s", "bake", "Heat the oven."))).toContain("Kitchen");
        expect(refusal(STEPS, { op: "remove_link", from: "add", to: "cart" }, link("add", "kitchen"))).toContain(
            "Kitchen",
        );
    });

    test("each problem once, however many steps have it", () => {
        const message = refusal(PIZZA, step("s1", "bake", "Heat."), step("s2", "bake", "Bake."));
        expect(message.split("\n")).toHaveLength(1);
    });

    test("no Invariant of an aggregate in a Component that keeps no data", () => {
        const none: Change = { op: "set_keeps_data", id: "order", keepsData: false };
        expect(refusal(PIZZA, none, rule("r", "order", "It has a line."))).toContain('"It has a line."');
    });

    test("no Rejection twice on an operation, also not when a Business Rule there names it", () => {
        expect(refusal(PIZZA, rejection("add", "Cart Full"), rejection("add", "cart full"))).toContain("cart full");
        const named = rule("r", "add", "At most 20.", { rejection: "Cart Full" });
        expect(refusal(PIZZA, named, rejection("add", "Cart Full"))).toContain("At most 20.");
        // Two rules may lead to the same Rejection.
        applyChanges(PIZZA, [named, rule("r2", "add", "Not more than fit.", { rejection: "Cart Full" })]);
    });

    test("no Rejection of a rule that can't be broken", () => {
        const both = rule("r", "cart", "At most 20.", { rejection: "Cart Full", cannotBeBroken: true });
        expect(refusal(PIZZA, both)).toContain("can't be broken");
    });
});

const link = (from: string, to: string): Change => ({ op: "add_link", from, to });

describe("what is dictated on something", () => {
    const FULL = applyChanges(STEPS, [
        rule("max", "cart", "At most 20 pizzas."),
        rule("min", "line", "The quantity is at least 1."),
        rule("open", "add", "Only while the shop is open."),
        rejection("add", "Shop Closed"),
        step("issue", "policy", "Issue Bake Pizza.", { on: "added" }),
    ]);
    const left = (...changes: Change[]) => {
        const { rules, steps, rejections } = applyChanges(FULL, changes).ddd ?? {};
        return [...(rules ?? []), ...(steps ?? [])].map((x) => x.id).concat((rejections ?? []).map((r) => r.name));
    };
    const all = ["max", "min", "open", "find", "raise", "new", "issue", "Shop Closed"];

    test("goes away with it", () => {
        expect(left()).toEqual(all);
        expect(left({ op: "remove_element", id: "add" })).toEqual(["max", "min", "issue"]);
        expect(left({ op: "remove_element", id: "policy" })).not.toContain("issue");
        expect(left({ op: "remove_element", id: "added" })).not.toContain("issue");
        expect(left({ op: "remove_link", from: "added", to: "policy" })).not.toContain("issue");
        expect(left({ op: "remove_ddd_element", id: "line" })).not.toContain("min");
    });

    test("stays with a Command whose Component is removed or replaced", () => {
        expect(left({ op: "remove_element", id: "cart" })).toEqual([
            "open",
            "find",
            "raise",
            "new",
            "issue",
            "Shop Closed",
        ]);
        expect(left({ op: "remove_link", from: "add", to: "cart" }, link("add", "order"))).toEqual(all);
    });

    test("moves to another Component with the details of its aggregate", () => {
        const moved = applyChanges(FULL, [{ op: "move_ddd_element", id: "cart", belongsTo: "order" }]);
        expect(moved.ddd?.rules?.find((r) => r.id === "max")?.of).toBe("order");
    });

    test("leaves no trace in the Model once it is removed", () => {
        const model = applyChanges(applyChanges(PIZZA, [rejection("add", "Cart Full")]), [
            { op: "remove_rejection", of: "add", name: "cart full" },
        ]);
        expect(model).toEqual(PIZZA);
        expect(refusal(PIZZA, { op: "remove_rejection", of: "add", name: "Cart Full" })).toContain("Cart Full");
        expect(refusal(PIZZA, { op: "remove_rule", id: "max" })).toContain('no Business Rule with ID "max"');
    });

    test("goes away with a Command that starts to refer to another Model, and the summary says so", () => {
        const sales = applyChanges(emptyModel(), [
            { op: "add_element", id: "c", kind: "command", label: "Add Pizza" },
            { op: "add_element", id: "e", kind: "domain_event", label: "Pizza Added" },
        ]);
        const room = { number: 1, models: [{ number: 2, boundedContext: DEFAULT_CONTEXT, model: sales }] };
        const refer = (id: string, original: string) =>
            applyWithNotes(FULL, [{ op: "set_reference", id, model: 2, original }], { room });
        const { model, notes } = refer("add", "c");
        expect(model.ddd?.steps?.map((s) => s.id)).toEqual(["issue"]);
        expect(withNotes("Done", notes, false, "en")).toContain(
            "its Business Rules, steps and Rejections “Only while the shop is open.”, “Find the Line Item",
        );
        // The Policy still reacts to a Domain Event that is described elsewhere.
        expect(stepsOf(refer("added", "e").model)).toContain("issue");
        expect(refusal(model, step("s", "add", "Check."))).toContain("Model 2");
    });
});

describe("the Gap “rejection not named”", () => {
    const gaps = (...changes: Change[]) =>
        gapsOf(applyChanges(PIZZA, changes)).filter((g) => g.reason === "rejection not named");

    test("is an Invariant of an aggregate or an Entity until a Modeler closes it", () => {
        const max = rule("max", "cart", "At most 20 pizzas.");
        expect(gaps(max, rule("once", "coupon", "It is used once."))).toEqual([
            { element: "cart/aggregate", rule: "max", reason: "rejection not named" },
            { element: "coupon", rule: "once", reason: "rejection not named" },
        ]);
        const closed = { op: "change_rule", id: "max", text: max.text } as const;
        expect(gaps(max, { ...closed, rejection: "Cart Full" })).toEqual([]);
        expect(gaps(max, { ...closed, cannotBeBroken: true })).toEqual([]);
    });

    test("is no rule of a Value Object or an operation, and no missing rule", () => {
        expect(gaps(rule("min", "line", "At least 1."), rule("open", "add", "Only when open."))).toEqual([]);
        expect(gaps()).toEqual([]);
    });
});

const LONG = "A Shopping Cart holds at most 20 pizzas in total, all Line Items taken together.";
const DESCRIBED = applyChanges(STEPS, [
    rule("max", "cart", LONG, { rejection: "Cart Full" }),
    rule("one", "cart", "Each pizza has one Line Item."),
    rule("same", "coupon", "The code stays.", { cannotBeBroken: true }),
    rule("min", "line", "The quantity is at least 1."),
    rule("open", "add", "Only while the shop is open.", { rejection: "Shop Closed" }),
    rejection("add", "Pizza Sold Out"),
    step("issue", "policy", "Issue Bake Pizza.", { on: "added" }),
]);

describe("the inside of a Component", () => {
    test("starts rules with “§”, numbers steps, and has each Rejection at its rule or operation", () => {
        const puml = inside(DESCRIBED, "cart");
        expect(puml).toContain(`  <b>Add Pizza</b>
  § Only while the shop is open.
      <color:#777777>otherwise Shop Closed</color>
  1. Find the Line Item for this pizza.
  2. If there is one, raise its quantity.
  3. Otherwise add a new Line Item.
  <color:#777777>rejects with Pizza Sold Out</color>
  }`);
        expect(puml).toContain(`<<Aggregate>> #FFE066 {
  --
  <color:#B00020>no fields described</color>
  --
  § A Shopping Cart holds at most 20 pizzas in
      total, all Line Items taken together.
      <color:#777777>otherwise Cart Full</color>
  § Each pizza has one Line Item.
      <color:#B00020>rejection not named</color>
  }`);
        expect(puml).toContain("  § The code stays.\n      <color:#777777>can't be broken</color>\n");
        expect(puml).toContain("  § The quantity is at least 1.\n  }");
        expect(puml).not.toContain("steps not described");
        expect(inside(DESCRIBED, "policy")).toContain("<b>On Pizza Added</b>\n  1. Issue Bake Pizza.\n");
    });

    test("never reads a sentence as PlantUML", () => {
        const puml = inside(applyChanges(PIZZA, [step("s", "add", "<b>x</b> } --")]), "cart");
        expect(puml).toContain("1. <U+003C>b<U+003E>x<U+003C>/b<U+003E> <U+007D> <U+002D><U+002D>");
    });

    test("outlines the box whose rules or steps changed, and in a View the Component", () => {
        const outline = (change: Change, diagram: "time" | "inside/cart") => {
            const s = submit({ ...emptyState(), model: DESCRIBED }, { id: "s", text: "x", modeler: "Ann" });
            const model = applyChanges(DESCRIBED, [change]);
            return outlineOf(complete(startProcessing(s, "s"), "s", model, "ok"), diagram).aliases;
        };
        const move: Change = { op: "move_step", id: "new", before: "find" };
        expect(outline(move, "inside/cart")).toEqual(["service"]);
        expect(outline({ op: "remove_rule", id: "max" }, "inside/cart")).toEqual(["aggregate"]);
        expect(outline({ op: "remove_rule", id: "min" }, "inside/cart")).toEqual(["d2"]);
        const renamed: Change = { op: "rename_element", id: "cart", label: "Basket" };
        expect(outline(move, "time")).toEqual(outline(renamed, "time"));
        // A new Command is outlined alone, although it adds an operation without details.
        const s = submit({ ...emptyState(), model: DESCRIBED }, { id: "s", text: "x", modeler: "Ann" });
        const added = applyChanges(DESCRIBED, [
            { op: "add_element", id: "empty", kind: "command", label: "Empty Cart" },
            link("empty", "cart"),
        ]);
        expect(outlineOf(complete(startProcessing(s, "s"), "s", added, "ok"), "time").aliases).toHaveLength(1);
    });
});

describe("the Blueprint", () => {
    test("has the complete sentences where they belong, and marks only what is unknown", () => {
        const { application, domain } = componentIn(DESCRIBED, "cart");
        expect(domain.aggregate).toMatchObject({
            rules: [
                { rule: LONG, rejection: "Cart Full" },
                {
                    rule: "Each pizza has one Line Item.",
                    marks: [{ mark: "gap", reason: "rejection not named" }],
                },
            ],
            marks: [{ mark: "gap", reason: "no fields described" }],
        });
        expect(domain.aggregate!.operations[0]).toMatchObject({
            rules: [{ rule: "Only while the shop is open.", rejection: "Shop Closed" }],
            steps: [
                "Find the Line Item for this pizza.",
                "If there is one, raise its quantity.",
                "Otherwise add a new Line Item.",
            ],
            rejections: ["Pizza Sold Out"],
        });
        expect(domain.aggregate!.operations[0]).not.toHaveProperty("marks");
        // It only calls the operation of the aggregate, so nothing is said twice.
        const [service] = application.applicationServices[0]!.operations;
        for (const property of ["marks", "steps", "rules", "rejections"]) expect(service).not.toHaveProperty(property);
        expect(domain.entities[0]!.rules).toEqual([{ rule: "The code stays.", cannotBeBroken: true }]);
        expect(domain.valueObjects[0]!.rules).toEqual([{ rule: "The quantity is at least 1." }]);
    });

    test("has them at the Application Service if there is no aggregate", () => {
        const [reacts] = dddOf(DESCRIBED).policies[0]!.application.applicationServices[0]!.operations;
        expect(reacts).toMatchObject({ steps: ["Issue Bake Pizza."] });
        expect(reacts).not.toHaveProperty("marks");
        const calculator = applyChanges(PIZZA, [
            { op: "add_element", id: "price", kind: "command", label: "Calculate Price" },
            link("price", "order"),
            { op: "set_keeps_data", id: "order", keepsData: false },
            step("sum", "price", "Add up the prices."),
        ]);
        expect(componentIn(calculator, "order").application.applicationServices[0]!.operations[0]).toMatchObject({
            steps: ["Add up the prices."],
        });
    });

    test("leaves out what nobody dictated, without a Gap", () => {
        const { aggregate } = componentIn(PIZZA, "cart").domain;
        expect(aggregate).not.toHaveProperty("rules");
        const [operation] = aggregate!.operations;
        expect(operation).not.toHaveProperty("rules");
        expect(operation).not.toHaveProperty("rejections");
        expect(operation!.marks).toEqual([{ mark: "steps not described" }]);
    });

    test("keeps to its schema, which describes every new property", () => {
        const schema = JSON.parse(JSON.stringify(SCHEMA), (_key, node) =>
            node?.type === "object" ? { ...node, additionalProperties: false } : node,
        );
        const validate = new Ajv2020({ allErrors: true }).compile(schema);
        validate(
            JSON.parse(
                JSON.stringify(
                    blueprintOf({
                        chosen: [{ number: 7, boundedContext: DEFAULT_CONTEXT, model: DESCRIBED }],
                        outside: [],
                    }),
                ),
            ),
        );
        expect(validate.errors).toBeNull();
    });
});
