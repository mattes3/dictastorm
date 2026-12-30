// Three Models of one Bounded Context that all describe a part of the Component "Stock Item". Only tests use them.

import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { applyWithNotes, type Change, emptyModel } from "./model";
import type { RoomModel } from "./references";

export const SUPPLY = 5;
export const ORDERS = 2;
export const AUDIT = 9;
/** What the Component is called in each Model. */
export const ITEM: Record<number, string> = { [SUPPLY]: "stock", [ORDERS]: "item", [AUDIT]: "it" };
export const NUMBERS = [ORDERS, SUPPLY, AUDIT];

/** The Room with these changes to the Model with this number, dictated there. */
export const withChanges = (room: RoomModel[], number: number, changes: Change[]): RoomModel[] =>
    room.map((m) =>
        m.number === number
            ? {
                  ...m,
                  model: applyWithNotes(m.model, changes, { language: "en", room: { number, models: room } }).model,
              }
            : m,
    );

/** A Command with its Domain Event, which both carry an amount and the ID of the Stock Item. */
const command = (id: string, label: string, event: string, component: string, refersTo = component): Change[] => [
    { op: "add_element", id, kind: "command", label },
    { op: "add_element", id: `${id}-e`, kind: "domain_event", label: event },
    { op: "add_link", from: id, to: component },
    { op: "add_link", from: component, to: `${id}-e`, command: id },
    ...[id, `${id}-e`].flatMap((of): Change[] => [
        { op: "add_field", id: `${of}-n`, of, name: "amount", type: "whole_number" },
        { op: "add_field", id: `${of}-i`, of, name: "stock ID", type: "id", identifies: "Stock Item", refersTo },
    ]),
];

/**
 * Three Models of one Bounded Context: a supplier delivers goods, a customer orders and the stock is taken. The
 * Commands of the first two have the same IDs on purpose.
 */
export function threeModels(more: Change[] = []): RoomModel[] {
    const empty = NUMBERS.map((number) => ({ number, boundedContext: DEFAULT_CONTEXT, model: emptyModel() }));
    const supplied = withChanges(empty, SUPPLY, [
        { op: "set_title", title: "Supplier delivers goods" },
        { op: "add_element", id: "stock", kind: "component", label: "Stock Item" },
        { op: "add_field", id: "free", of: "stock", name: "amount", type: "whole_number" },
        { op: "add_field", id: "sku", of: "stock", name: "SKU", type: "text" },
        { op: "add_ddd_element", id: "batch", kind: "entity", name: "Batch", belongsTo: "stock" },
        { op: "add_field", id: "no", of: "batch", name: "number", type: "text" },
        {
            op: "add_field",
            id: "batches",
            of: "stock",
            name: "batches",
            type: "ddd_element",
            holds: "batch",
            list: true,
        },
        { op: "add_rule", id: "r1", of: "stock", text: "The amount is never below zero.", rejection: "Too Few" },
        ...command("c", "Add Stock", "Stock Added", "stock"),
        ...more,
    ]);
    const refer = (id: string): Change[] => [
        { op: "add_element", id, kind: "component", label: "Stock Item" },
        { op: "set_reference", id, model: SUPPLY, original: "stock" },
    ];
    const ordered = withChanges(supplied, ORDERS, [
        { op: "set_title", title: "Customer order is fulfilled" },
        ...refer("item"),
        ...command("c", "Reserve Stock", "Stock Reserved", "item"),
        { op: "add_step", id: "s1", of: "c", text: "Takes the amount away." },
        { op: "add_element", id: "seen", kind: "read_model", label: "Reserved Items" },
        { op: "add_link", from: "c-e", to: "seen" },
        { op: "add_field", id: "seen-n", of: "seen", name: "amount", type: "whole_number" },
        { op: "set_only_one", id: "seen", onlyOne: true },
        { op: "add_step", id: "s2", of: "seen", on: "c-e", text: "Adds the amount." },
        { op: "add_element", id: "clerk", kind: "actor", label: "Clerk" },
        { op: "add_link", from: "clerk", to: "c" },
        { op: "add_link", from: "seen", to: "clerk" },
        { op: "add_element", id: "always", kind: "policy", label: "Tell the Shop" },
        { op: "add_link", from: "c-e", to: "always" },
    ]);
    return withChanges(ordered, AUDIT, [
        { op: "set_title", title: "Stock is taken" },
        ...refer("it"),
        ...command("count", "Correct Stock", "Stock Corrected", "it"),
        ...command("drop", "Drop Stock", "Stock Dropped", "it"),
    ]);
}
export const EVENT_SOURCED: Change[] = [{ op: "set_storage_style", id: "stock", storageStyle: "event_sourced" }];
