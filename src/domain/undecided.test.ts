import { describe, expect, test } from "bun:test";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { choose } from "./chosen-models";
import { applyChanges, type Change, emptyModel, type Model } from "./model";
import { DELIVERY, MENU, ORDER, pizzaRoomWithDelivery } from "./pizza-models";
import type { RoomModel } from "./references";
import { undecidedIn, undecidedPlaces } from "./undecided";

const placesIn = (model: Model, isChosen?: (n: number) => boolean) =>
    undecidedPlaces(model, undecidedIn(model, isChosen));
const inWords = (...changes: Change[]) =>
    placesIn(applyChanges(emptyModel(), changes)).map((p) =>
        p.kind === "gap" ? `${p.where}: ${p.reason}` : `${p.where}? ${p.text}`,
    );

describe("what is undecided in a Model", () => {
    test("are its Gaps and its Hot Spots, each with its Element", () => {
        const { chosen } = choose([ORDER], pizzaRoomWithDelivery());
        expect(placesIn(chosen[0]!.model)).toEqual([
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
        ]);
    });

    test("names every place that can have a Gap", () => {
        expect(
            inWords(
                { op: "add_element", id: "c", kind: "command", label: "Open Account" },
                { op: "add_element", id: "k", kind: "component", label: "Account" },
                { op: "add_element", id: "r", kind: "read_model", label: "Rates" },
                { op: "add_element", id: "h", kind: "hot_spot", label: "Who pays?" },
                { op: "set_carries_no_data", id: "r", carriesNoData: true },
                { op: "add_link", from: "c", to: "k" },
                { op: "add_field", id: "o", of: "c", name: "owner", type: "group" },
                { op: "add_field", id: "a", of: "c", parent: "o", name: "age" },
                { op: "add_field", id: "b", of: "k", name: "balance", type: "amount_of_money" },
                { op: "add_ddd_element", id: "m", kind: "value_object", name: "Money", belongsTo: "k" },
                { op: "add_ddd_element", id: "s", kind: "undecided_service", name: "Checker", belongsTo: "k" },
                { op: "add_operation", id: "w", of: "k", name: "Withdraw" },
            ),
        ).toEqual([
            "Command “Open Account”, field “owner › age”: type undecided",
            "Operation of Command “Open Account”, field “balance”: origin unknown",
            "Lookup of Read Model “Rates”: lookup undecided",
            "Value Object “Money”: no fields described",
            "Service “Checker”: sort of service undecided",
            "Operation “Withdraw”: no fields described",
            "null? Who pays?",
        ]);
    });

    test("is not what the Model refers to in another one", () => {
        expect(placesIn(choose([DELIVERY], pizzaRoomWithDelivery()).chosen[0]!.model)).toEqual([]);
    });

    test("is undecided at an original too, but only at the original if both Models are chosen", () => {
        const room = pizzaRoomWithDelivery().map((m) =>
            m.number === ORDER
                ? { ...m, model: applyChanges(m.model, [{ op: "add_field", id: "x", of: "e2", name: "tip" }]) }
                : m,
        );
        const delivery = choose([DELIVERY], room).chosen[0]!.model;
        expect(placesIn(delivery)).toEqual([
            {
                kind: "gap",
                where: "Domain Event “Order Placed” from “Order a Pizza”, field “tip”",
                reason: "type undecided",
            },
        ]);
        expect(placesIn(delivery, (n) => n === ORDER)).toEqual([]);
    });

    describe("at an original in a Model that isn't chosen", () => {
        const rates = applyChanges(emptyModel(), [
            { op: "set_title", title: "Rates" },
            { op: "add_element", id: "change", kind: "command", label: "Change Rate" },
            { op: "add_element", id: "rate", kind: "component", label: "Rate" },
            { op: "add_element", id: "changed", kind: "domain_event", label: "Rate Changed" },
            { op: "add_element", id: "list", kind: "read_model", label: "Rates" },
            { op: "add_link", from: "change", to: "rate" },
            { op: "add_link", from: "rate", to: "changed", command: "change" },
            { op: "add_link", from: "changed", to: "list" },
            { op: "set_carries_no_data", id: "change", carriesNoData: true },
            { op: "add_field", id: "old", of: "changed", name: "old rate", type: "decimal_number" },
            { op: "add_field", id: "margin", of: "list", name: "margin", type: "decimal_number" },
        ]);
        const loans = (others: RoomModel[]) =>
            applyChanges(
                emptyModel(),
                [
                    { op: "add_element", id: "e", kind: "domain_event", label: "Rate Changed" },
                    { op: "add_element", id: "r", kind: "read_model", label: "Rates" },
                    { op: "set_reference", id: "e", model: 1, original: "changed" },
                    { op: "set_reference", id: "r", model: 1, original: "list" },
                ],
                { room: { number: 2, models: others } },
            );
        const roomWith = (...changes: Change[]): RoomModel[] => {
            const others = [{ number: 1, boundedContext: DEFAULT_CONTEXT, model: applyChanges(rates, changes) }];
            return [...others, { number: 2, boundedContext: DEFAULT_CONTEXT, model: loans(others) }];
        };
        const wordsFor = (room: RoomModel[], numbers: number[]) =>
            choose(numbers, room)
                .chosen.flatMap(({ model }) => placesIn(model, (n) => numbers.includes(n)))
                .map((p) => p.kind === "gap" && `${p.where}: ${p.reason}`);
        const UNKNOWN_FIELDS = [
            "Domain Event “Rate Changed” from “Rates”, field “old rate”: origin unknown",
            "Read Model “Rates” from “Rates”, field “margin”: origin unknown",
        ];

        test("are also the unknown origins of its fields and its lookup", () => {
            expect(wordsFor(roomWith(), [2])).toEqual([
                ...UNKNOWN_FIELDS,
                "Lookup of Read Model “Rates” from “Rates”: lookup undecided",
            ]);
        });

        test("are what is undecided about the inputs of its lookup", () => {
            const room = roomWith({ op: "add_field", id: "bank", of: "list", part: "inputs", name: "bank" });
            expect(wordsFor(room, [2])).toEqual([
                ...UNKNOWN_FIELDS,
                "Lookup of Read Model “Rates” from “Rates”, field “bank”: type undecided",
            ]);
        });

        test("are at the original only, if both Models are chosen", () => {
            const both = wordsFor(roomWith(), [1, 2]);
            expect(both).toContain("Domain Event “Rate Changed”, field “old rate”: origin unknown");
            expect(both.filter((words) => words !== false && words.includes("from “Rates”"))).toEqual([]);
        });

        test("are marked in the Blueprint, which shows the lookup of the original", () => {
            const chosen = choose(
                [2],
                roomWith({ op: "add_field", id: "bank", of: "list", part: "inputs", name: "bank" }),
            );
            const { domainEvents, readModels } = blueprintOf(chosen).models[0]!.eventStorming;
            const unknown = [{ mark: "gap", reason: "origin unknown" }];
            expect(domainEvents[0]!.fields).toMatchObject([{ name: "old rate", marks: unknown }]);
            expect(readModels[0]).toMatchObject({
                fields: [{ name: "margin", marks: unknown }],
                lookup: { inputs: [{ name: "bank", marks: [{ mark: "gap", reason: "type undecided" }] }] },
            });
            const undecided = blueprintOf(choose([2], roomWith())).models[0]!.eventStorming;
            expect(undecided.readModels[0]!.lookup).toEqual({ marks: [{ mark: "gap", reason: "lookup undecided" }] });
            expect(
                blueprintOf(choose([1, 2], roomWith())).models[1]!.eventStorming.readModels[0]!.lookup,
            ).toBeUndefined();
        });
    });

    test("is as many Gaps as the Blueprint marks", () => {
        const room = pizzaRoomWithDelivery();
        for (const numbers of [[MENU], [ORDER], [DELIVERY], [ORDER, DELIVERY], [MENU, ORDER, DELIVERY]]) {
            const chosen = choose(numbers, room);
            const gaps = chosen.chosen.flatMap(({ model }) => undecidedIn(model, (n) => numbers.includes(n)).gaps);
            const marked = JSON.stringify(blueprintOf(chosen).models).match(/"mark":"gap"/g) ?? [];
            expect(marked).toHaveLength(gaps.length);
        }
    });
});
