import { describe, expect, test } from "bun:test";
import {
    addField,
    allFields,
    allWays,
    changeField,
    copyFields,
    countFields,
    type Field,
    type FieldDescription,
    removeField,
    sameFields,
    wayAlong,
} from "./fields";

const add = (fields: Field[], id: string, description: FieldDescription) => addField(fields, id, description).unwrap();
/** Why the field was refused. */
const refused = (description: FieldDescription, fields: Field[] = []) =>
    addField(fields, "new", description).unwrapErr().reason;

const QUANTITY: Field = { id: "q", name: "quantity", type: "whole_number" };
const NAME: Field = { id: "n", name: "pizza name", type: "text" };
/** The Read Model "Shopping Cart": a list of a group. */
const LINES: Field = { id: "l", name: "lines", type: "group", list: true, fields: [NAME, QUANTITY] };
const TOTAL: Field = { id: "t", name: "total", type: "amount_of_money" };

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

describe("a group", () => {
    const addInside = (fields: Field[], parent: string, id: string, description: FieldDescription) =>
        addField(fields, id, description, parent);
    const EMPTY: Field = { id: "l", name: "lines", type: "group", list: true };

    test("has fields of its own, in the order dictated, and can be a list like any other field", () => {
        const group = add([TOTAL], "l", { name: "lines", type: "group", list: true });
        expect(group).toEqual([TOTAL, EMPTY]);
        const one = addInside(group, "l", "n", { name: "pizza name", type: "text" }).unwrap();
        const two = addInside(one, "l", "q", { name: "quantity", type: "whole_number", list: false }).unwrap();
        expect(two).toEqual([TOTAL, LINES]);
        expect(add([], "x", { name: "extras", list: true })).toEqual([
            { id: "x", name: "extras", type: null, list: true },
        ]);
    });

    test("may be inside another group", () => {
        const inner = addInside([LINES], "l", "d", { name: "discount", type: "group" }).unwrap();
        const fields = addInside(inner, "d", "a", { name: "amount", type: "amount_of_money" }).unwrap();
        expect(fields[0]!.fields![2]).toEqual({
            id: "d",
            name: "discount",
            type: "group",
            fields: [{ id: "a", name: "amount", type: "amount_of_money" }],
        });
    });

    test("can't contain itself", () => {
        const reason = addInside([TOTAL], "l", "l", { name: "lines", type: "group" }).unwrapErr().reason;
        expect(reason).toMatch(/no field with ID "l"/);
    });

    test("is the only field that takes fields inside", () => {
        const reason = addInside([TOTAL], "t", "x", { name: "tax", type: "text" }).unwrapErr().reason;
        expect(reason).toMatch(/"total" is no group/);
    });

    test("has fields whose names differ from each other, not from those outside", () => {
        const outside = addField([LINES], "q2", { name: "quantity", type: "whole_number" });
        expect(outside.isOk()).toBe(true);
        const inside = addInside([LINES], "l", "q2", { name: "Quantity", type: "text" }).unwrapErr().reason;
        expect(inside).toMatch(/already is a field "quantity"/);
    });

    test("keeps the fields inside when it is described anew, and loses them when it is no group any more", () => {
        const renamed = changeField([LINES], "l", { name: "items", type: "group", list: false }).unwrap();
        expect(renamed).toEqual([{ id: "l", name: "items", type: "group", fields: [NAME, QUANTITY] }]);
        expect(changeField([LINES], "l", { name: "lines", type: "text" }).unwrap()).toEqual([
            { id: "l", name: "lines", type: "text" },
        ]);
    });

    test("has fields that can be changed and removed one by one", () => {
        expect(changeField([TOTAL, LINES], "q", { name: "amount", type: null }).unwrap()).toEqual([
            TOTAL,
            { ...LINES, fields: [NAME, { id: "q", name: "amount", type: null }] },
        ]);
        expect(changeField([LINES], "q", { name: "Pizza Name", type: "text" }).unwrapErr().reason).toMatch(
            /already is a field "pizza name"/,
        );
        expect(removeField([TOTAL, LINES], "q")).toEqual([TOTAL, { ...LINES, fields: [NAME] }]);
    });

    test("takes the fields inside with it when it is removed", () => {
        expect(removeField([TOTAL, LINES], "l")).toEqual([TOTAL]);
    });

    test("without its last field is described no more", () => {
        expect(removeField([{ ...LINES, fields: [NAME] }], "n")).toEqual([EMPTY]);
        expect(removeField([TOTAL], "t")).toBeUndefined();
    });
});

test("all fields are the groups and those inside them, each group before its own", () => {
    expect(allFields([LINES, TOTAL]).map((f) => f.id)).toEqual(["l", "n", "q", "t"]);
});

describe("copying fields", () => {
    const newId = (id: string) => `copy-${id}`;

    test("gives each copy a new ID, inside groups too, and leaves the originals as they are", () => {
        const from = [LINES, TOTAL];
        const before = structuredClone(from);
        const copies = copyFields(from, [], newId);
        expect(copies).toEqual([
            {
                ...LINES,
                id: "copy-l",
                fields: [
                    { ...NAME, id: "copy-n" },
                    { ...QUANTITY, id: "copy-q" },
                ],
            },
            { ...TOTAL, id: "copy-t" },
        ]);
        expect(changeField(copies, "copy-q", { name: "amount", type: null }).isOk()).toBe(true);
        expect(from).toEqual(before);
    });

    test("adds them after the fields already there, and keeps one that has the same name", () => {
        const own: Field = { id: "own", name: "Total", type: null };
        expect(copyFields([QUANTITY, TOTAL], [own], newId)).toEqual([own, { ...QUANTITY, id: "copy-q" }]);
    });
});

describe("counting", () => {
    const EXTRAS: Field = { id: "x", name: "extras", type: null };

    test("says how many fields there are, and how many of them are undecided", () => {
        expect(countFields([])).toEqual({ all: 0, undecided: 0 });
        expect(countFields([QUANTITY, EXTRAS])).toEqual({ all: 2, undecided: 1 });
    });

    test("takes the fields inside a group, not the group itself", () => {
        expect(countFields([TOTAL, { ...LINES, fields: [NAME, QUANTITY, EXTRAS] }])).toEqual({ all: 4, undecided: 1 });
    });

    test("takes a group as one undecided field while nobody has described a field inside", () => {
        expect(countFields([TOTAL, { id: "l", name: "lines", type: "group" }])).toEqual({ all: 2, undecided: 1 });
    });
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
        ["it became a list", [QUANTITY], [{ ...QUANTITY, list: true }]],
        ["a field inside a group changed", [LINES], [{ ...LINES, fields: [NAME, { ...QUANTITY, type: null }] }]],
        ["it now carries no data", undefined, []],
    ])("are not, if %s", (_, a, b) => {
        expect(sameFields(a, b)).toBe(false);
    });
});

describe("the way to a field", () => {
    const text = (id: string, name: string, fields?: Field[]): Field => ({
        id,
        name,
        type: fields ? "group" : "text",
        ...(fields && { fields }),
    });
    const party = [text("name", "name")];
    const fields = [text("from", "sender", party), text("to", "recipient", party)];
    const ids = (way: Field[] | undefined) => way?.map((f) => f.id);

    test("is there for each field, also twice for one that two fields hold", () => {
        expect(allWays(fields).map(ids)).toEqual([["from"], ["from", "name"], ["to"], ["to", "name"]]);
    });

    test("is found by its steps from the outermost field on, and not if one of them leads nowhere", () => {
        const along = (...steps: string[]) => ids(wayAlong(fields, steps, (f, name) => f.name === name));
        expect(along("recipient", "name")).toEqual(["to", "name"]);
        expect(along("recipient")).toEqual(["to"]);
        expect(along("name")).toBeUndefined();
        expect(along("recipient", "city")).toBeUndefined();
        expect(along()).toBeUndefined();
    });
});
