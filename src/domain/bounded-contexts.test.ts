import { describe, expect, test } from "bun:test";
import {
    type BoundedContextInRoom,
    boundedContextName,
    boundedContextRename,
    forNewModel,
    mayRemove,
    withTheirModels,
} from "./bounded-contexts";

const ORDERING: BoundedContextInRoom = { number: 2, name: "Ordering", modelCount: 3 };
const WAREHOUSE: BoundedContextInRoom = { number: 5, name: "Warehouse", modelCount: 0 };
const BOTH = [ORDERING, WAREHOUSE];

describe("the name of a Bounded Context", () => {
    test("is kept trimmed, with up to 80 characters", () => {
        expect(boundedContextName("  Payments ", BOTH).unwrap()).toBe("Payments");
        expect(boundedContextName("x".repeat(80), BOTH).unwrap()).toBe("x".repeat(80));
    });

    test("is refused if it is empty, too long, or taken in the Room in any case", () => {
        const refused = (raw: string) => boundedContextName(raw, BOTH).unwrapErr();
        expect(refused("  ")).toEqual({ kind: "invalidBoundedContextName", reason: "empty" });
        expect(refused("x".repeat(81))).toEqual({ kind: "invalidBoundedContextName", reason: "tooLong" });
        expect(refused(" WAREHOUSE ")).toEqual({ kind: "invalidBoundedContextName", reason: "taken" });
    });

    test("may change only its case, but not become another one's", () => {
        expect(boundedContextRename(WAREHOUSE, "WareHouse", BOTH).unwrap()).toBe("WareHouse");
        expect(boundedContextRename(WAREHOUSE, "ordering", BOTH).unwrapErr().reason).toBe("taken");
    });
});

describe("removing a Bounded Context", () => {
    test("works while no Model belongs to it", () => {
        expect(mayRemove(WAREHOUSE, BOTH).isOk()).toBe(true);
    });

    test("is refused while a Model belongs to it", () => {
        expect(mayRemove(ORDERING, BOTH).unwrapErr()).toEqual({ kind: "notRemovable", reason: "hasModels" });
    });

    test("is refused for the last one of the Room, also without Models", () => {
        expect(mayRemove(WAREHOUSE, [WAREHOUSE]).unwrapErr()).toEqual({ kind: "notRemovable", reason: "last" });
    });
});

test("a new Model belongs to the Bounded Context with the lowest number", () => {
    expect(forNewModel([WAREHOUSE, ORDERING])).toBe(ORDERING);
});

test("a Bounded Context is listed with its Models, those taken off too, which are the ones that count", () => {
    const model = (number: number, boundedContext: number, title: string | null, takenOff = false) => ({
        number,
        boundedContext: { number: boundedContext, name: "as read with the Model" },
        model: { title },
        takenOff,
    });
    const listed = withTheirModels(
        [ORDERING, WAREHOUSE],
        [model(1, 5, "Restock"), model(2, 2, null), model(4, 5, "Count Stock", true)],
    );
    expect(listed).toEqual([
        { number: 2, name: "Ordering", modelCount: 1, models: [{ number: 2, title: null, takenOff: false }] },
        {
            number: 5,
            name: "Warehouse",
            modelCount: 2,
            models: [
                { number: 1, title: "Restock", takenOff: false },
                { number: 4, title: "Count Stock", takenOff: true },
            ],
        },
    ]);
});
