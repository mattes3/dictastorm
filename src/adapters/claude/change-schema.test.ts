import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import type { Field } from "../../domain/fields";
import { applyChanges, type Change, emptyModel } from "../../domain/model";
import { ANSWER_SCHEMA, asAnswered, fromAnswer, modelAsAnswered, otherModelsAsAnswered } from "./change-schema";

/**
 * Counts what Claude's models limit in a schema: fields with a union type (`anyOf`, or a list of
 * types) and optional fields. `refs` counts every `$ref`, without which no schema is recursive.
 * The docs don't say whether the `anyOf` of a list's items counts, so it does here.
 */
function count(schema: unknown): { unions: number; optional: number; refs: number } {
    const total = { unions: 0, optional: 0, refs: 0 };
    const visit = (node: unknown) => {
        if (Array.isArray(node)) return node.forEach(visit);
        if (typeof node !== "object" || node === null) return;
        const { anyOf, type, properties, required, $ref } = node as Record<string, unknown>;
        if (Array.isArray(anyOf) || Array.isArray(type)) total.unions++;
        if ($ref !== undefined) total.refs++;
        if (properties) {
            const isRequired = new Set(required as string[] | undefined);
            total.optional += Object.keys(properties).filter((name) => !isRequired.has(name)).length;
            // Visited by value: a field may itself be called "type" or "required".
            Object.values(properties).forEach(visit);
        }
        for (const [key, value] of Object.entries(node)) {
            if (key !== "properties" && key !== "required") visit(value);
        }
    };
    visit(schema);
    return total;
}

test("the count sees unions, optional fields and references, at any depth", () => {
    const schema = {
        type: "object",
        properties: {
            type: { type: ["string", "null"] },
            items: { type: "array", items: { anyOf: [{ $ref: "#" }, { type: "null" }] } },
            inner: { type: "object", properties: { a: { type: "string" }, b: { type: "string" } }, required: ["a"] },
        },
        required: ["type", "inner"],
    };
    expect(count(schema)).toEqual({ unions: 2, optional: 2, refs: 1 });
});

describe("the change schema", () => {
    test("keeps to its budget: at most 12 unions, nothing optional, no recursion", () => {
        const { unions, optional, refs } = count(ANSWER_SCHEMA);
        expect(unions).toBeLessThanOrEqual(12);
        expect(optional).toBe(0);
        expect(refs).toBe(0);
    });

    test("stays below a size that the 5.6 models took (ADR 0018)", () => {
        expect(JSON.stringify(ANSWER_SCHEMA).length).toBeLessThan(16_000);
    });

    test("has each kind of change once", () => {
        const ops = ANSWER_SCHEMA.properties.changes.items.anyOf
            .map((v) => JSON.stringify(v))
            .map((v) => JSON.parse(v));
        const names = ops.map((v) => v.properties.op.const);
        expect(new Set(names).size).toBe(names.length);
    });
});

test("a Module can be said in the change schema, and taken back with 0", () => {
    const said = [1, 0].map((module) => ({ op: "set_module", id: "stock", module }));
    const validate = new Ajv2020().compile(ANSWER_SCHEMA);
    expect(validate({ language: "en", changes: said, summary: "Put Stock Item into Storage" })).toBe(true);
    expect(said.map(fromAnswer)).toEqual(said as Change[]);
});

test("a Storage Style and an Implied Field can be said in the change schema, and taken back", () => {
    const element = { role: "none", attachedTo: "", systemUnderDesign: false };
    const said = [
        { op: "add_element", id: "order", kind: "component", label: "Order", ...element },
        { op: "add_element", id: "bake", kind: "command", label: "Bake Order", ...element },
        { op: "add_element", id: "baked", kind: "domain_event", label: "Order Baked", ...element },
        { op: "add_link", from: "bake", to: "order", command: "" },
        { op: "add_link", from: "order", to: "baked", command: "bake" },
        {
            op: "add_field",
            id: "is-baked",
            of: "order",
            part: "fields",
            parent: "",
            name: "baked",
            type: "yes_no",
            holds: "",
            allowedValues: [],
            identifies: "",
            refersTo: "",
            refersToModel: 0,
            list: false,
            optional: false,
        },
        { op: "set_storage_style", id: "order", storageStyle: "event_sourced" },
        { op: "set_implied_field", domainEvent: "baked", text: "Order Baked sets baked to yes.", field: "is-baked" },
    ];
    const takenBack = [
        { op: "set_storage_style", id: "order", storageStyle: "undecided" },
        { op: "set_implied_field", domainEvent: "baked", text: "", field: "is-baked" },
    ];
    const validate = new Ajv2020().compile(ANSWER_SCHEMA);
    validate({ language: "en", changes: [...said, ...takenBack], summary: "Order is event-sourced" });
    expect(validate.errors).toBeNull();

    const model = applyChanges(emptyModel(), said.map(fromAnswer));
    expect(modelAsAnswered(model)).toMatchObject({
        ddd: {
            aggregates: [{ component: "order", storageStyle: "event_sourced" }],
            impliedFields: [{ domainEvent: "baked", field: "is-baked", text: "Order Baked sets baked to yes." }],
        },
    });
    const { ddd } = applyChanges(model, takenBack.map(fromAnswer));
    expect(ddd?.aggregates?.[0]).not.toHaveProperty("storageStyle");
    expect(ddd).not.toHaveProperty("impliedFields");
});

test("what an operation creates and where a field comes from can be said in the change schema", () => {
    const field = { allowedValues: [], identifies: "", refersTo: "", refersToModel: 0, holds: "", optional: false };
    const element = { role: "none", attachedTo: "", systemUnderDesign: false };
    const lines = (of: string) => ({
        op: "add_field",
        id: `${of}-lines`,
        of,
        part: "fields",
        parent: "",
        name: "lines",
        type: "undecided",
        list: true,
        ...field,
    });
    const changes = [
        { op: "add_element", id: "order", kind: "component", label: "Order", ...element },
        { op: "add_element", id: "place", kind: "command", label: "Place Order", ...element },
        { op: "add_element", id: "cart", kind: "read_model", label: "Shopping Cart", ...element },
        { op: "add_link", from: "place", to: "order", command: "" },
        lines("order"),
        lines("cart"),
        { op: "set_only_one", id: "order", onlyOne: true },
        { op: "set_creation", command: "place", creation: "creates_if_missing" },
        { op: "set_field_origin", of: "place", on: "", field: "order-lines", from: "cart", fromField: "" },
        { ...lines("order"), id: "code", name: "code", list: false },
        { op: "set_field_origin", of: "place", on: "", field: "code", from: "order", fromField: "" },
        { op: "set_returns", command: "place", field: "code", returns: true },
    ];
    const validate = new Ajv2020().compile(ANSWER_SCHEMA);
    validate({ language: "en", changes, summary: "Place Order takes the lines from the Shopping Cart" });
    expect(validate.errors).toBeNull();
    const model = applyChanges(emptyModel(), changes.map(fromAnswer));
    const said = {
        creations: [{ command: "place", creation: "creates_if_missing" }],
        origins: [
            { of: "place", field: "order-lines", from: "cart", fromField: "cart-lines" },
            { of: "place", field: "code", from: "order" },
        ],
        returns: [{ command: "place", field: "code" }],
    };
    expect(model.ddd).toMatchObject(said);
    expect(modelAsAnswered(model)).toMatchObject({ ddd: said });
    const back = applyChanges(model, [
        fromAnswer({ op: "set_only_one", id: "order", onlyOne: false }),
        fromAnswer({ op: "set_creation", command: "place", creation: "computed" }),
        fromAnswer({ op: "set_field_origin", of: "place", on: "", field: "order-lines", from: "", fromField: "" }),
        fromAnswer({ op: "set_field_origin", of: "place", on: "", field: "code", from: "", fromField: "" }),
        fromAnswer({ op: "set_returns", command: "place", field: "code", returns: false }),
    ]);
    expect(Object.keys(back.ddd!)).toEqual(["aggregates"]);
    expect(back.ddd!.aggregates![0]).not.toHaveProperty("onlyOne");
});

test("a value that a Command returns and nobody stores can be said in the change schema, and taken back", () => {
    const element = { role: "none", attachedTo: "", systemUnderDesign: false };
    const description = {
        allowedValues: [],
        identifies: "",
        refersTo: "",
        refersToModel: 0,
        list: false,
        optional: false,
    };
    const changes = [
        { op: "add_element", id: "agent", kind: "component", label: "Agent", ...element },
        { op: "add_element", id: "register", kind: "command", label: "Register Agent", ...element },
        { op: "add_link", from: "register", to: "agent", command: "" },
        { op: "add_ddd_element", id: "key", belongsTo: "agent", kind: "value_object", name: "Key", creates: "" },
        {
            op: "add_field",
            id: "register-key",
            of: "register",
            part: "result",
            parent: "",
            name: "key",
            type: "ddd_element",
            holds: "key",
            ...description,
        },
    ];
    const validate = new Ajv2020().compile(ANSWER_SCHEMA);
    validate({ language: "en", changes, summary: "Register Agent returns the key, which is not stored" });
    expect(validate.errors).toBeNull();
    const model = applyChanges(emptyModel(), changes.map(fromAnswer));
    // What the value holds stands at it, as in a change.
    expect(modelAsAnswered(model)).toMatchObject({
        ddd: {
            returnsUnstored: [
                { command: "register", fields: [{ id: "register-key", type: "ddd_element", holds: "key" }] },
            ],
        },
    });
    const back = applyChanges(model, [fromAnswer({ op: "remove_field", id: "register-key" })]);
    expect(back.ddd).not.toHaveProperty("returnsUnstored");
});

test("what an Actor supplies can be said in the change schema, and taken back", () => {
    const element = { role: "none", attachedTo: "", systemUnderDesign: false };
    const customerId = {
        type: "id",
        identifies: "Customer",
        part: "fields",
        parent: "",
        holds: "",
        allowedValues: [],
        refersTo: "",
        refersToModel: 0,
        list: false,
        optional: false,
    };
    const sender = { op: "set_actor_origin", actor: "customer", of: "transfer", field: "sender" };
    const said = [
        { op: "add_element", id: "customer", kind: "actor", label: "Customer", ...element },
        { op: "add_element", id: "transfer", kind: "command", label: "Transfer Points", ...element },
        { op: "add_link", from: "customer", to: "transfer", command: "" },
        { op: "add_field", id: "known", of: "customer", name: "customer ID", ...customerId },
        { op: "add_field", id: "sender", of: "transfer", name: "sender ID", ...customerId },
        { ...sender, origin: "from_actor", fromField: "customer ID" },
    ];
    const entered = { ...sender, origin: "entered", fromField: "" };
    const takenBack = { ...sender, origin: "computed", fromField: "" };
    const validate = new Ajv2020().compile(ANSWER_SCHEMA);
    validate({ language: "en", changes: [...said, entered, takenBack], summary: "The sender is the Customer" });
    expect(validate.errors).toBeNull();

    const model = applyChanges(emptyModel(), said.map(fromAnswer));
    const { op: _, ...place } = sender;
    expect(modelAsAnswered(model)).toMatchObject({
        ddd: { actorOrigins: [{ ...place, origin: "from_actor", fromField: "known" }] },
    });
    const replaced = applyChanges(model, [fromAnswer(entered)]);
    expect(replaced.ddd?.actorOrigins).toEqual([{ ...place, origin: "entered" }]);
    expect(applyChanges(replaced, [fromAnswer(takenBack)]).ddd ?? {}).not.toHaveProperty("actorOrigins");
});

test("no change ends with a plain sentence, after which Claude may stop the list", () => {
    const last = ANSWER_SCHEMA.properties.changes.items.anyOf.map((v) => (v as { required: string[] }).required.at(-1));
    expect(last).not.toContain("text");
    expect(last).not.toContain("when");
});

test("how a Read Model is found and updated, and where a Domain Event comes from, can be said in the change schema", () => {
    const element = { role: "none", attachedTo: "", systemUnderDesign: false };
    const cartId = {
        type: "id",
        identifies: "Cart",
        refersTo: "cart",
        refersToModel: 0,
        allowedValues: [],
        holds: "",
        list: false,
        optional: false,
    };
    const changes = [
        { op: "add_element", id: "cart", kind: "component", label: "Cart", ...element },
        { op: "add_element", id: "added", kind: "domain_event", label: "Pizza Added", ...element },
        { op: "add_element", id: "view", kind: "read_model", label: "Cart View", ...element },
        { op: "add_element", id: "menu", kind: "read_model", label: "Menu", ...element },
        { op: "add_link", from: "added", to: "view", command: "" },
        { op: "add_field", id: "by", of: "view", part: "inputs", parent: "", name: "cart ID", ...cartId },
        { op: "add_field", id: "total", of: "view", part: "fields", parent: "", name: "total", ...cartId },
        { op: "set_only_one", id: "menu", onlyOne: true },
        { op: "add_step", id: "sum", of: "view", on: "added", text: "Raise the total.", before: "" },
        { op: "add_read", of: "view", on: "added", readModel: "menu" },
        { op: "set_field_origin", of: "view", on: "added", field: "total", from: "view", fromField: "" },
        { op: "set_event_origin", domainEvent: "added", when: "At noon.", origin: "point_in_time" },
        { op: "set_private", id: "added", private: false },
    ];
    const validate = new Ajv2020().compile(ANSWER_SCHEMA);
    validate({ language: "en", changes, summary: "Described Cart View" });
    expect(validate.errors).toBeNull();
    const model = applyChanges(emptyModel(), changes.map(fromAnswer));
    expect(modelAsAnswered(model)).toMatchObject({
        ddd: {
            lookups: [
                { readModel: "view", inputs: [{ id: "by", refersTo: "cart", refersToModel: 0 }] },
                { readModel: "menu", onlyOne: true },
            ],
            steps: [{ id: "sum", of: "view", on: "added", text: "Raise the total." }],
            reads: [{ of: "view", on: "added", readModel: "menu" }],
            origins: [{ of: "view", on: "added", field: "total", from: "view" }],
            eventOrigins: [{ domainEvent: "added", origin: "point_in_time", when: "At noon." }],
        },
    });
    const back = applyChanges(model, [
        fromAnswer({ op: "remove_field", id: "by" }),
        fromAnswer({ op: "remove_read", of: "view", on: "added", readModel: "menu" }),
        fromAnswer({ op: "set_event_origin", domainEvent: "added", when: "", origin: "undecided" }),
    ]);
    expect(back.ddd!.lookups).toEqual([{ readModel: "menu", onlyOne: true }]);
    expect(back.ddd).not.toHaveProperty("reads");
    expect(back.ddd).not.toHaveProperty("eventOrigins");
});

test('a rule, a step and a Rejection can be said in the change schema, and "" means nothing where it may', () => {
    const changes = [
        { op: "add_rule", id: "max", of: "cart", on: "", text: "At most 20.", rejection: "", cannotBeBroken: false },
        { op: "add_step", id: "find", of: "add", on: "", text: "Find the line.", before: "" },
        { op: "add_step", id: "check", of: "add", on: "", text: "Check the pizza.", before: "find" },
        { op: "move_step", id: "check", before: "" },
        { op: "add_rejection", of: "add", on: "", name: "Sold Out" },
        { op: "remove_rejection", of: "add", on: "", name: "Sold Out" },
    ];
    const validate = new Ajv2020().compile(ANSWER_SCHEMA);
    validate({ language: "en", changes, summary: "Described Add Pizza" });
    expect(validate.errors).toBeNull();
    const model = applyChanges(emptyModel(), [
        { op: "add_element", id: "cart", kind: "component", label: "Cart" },
        { op: "add_element", id: "add", kind: "command", label: "Add Pizza" },
        ...changes.map(fromAnswer),
    ]);
    expect(model.ddd).toEqual({
        rules: [{ id: "max", of: "cart", text: "At most 20." }],
        steps: [
            { id: "find", of: "add", text: "Find the line." },
            { id: "check", of: "add", text: "Check the pizza." },
        ],
    });
    // Claude reads them as they are stored.
    expect(modelAsAnswered(model)).toMatchObject({ ddd: model.ddd });
});

test("operations, services, factories and finders can be said in the change schema, and Claude reads them the same way", () => {
    const operation = { commands: [], handsOver: [], returnsList: false };
    const field = { allowedValues: [], identifies: "", refersTo: "", refersToModel: 0, list: false, optional: false };
    const changes = [
        { op: "add_ddd_element", id: "line", kind: "value_object", name: "Line Item", belongsTo: "cart", creates: "" },
        { op: "add_ddd_element", id: "f", kind: "factory", name: "Cart Factory", belongsTo: "cart", creates: "cart" },
        { op: "add_ddd_element", id: "s", kind: "application_service", name: "Till", belongsTo: "cart", creates: "" },
        { op: "assign_command", command: "add", service: "s" },
        { op: "add_operation", id: "put", of: "cart", finder: false, name: "Put", ...operation, commands: ["add"] },
        { op: "add_operation", id: "full", of: "cart", finder: true, name: "Find Full Ones", ...operation },
        { op: "change_operation", id: "full", name: "Find Full Carts", ...operation, returnsList: true },
        ...["inputs", "result"].map((part) => ({
            op: "add_field",
            id: `put-${part}`,
            of: "put",
            part,
            parent: "",
            name: "line",
            type: "ddd_element",
            holds: "line",
            ...field,
        })),
        { op: "set_carries_no_data", id: "f", carriesNoData: true },
    ];
    const validate = new Ajv2020().compile(ANSWER_SCHEMA);
    validate({ language: "en", changes, summary: "Described Shopping Cart" });
    expect(validate.errors).toBeNull();
    const model = applyChanges(emptyModel(), [
        { op: "add_element", id: "cart", kind: "component", label: "Cart" },
        { op: "add_element", id: "add", kind: "command", label: "Add Pizza" },
        { op: "add_link", from: "add", to: "cart" },
        ...changes.map(fromAnswer),
    ]);
    const line = { name: "line", type: "ddd_element", holds: "line" };
    expect((modelAsAnswered(model) as { ddd: object }).ddd).toEqual({
        elements: [
            { id: "line", kind: "value_object", name: "Line Item", belongsTo: "cart" },
            { id: "f", kind: "factory", name: "Cart Factory", belongsTo: "cart", creates: "cart", inputs: [] },
            { id: "s", kind: "application_service", name: "Till", belongsTo: "cart" },
        ],
        assignments: [{ command: "add", service: "s" }],
        operations: [
            {
                id: "put",
                of: "cart",
                name: "Put",
                commands: ["add"],
                inputs: [{ id: "put-inputs", ...line }],
                result: { id: "put-result", ...line },
            },
            { id: "full", of: "cart", finder: true, name: "Find Full Carts", returnsList: true },
        ],
    });
    const back = applyChanges(model, [
        fromAnswer({ op: "assign_command", command: "add", service: "" }),
        fromAnswer({ op: "set_carries_no_data", id: "f", carriesNoData: false }),
    ]);
    expect(back.ddd).not.toHaveProperty("assignments");
    expect(back.ddd!.elements![1]).not.toHaveProperty("inputs");
});

test("an explicit value for nothing counts only in the kinds of changes where it means nothing", () => {
    const later = { op: "rename_field", title: "", command: "", role: "none" };
    expect(fromAnswer(later) as object).toEqual(later);
    expect(asAnswered([{ op: "rename_field", title: null }])).toBe('[{"op":"rename_field","title":null}]');
});

describe("what a field holds or refers to", () => {
    const changes = [
        {
            op: "add_element",
            id: "cart",
            kind: "component",
            label: "Cart",
            role: "none",
            attachedTo: "",
            systemUnderDesign: false,
        },
        {
            op: "add_element",
            id: "view",
            kind: "read_model",
            label: "Cart",
            role: "none",
            attachedTo: "",
            systemUnderDesign: false,
        },
        { op: "add_ddd_element", id: "line", kind: "value_object", name: "Line Item", belongsTo: "cart", creates: "" },
        ...["cart", "view"].map((of) => ({
            op: "add_field",
            id: `${of}-lines`,
            of,
            part: "fields",
            parent: "",
            name: "lines",
            type: "ddd_element",
            holds: "line",
            allowedValues: [],
            identifies: "",
            refersTo: "",
            refersToModel: 0,
            list: true,
            optional: false,
        })),
        {
            op: "add_field",
            id: "of",
            of: "line",
            part: "fields",
            parent: "",
            name: "cart ID",
            type: "id",
            holds: "",
            allowedValues: [],
            identifies: "Cart",
            refersTo: "cart",
            refersToModel: 0,
            list: false,
            optional: false,
        },
        { op: "set_keeps_data", id: "cart", keepsData: true },
    ];
    const model = applyChanges(emptyModel(), changes.map(fromAnswer));

    test("can be said in the change schema", () => {
        const validate = new Ajv2020().compile(ANSWER_SCHEMA);
        validate({ language: "en", changes, summary: "Added Line Item" });
        expect(validate.errors).toBeNull();
    });

    test("stands at the field when Claude reads the Model, as a change says it", () => {
        const lines = (id: string) => [{ id, name: "lines", type: "ddd_element", holds: "line", list: true }];
        expect(modelAsAnswered(model)).toEqual({
            title: null,
            links: [],
            elements: [
                { id: "cart", kind: "component", label: "Cart", role: null },
                { id: "view", kind: "read_model", label: "Cart", role: null, fields: lines("view-lines") },
            ],
            ddd: {
                elements: [
                    {
                        id: "line",
                        kind: "value_object",
                        name: "Line Item",
                        belongsTo: "cart",
                        fields: [
                            {
                                id: "of",
                                name: "cart ID",
                                type: "id",
                                identifies: "Cart",
                                refersTo: "cart",
                                refersToModel: 0,
                            },
                        ],
                    },
                ],
                aggregates: [{ component: "cart", fields: lines("cart-lines") }],
            },
        });
        expect(modelAsAnswered({ ...emptyModel(), dictationLanguage: "de" })).toEqual(emptyModel());
    });
});

test("the fields of the other Models' Actors are written as in a change", () => {
    const other = { number: 4, title: "Order", boundedContext: "Default context", elements: [], identifiables: [] };
    const fields: Field[] = [
        { id: "m4/a", name: "address", type: null, fields: [{ id: "m4/s", name: "street", type: "text" }] },
    ];
    expect(otherModelsAsAnswered([{ ...other, actors: [{ name: "Customer", fields }] }])).toEqual([
        {
            ...other,
            actors: [
                {
                    name: "Customer",
                    fields: [
                        {
                            id: "m4/a",
                            name: "address",
                            type: null,
                            fields: [{ id: "m4/s", name: "street", type: "text" }],
                        },
                    ],
                },
            ],
        },
    ]);
});

test("the fields of the other Models' Components are written as in a change", () => {
    const base = { number: 4, title: "Supplier", boundedContext: "Default context", elements: [], identifiables: [] };
    const fields: Field[] = [
        {
            id: "m4/b",
            name: "batches",
            type: null,
            list: true,
            held: { id: "m4/batch", name: "Batch" },
        },
        { id: "m4/o", name: "order ID", type: "id", identifies: "Order", refersTo: { element: "order/aggregate" } },
    ];
    expect(
        otherModelsAsAnswered([base, { ...base, components: [{ id: "stock", name: "Stock Item", fields }] }]),
    ).toEqual([
        base,
        {
            ...base,
            components: [
                {
                    id: "stock",
                    name: "Stock Item",
                    fields: [
                        { id: "m4/b", name: "batches", type: "ddd_element", list: true, holds: "m4/batch" },
                        {
                            id: "m4/o",
                            name: "order ID",
                            type: "id",
                            identifies: "Order",
                            refersTo: "order",
                            refersToModel: 0,
                        },
                    ],
                },
            ],
        },
    ]);
});
