// The pizza example from end to end (#105): from the change lists of its Models to the file a Modeler downloads. The two
// files in `docs/examples/` are golden files, and the example for readers of the schema. When a change to the Blueprint
// is meant, write them again and read what Git shows: UPDATE_EXAMPLES=1 bun test pizza-blueprint

import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import type { Change } from "../domain/model";
import { MENU, ORDER, pizzaRoomWithDelivery } from "../domain/pizza-models";
import type { Archetype } from "../domain/platform";
import SCHEMA from "../domain/schemas/blueprint/1.json";
import { blueprintService } from "./blueprint-service";
import { fakeChangeProposer, fakeDatabase } from "./fakes";
import { roomService } from "./room-service";

const ROOM = "AbCdEfGhIjKlMnOpQr-_09";

/** Exports "Menu" and "Order a Pizza" together. "Delivery" hangs on the Wall too, but isn't ticked. */
async function exportPizza(choice: { archetypes: Archetype[]; strict?: boolean }, order: Change[] = []) {
    const db = fakeDatabase();
    const rooms = roomService({
        transactions: db.transactions,
        newRoomId: () => ROOM,
        changeProposer: fakeChangeProposer([]).proposer,
    });
    await rooms.create("Pizza Shop");
    const models = pizzaRoomWithDelivery({ order });
    for (let i = 0; i < Math.max(...models.map((m) => m.number)); i++) await rooms.newModel({ room: ROOM, wall: 1 });
    for (const { number, model } of models) {
        db.writeBehindTheBack({ room: ROOM, model: number }, (state) => ({ ...state, model }));
    }
    return blueprintService({ transactions: db.transactions }).exportModels(
        { room: ROOM, model: ORDER },
        { models: [MENU, ORDER], strict: false, ...choice },
    );
}

const EXAMPLES: { file: string; archetype: Archetype }[] = [
    { file: "pizza-web-application.blueprint.json", archetype: "web application" },
    { file: "pizza-cli.blueprint.json", archetype: "CLI" },
];

/** The answers to what the example leaves open. */
const DECIDED: Change[] = [
    { op: "change_field", id: "c1-special-wishes", name: "special wishes", type: "text", optional: true },
    { op: "change_rule", id: "has-a-line", text: "An Order has at least one Order Line.", rejection: "Order Empty" },
    { op: "remove_element", id: "h1" },
];

describe("the pizza Blueprint", () => {
    const validate = new Ajv2020({ allErrors: true }).compile(SCHEMA);

    for (const { file, archetype } of EXAMPLES) {
        test(`for a ${archetype} is ${file}, byte for byte, and valid against the schema`, async () => {
            const { text } = (await exportPizza({ archetypes: [archetype] })).unwrap();
            const example = Bun.file(new URL(`../../docs/examples/${file}`, import.meta.url));
            if (process.env["UPDATE_EXAMPLES"]) await example.write(text);
            expect(text).toBe(await example.text());
            expect(validate(JSON.parse(text)) ? [] : validate.errors).toEqual([]);
        });
    }

    test("isn't made when it has to be strict, because of exactly the open points of the example", async () => {
        const stopped = (await exportPizza({ archetypes: ["CLI"], strict: true })).unwrapErr();
        expect(stopped as unknown).toEqual({
            kind: "notDecided",
            undecided: [
                {
                    number: ORDER,
                    name: "Order a Pizza",
                    places: [
                        {
                            kind: "gap",
                            where: "Command “Add Pizza to Shopping Cart”, field “special wishes”",
                            reason: "type undecided",
                        },
                        {
                            kind: "gap",
                            where: "Aggregate “Order”, rule “An Order has at least one Order Line.”",
                            reason: "rejection not named",
                        },
                        {
                            kind: "hotSpot",
                            where: "Command “Add Pizza to Shopping Cart”",
                            text: "May a Customer still add pizzas to a Shopping Cart that was already ordered?",
                        },
                    ],
                },
            ],
        });
    });

    test("is made strict once these are decided", async () => {
        const archetypes: Archetype[] = ["web application", "CLI"];
        const { text } = (await exportPizza({ archetypes, strict: true }, DECIDED)).unwrap();
        expect(text).not.toContain('"gap"');
        expect(validate(JSON.parse(text)) ? [] : validate.errors).toEqual([]);
    });
});
