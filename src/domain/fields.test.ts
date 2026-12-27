import { describe, expect, test } from "bun:test";
import { addField, changeField, countFields, type Field, type FieldDescription, sameFields } from "./fields";

const add = (fields: Field[], id: string, description: FieldDescription) => addField(fields, id, description).unwrap();
/** Why the field was refused. */
const refused = (description: FieldDescription, fields: Field[] = []) =>
    addField(fields, "new", description).unwrapErr().reason;

const QUANTITY: Field = { id: "q", name: "quantity", type: "whole_number" };

describe("a field", () => {
    test("has a name and a type, and is required", () => {
        expect(add([], "q", { name: " quantity ", type: "whole_number", optional: false })).toEqual([QUANTITY]);
    });

    test("may be optional", () => {
        expect(add([], "w", { name: "special wishes", type: "text", optional: true })).toEqual([
            { id: "w", name: "special wishes", type: "text", optional: true },
        ]);
    });

    test("without a clear type is undecided", () => {
        expect(add([], "x", { name: "extras" })).toEqual([{ id: "x", name: "extras", type: null }]);
    });

    test("that is a choice has its allowed values, in the order dictated", () => {
        const size = { name: "size", type: "choice", allowedValues: ["small", " large "] } as const;
        expect(add([], "s", { ...size, allowedValues: [...size.allowedValues] })).toEqual([
            { id: "s", name: "size", type: "choice", allowedValues: ["small", "large"] },
        ]);
    });

    test("that is an ID names what it identifies", () => {
        expect(add([], "p", { name: "pizza ID", type: "id", identifies: "Pizza" })).toEqual([
            { id: "p", name: "pizza ID", type: "id", identifies: "Pizza" },
        ]);
    });

    test("takes empty values as nothing said", () => {
        expect(add([], "q", { name: "quantity", type: "whole_number", allowedValues: [], identifies: null })).toEqual([
            QUANTITY,
        ]);
    });
});

describe("a field is refused", () => {
    test("without a name", () => {
        expect(refused({ name: " ", type: "text" })).toMatch(/non-empty name/);
    });

    test("with an unknown type", () => {
        expect(refused({ name: "lines", type: "table" as "text" })).toMatch(/unknown type "table".*whole_number/);
    });

    test("as a choice without allowed values, or with one of them twice", () => {
        expect(refused({ name: "size", type: "choice", allowedValues: [" "] })).toMatch(/allowed values.*type to null/);
        expect(refused({ name: "size", type: "choice", allowedValues: ["Small", "small"] })).toMatch(/"small" twice/);
    });

    test("as an ID that identifies nothing", () => {
        expect(refused({ name: "ID", type: "id", identifies: "" })).toMatch(/identifies.*type to null/);
    });

    test("with allowed values or something identified when its type has none", () => {
        expect(refused({ name: "size", type: "text", allowedValues: ["small"] })).toMatch(/only a choice/);
        expect(refused({ name: "pizza", type: "text", identifies: "Pizza" })).toMatch(/only an ID/);
    });

    test("with the name of another field, ignoring case", () => {
        expect(refused({ name: "Quantity" }, [QUANTITY])).toMatch(/already is a field "quantity" \(ID "q"\)/);
    });
});

describe("changing a field", () => {
    const fields: Field[] = [QUANTITY, { id: "s", name: "size", type: "choice", allowedValues: ["small", "large"] }];

    test("replaces its whole description and keeps its place", () => {
        expect(changeField(fields, "q", { name: "Quantity", type: null, optional: true }).unwrap()).toEqual([
            { id: "q", name: "Quantity", type: null, optional: true },
            fields[1]!,
        ]);
        expect(changeField(fields, "s", { name: "size", type: "text" }).unwrap()[1]).toEqual({
            id: "s",
            name: "size",
            type: "text",
        });
    });

    test("refuses the name of another field", () => {
        expect(changeField(fields, "q", { name: "SIZE", type: "text" }).unwrapErr().reason).toMatch(/"size"/);
    });
});

test("counting says how many fields there are, and how many of them are undecided", () => {
    expect(countFields([])).toEqual({ all: 0, undecided: 0 });
    expect(countFields([QUANTITY, { id: "x", name: "extras", type: null }])).toEqual({ all: 2, undecided: 1 });
});

describe("the same fields", () => {
    test("are those with the same descriptions, in whatever order the store returns their properties", () => {
        expect(sameFields([QUANTITY], [{ type: "whole_number", name: "quantity", id: "q" }])).toBe(true);
        expect(sameFields(undefined, undefined)).toBe(true);
    });

    test.each<[string, Field[] | undefined, Field[] | undefined]>([
        ["a field was added", [], [QUANTITY]],
        ["its name changed", [QUANTITY], [{ ...QUANTITY, name: "amount" }]],
        ["its type changed", [QUANTITY], [{ ...QUANTITY, type: "decimal_number" }]],
        ["it became optional", [QUANTITY], [{ ...QUANTITY, optional: true }]],
        [
            "an allowed value changed",
            [{ id: "s", name: "size", type: "choice", allowedValues: ["small"] }],
            [{ id: "s", name: "size", type: "choice", allowedValues: ["large"] }],
        ],
        [
            "it identifies something else",
            [{ id: "p", name: "ID", type: "id", identifies: "Pizza" }],
            [{ id: "p", name: "ID", type: "id", identifies: "Order" }],
        ],
        ["it now carries no data", undefined, []],
    ])("are not, if %s", (_, a, b) => {
        expect(sameFields(a, b)).toBe(false);
    });
});
