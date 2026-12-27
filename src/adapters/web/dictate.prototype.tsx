// PROTOTYPE, throw away. Answers "How Modelers find out what they can dictate" (issue #76, map #61):
// three variants of showing gaps, example sentences and optional things, switchable via `?variant=`.
// Built on the chosen variant of the prototype for #67 (stepping inside a Component, with the field panel).
// Run: `bun run prototype:dictate`, then open http://localhost:3004/.
// Stub Model in memory (the pizza example); nothing is saved, no Claude. PlantUML is the configured server.

import { Hono } from "hono";
import { raw } from "hono/html";
import HTMX from "htmx.org/dist/htmx.min.js" with { type: "text" };
import { Some } from "ts-results-es";
import { responsibilityPumlAliases } from "../../domain/generator";
import type { Element, Model } from "../../domain/model";
import type { State, Statement } from "../../domain/state";
import { type View, viewAliases, viewPuml } from "../../domain/views";
import { plantumlRenderer } from "../plantuml/plantuml";
import { Page } from "./page";
import SCRIPT from "./page.client.js" with { type: "text" };
import ROOM_SCRIPT from "./room.client.js" with { type: "text" };

if (process.env.NODE_ENV === "production") throw new Error("This prototype never runs in production.");
const PORT = 3004;
const VARIANTS = {
    A: "CHOSEN: at the gap, click it",
    B: "One list for the Model",
    C: "Under the field",
};
type Variant = keyof typeof VARIANTS;

// ---------- the stub: the pizza example ----------

/** No type means undecided. `holds` names a Value Object or an Entity; `group` holds fields. */
interface Field {
    name: string;
    type?: string;
    list?: boolean;
    optional?: boolean;
    group?: Field[];
    holds?: string;
}
interface Operation {
    name: string;
    inputs: Field[];
    /** What a computed operation takes and gives, by Element ID. */
    takes?: string;
    gives?: string[];
    result?: Field;
    rules?: string[];
    steps?: string[];
}
interface Service {
    name: string;
    sort: "Application Service" | "Domain Service" | null;
    computed?: boolean;
    operations: Operation[];
}
interface Thing {
    name: string;
    fields: Field[];
    rules?: string[];
}
interface Dictated {
    keepsNoData?: boolean;
    aggregate?: Omit<Thing, "name">;
    entities?: Thing[];
    values?: Thing[];
    services?: Service[];
    factories?: { name: string; creates: string; inputs: Field[]; steps?: string[] }[];
    /** Rules and steps on computed operations, by Command or Domain Event ID. */
    on?: Record<string, { rules?: string[]; steps?: string[] }>;
}

const el = (id: string, kind: Element["kind"], label: string, more: Partial<Element> = {}): Element => ({
    id,
    kind,
    label,
    role: null,
    ...more,
});
const MODEL: Model = {
    title: "Order a pizza",
    elements: [
        el("customer", "actor", "Customer", { role: "trigger" }),
        el("menu", "read_model", "Menu"),
        el("add", "command", "Add Pizza to Shopping Cart", { role: "trigger", handledBy: "cart" }),
        el("cart", "component", "Shopping Cart"),
        el("added", "domain_event", "Pizza Added", { resultsFrom: "add" }),
        el("cartview", "read_model", "Shopping Cart"),
        el("voucher", "command", "Redeem Voucher", { handledBy: "check" }),
        el("check", "component", "Voucher Check"),
        el("redeemed", "domain_event", "Voucher Redeemed", { resultsFrom: "voucher" }),
        el("place", "command", "Place Order", { handledBy: "order" }),
        el("order", "component", "Order"),
        el("placed", "domain_event", "Order Placed", { resultsFrom: "place" }),
        el("cook", "policy", "Cook every placed Order"),
        el("bake", "command", "Bake Pizza", { handledBy: "kitchen" }),
        el("kitchen", "system", "Kitchen"),
        el("baked", "domain_event", "Pizza Baked", { resultsFrom: "bake", role: "outcome" }),
        el("cancel", "command", "Cancel Order", { handledBy: "shop" }),
        el("shop", "system", "Pizza Shop", { systemUnderDesign: true }),
        el("cancelled", "domain_event", "Order Cancelled", { resultsFrom: "cancel", role: "outcome" }),
    ],
    links: [
        { from: "menu", to: "customer", command: "add" },
        { from: "customer", to: "add" },
        { from: "added", to: "cartview" },
        { from: "cartview", to: "customer", command: "place" },
        { from: "customer", to: "voucher" },
        { from: "customer", to: "place" },
        { from: "placed", to: "cook" },
        { from: "cook", to: "bake" },
        { from: "customer", to: "cancel" },
    ],
};

const pizzaId: Field = { name: "pizza", type: "ID of Pizza" };
const quantity: Field = { name: "quantity", type: "whole number" };
const cartId: Field = { name: "shopping cart", type: "ID of Shopping Cart" };
const FIELDS: Record<string, Field[]> = {
    menu: [
        {
            name: "pizzas",
            list: true,
            group: [
                pizzaId,
                { name: "name", type: "text" },
                { name: "price", type: "amount of money" },
                { name: "size", type: "choice: small, medium, large" },
            ],
        },
    ],
    add: [cartId, pizzaId, quantity, { name: "special wishes", optional: true }],
    added: [cartId, pizzaId, quantity],
    cartview: [
        { name: "lines", list: true, holds: "Line Item" },
        { name: "total", type: "amount of money" },
    ],
    voucher: [cartId, { name: "voucher code", type: "text" }],
    redeemed: [cartId, { name: "discount" }],
    place: [cartId, { name: "delivery address" }],
    bake: [pizzaId, { name: "ready by", type: "time of day", optional: true }],
};
const DICTATED: Record<string, Dictated> = {
    cart: {
        aggregate: {
            fields: [
                { name: "customer", type: "ID of Customer" },
                { name: "line items", list: true, holds: "Line Item" },
            ],
            rules: [
                "Each pizza has at most one Line Item.",
                "A Shopping Cart holds at most 20 pizzas in total, all Line Items taken together.",
            ],
        },
        values: [{ name: "Line Item", fields: [pizzaId, quantity], rules: ["The quantity is at least 1."] }],
        services: [
            {
                name: "Cart Pricing",
                sort: null,
                operations: [
                    {
                        name: "calculate total",
                        inputs: [{ name: "line items", list: true, holds: "Line Item" }],
                        result: { name: "total", type: "amount of money" },
                        rules: ["From three pizzas on, the cheapest one is free."],
                    },
                ],
            },
        ],
        factories: [
            { name: "Cart Factory", creates: "Shopping Cart", inputs: [{ name: "customer", type: "ID of Customer" }] },
        ],
        on: {
            add: {
                steps: [
                    "Find the Line Item for this pizza.",
                    "If there is one, raise its quantity.",
                    "Otherwise add a new Line Item.",
                    "Refuse the Command if the Shopping Cart would hold more than 20 pizzas.",
                ],
            },
        },
    },
    check: { keepsNoData: true, on: { voucher: { rules: ["A voucher can be redeemed only once."] } } },
    cook: { on: { placed: { steps: ["Issue one Bake Pizza for each pizza in the Order."] } } },
};

const said = (id: string, modeler: string, text: string, summary: string): Statement => ({
    id,
    text,
    modeler,
    summary,
    status: "done",
    error: null,
    failure: null,
    modelBefore: null,
});
const state: State = {
    model: MODEL,
    statements: [
        said("s1", "Ada", "The customer adds a pizza to the shopping cart", "Added Add Pizza to Shopping Cart."),
        said("s2", "Ada", "The shopping cart is a component", "Added Component Shopping Cart."),
        said("s3", "Tom", "The customer places the order, the kitchen bakes each pizza", "Added 5 Elements."),
        said("s4", "Ada", "A shopping cart consists of line items", "Added Line Item to Shopping Cart."),
        said("s5", "Tom", "A line item has a pizza ID and a quantity", "Described the fields of Line Item."),
    ],
};

// ---------- the DDD Layer: computed from the Model, with the dictated details ----------

interface Module {
    element: Element;
    services: Service[];
    aggregate: Thing | null;
    aggregateDescribed: boolean;
    entities: Thing[];
    values: Thing[];
    factories: NonNullable<Dictated["factories"]>;
}
const byId = new Map(MODEL.elements.map((e) => [e.id, e]));
const labelOf = (id: string) => byId.get(id)!.label;
const commandsOf = (id: string) => MODEL.elements.filter((e) => e.kind === "command" && e.handledBy === id);
const eventsOf = (id: string) => MODEL.elements.filter((e) => e.kind === "domain_event" && e.resultsFrom === id);
const linked = (from: string) => MODEL.links.filter((l) => l.from === from).map((l) => l.to);
const isGap = (e: Element) => e.kind === "command" && !!byId.get(e.handledBy ?? "")?.systemUnderDesign;

function moduleOf(element: Element, full: boolean): Module {
    const d = (full && DICTATED[element.id]) || {};
    const operations: Operation[] =
        element.kind === "policy"
            ? MODEL.links
                  .filter((l) => l.to === element.id)
                  .map((l) => ({
                      name: `on ${labelOf(l.from)}`,
                      inputs: [],
                      takes: l.from,
                      gives: linked(element.id),
                      ...d.on?.[l.from],
                  }))
            : commandsOf(element.id).map((c) => ({
                  name: c.label,
                  inputs: [],
                  takes: c.id,
                  gives: eventsOf(c.id).map((e) => e.id),
                  ...d.on?.[c.id],
              }));
    return {
        element,
        services: [
            { name: `${element.label} Service`, sort: "Application Service", computed: true, operations },
            ...(d.services ?? []),
        ],
        aggregate:
            element.kind === "component" && !d.keepsNoData
                ? { name: element.label, fields: d.aggregate?.fields ?? [], rules: d.aggregate?.rules }
                : null,
        aggregateDescribed: !!d.aggregate,
        entities: d.entities ?? [],
        values: d.values ?? [],
        factories: d.factories ?? [],
    };
}
const fieldsOf = (id: string, full: boolean) => (full && FIELDS[id]) || [];

/** Counts the fields inside groups and Value Objects, as #63 decided. */
function countFields(fields: Field[]): { all: number; undecided: number } {
    let all = 0;
    let undecided = 0;
    for (const f of fields) {
        const inner = f.group ?? DICTATED.cart!.values!.find((v) => v.name === f.holds)?.fields;
        const c = inner ? countFields(inner) : { all: 1, undecided: f.type ? 0 : 1 };
        all += c.all;
        undecided += c.undecided;
    }
    return { all, undecided };
}
const typeText = (f: Field) =>
    `${f.list ? "list of " : ""}${f.holds ?? (f.group ? (f.list ? "groups" : "group") : (f.type ?? "undecided"))}`.trim();
const isUndecided = (f: Field) => !f.type && !f.holds && !f.group;

// ---------- the gaps, and what else can be said ----------

/** An example sentence per dictation language. The part in [brackets] is the Modeler's to replace. */
interface Say {
    en: string;
    de: string;
}
interface Gap {
    key: string;
    /** The Component, Policy or System it is in; a Read Model belongs to none. */
    place: string | null;
    element: string;
    layer: "es" | "ddd";
    what: string;
    says: Say[];
}
interface Tip {
    what: string;
    say: Say;
}
const say = (en: string, de: string): Say => ({ en, de });

function gapsOf(full: boolean): Gap[] {
    const gaps: Gap[] = [];
    for (const e of MODEL.elements) {
        const n = e.label;
        const place = e.kind === "read_model" ? null : ownerOf(e.id);
        const add = (key: string, layer: Gap["layer"], what: string, ...says: Say[]) =>
            gaps.push({ key, place, element: e.id, layer, what, says });
        if (isGap(e))
            add(
                `component:${e.id}`,
                "es",
                "not assigned to a Component",
                say(`The component [Order] handles ${n}.`, `Die Komponente [Order] behandelt ${n}.`),
            );
        if (hasFields(e)) {
            const fields = fieldsOf(e.id, full);
            if (!fields.length)
                add(
                    `fields:${e.id}`,
                    "es",
                    "no fields described",
                    say(`${n} contains [the order ID and a reason].`, `${n} enthält [die Bestell-ID und einen Grund].`),
                    say(`${n} carries no data.`, `${n} hat keine Daten.`),
                );
            for (const f of fields.filter(isUndecided))
                add(
                    `type:${e.id}:${f.name}`,
                    "es",
                    `type of “${f.name}” undecided`,
                    say(`The ${f.name} in ${n} is [a text].`, `„${f.name}“ in ${n} ist [ein Text].`),
                    say(
                        `The ${f.name} in ${n} consists of [a street, a postcode and a city].`,
                        `„${f.name}“ in ${n} besteht aus [Straße, Postleitzahl und Ort].`,
                    ),
                );
        }
        if (e.kind === "read_model")
            add(
                `lookup:${e.id}`,
                "ddd",
                "lookup undecided",
                say(`The read model ${n} is found by [its ID].`, `Das Read Model ${n} wird über [seine ID] gefunden.`),
                say(`There is only one ${n}.`, `Es gibt nur ein Read Model ${n}.`),
            );
        if (full && ORIGINS[e.id])
            add(
                `origin:${e.id}:${ORIGINS[e.id]}`,
                "ddd",
                `origin of “${ORIGINS[e.id]}” unknown`,
                say(
                    `${n} takes the ${ORIGINS[e.id]} from [the read model Menu].`,
                    `${n} bekommt „${ORIGINS[e.id]}“ aus [dem Read Model Menu].`,
                ),
            );
        const d = (full && DICTATED[e.id]) || {};
        d.aggregate?.rules?.forEach((r, i) => {
            const short = r.split(" ").slice(0, 6).join(" ");
            add(
                `rejection:${e.id}:${i}`,
                "ddd",
                `rejection not named: “${short}…”`,
                say(
                    `If “${short}…” is broken, reject it with [Cart Full].`,
                    `Wenn „${short}…“ verletzt wird, lehne mit [Cart Full] ab.`,
                ),
                say(
                    `The rule “${short}…” can't be broken, because [the quantity is increased].`,
                    `Die Regel „${short}…“ kann nicht verletzt werden, weil [die Menge erhöht wird].`,
                ),
            );
        });
        for (const s of d.services ?? [])
            if (!s.sort)
                add(
                    `sort:${e.id}:${s.name}`,
                    "ddd",
                    `sort of service “${s.name}” undecided`,
                    say(`${s.name} is [a domain service].`, `${s.name} ist [ein Domain Service].`),
                );
    }
    return gaps;
}
/** Fields whose origin Dictastorm could not match (stub). */
const ORIGINS: Record<string, string> = { cartview: "total", redeemed: "discount" };

/** The gaps of the request being answered; `red` finds a gap's number in them. */
let current: Gap[] = [];
/** Red text whose color carries the gap's number, so that the page script can tell which gap was clicked. */
const red = (key: string, text: string) =>
    `<color:#B000${(0x20 + Math.max(0, current.findIndex((g) => g.key === key) + 1)).toString(16)}>${text}</color>`;

type Spot =
    | "view"
    | "command"
    | "domain_event"
    | "read_model"
    | "component"
    | "aggregate"
    | "service"
    | "repository"
    | "value"
    | "policy"
    | "system";
/** Things that are optional and never a gap. */
function tipsOf(spot: Spot, n: string): Tip[] {
    const tip = (what: string, en: string, de: string): Tip => ({ what, say: say(en, de) });
    switch (spot) {
        case "view":
            return [
                tip(
                    "Policy",
                    "Whenever [an order is placed], then [the kitchen bakes the pizza].",
                    "Immer wenn [eine Bestellung aufgegeben wurde], dann [backt die Küche die Pizza].",
                ),
                tip(
                    "Read Model",
                    "The customer sees [the status of the order].",
                    "Der Kunde sieht [den Status der Bestellung].",
                ),
                tip(
                    "Component",
                    "The component [Delivery] handles [Assign Driver].",
                    "Die Komponente [Delivery] behandelt [Assign Driver].",
                ),
                tip(
                    "Hot Spot",
                    "Hot Spot: [what happens when the oven breaks down?]",
                    "Hot Spot: [was passiert, wenn der Ofen ausfällt?]",
                ),
            ];
        case "command":
        case "domain_event":
            return [
                tip("Optional field", `${n} may contain [a comment].`, `${n} kann [einen Kommentar] enthalten.`),
                tip(
                    "Same fields",
                    `${n} carries the same fields as [Place Order].`,
                    `${n} hat dieselben Felder wie [Place Order].`,
                ),
            ];
        case "read_model":
            return [
                tip(
                    "Field",
                    `The read model ${n} also shows [the number of pizzas].`,
                    `Das Read Model ${n} zeigt auch [die Anzahl der Pizzen].`,
                ),
                tip(
                    "Steps",
                    `When [Pizza Added] happens, ${n} [adds a line].`,
                    `Wenn [Pizza Added] passiert, [fügt] ${n} [eine Zeile hinzu].`,
                ),
            ];
        case "aggregate":
            return [
                tip(
                    "Field",
                    `The aggregate ${n} has [a delivery address].`,
                    `Das Aggregat ${n} hat [eine Lieferadresse].`,
                ),
                tip(
                    "Entity or Value Object",
                    `${n} contains a list of [the value object Topping].`,
                    `${n} enthält eine Liste [des Value Objects Topping].`,
                ),
                tip(
                    "Invariant",
                    `${n} always has [at most one voucher], otherwise reject with [Too Many Vouchers].`,
                    `${n} hat immer [höchstens einen Gutschein], sonst lehne mit [Too Many Vouchers] ab.`,
                ),
                tip(
                    "Operation",
                    `The aggregate ${n} has an operation [Change Quantity].`,
                    `Das Aggregat ${n} hat eine Operation [Change Quantity].`,
                ),
            ];
        case "service":
            return [
                tip(
                    "Steps",
                    `${n}: first [find the pizza], then [add it].`,
                    `${n}: zuerst [die Pizza suchen], dann [hinzufügen].`,
                ),
                tip(
                    "Business Rule",
                    `${n} works only [during opening hours].`,
                    `${n} geht nur [während der Öffnungszeiten].`,
                ),
                tip(
                    "Rejection",
                    `${n} is rejected with [Shop Closed] if [the shop is closed].`,
                    `${n} wird mit [Shop Closed] abgelehnt, wenn [der Laden geschlossen ist].`,
                ),
            ];
        case "repository":
            return [
                tip(
                    "Finder",
                    `${n} can find [all carts older than a day].`,
                    `${n} kann [alle Warenkörbe finden, die älter als ein Tag sind].`,
                ),
            ];
        case "value":
            return [
                tip("Field", `${n} also has [a price].`, `${n} hat auch [einen Preis].`),
                tip("Invariant", `In ${n}, [the price is never negative].`, `In ${n} ist [der Preis nie negativ].`),
                tip(
                    "Operation",
                    `${n} has an operation [Increase Quantity].`,
                    `${n} hat eine Operation [Increase Quantity].`,
                ),
            ];
        case "component":
            return [
                tip(
                    "Domain Service",
                    `${n} has a domain service [Delivery Pricing].`,
                    `${n} hat einen Domain Service [Delivery Pricing].`,
                ),
                tip(
                    "Factory",
                    `${n} has a factory that creates [an empty cart for a customer].`,
                    `${n} hat eine Factory, die [einen leeren Warenkorb für einen Kunden] erzeugt.`,
                ),
                tip("No data", `The component ${n} keeps no data.`, `Die Komponente ${n} speichert keine Daten.`),
            ];
        case "policy":
            return [
                tip(
                    "Steps",
                    `${n}: [issue one Bake Pizza for each pizza].`,
                    `${n}: [für jede Pizza ein Bake Pizza auslösen].`,
                ),
                tip(
                    "Business Rule",
                    `${n} applies only if [the order is paid].`,
                    `${n} gilt nur, wenn [die Bestellung bezahlt ist].`,
                ),
            ];
        case "system":
            return [
                tip(
                    "Domain Event",
                    `The ${n} reports that [the oven broke down].`,
                    `${n} meldet, dass [der Ofen ausgefallen ist].`,
                ),
            ];
    }
}
/** What can be said about each box inside a Component or Policy, by PlantUML alias. */
function tipsInside(id: string, full: boolean): Record<string, Tip[]> {
    const e = byId.get(id)!;
    if (e.kind === "system") return {};
    const m = moduleOf(e, full);
    const all: Record<string, Tip[]> = {};
    m.services.forEach((s, i) => {
        all[`${id}_s${i}`] = tipsOf("service", s.operations[0]?.name ?? s.name);
    });
    if (m.aggregate) {
        all[`${id}_agg`] = tipsOf("aggregate", e.label);
        all[`${id}_repo`] = tipsOf("repository", `${e.label} Repository`);
    }
    [...m.entities, ...m.values].forEach((v, i) => {
        all[`${id}_v${i}`] = tipsOf("value", v.name);
    });
    return all;
}
/** The one list for the open place, for variants B and C. */
function tipsAt(at: At): Tip[] {
    const e = byId.get(at.fields ?? at.inside ?? "");
    if (!e) return tipsOf("view", "");
    if (e.kind !== "component") return tipsOf(e.kind as Spot, e.label);
    return [
        ...(DICTATED[e.id]?.keepsNoData && at.full ? [] : tipsOf("aggregate", e.label)),
        ...tipsOf("service", commandsOf(e.id)[0]?.label ?? e.label),
        ...tipsOf("repository", `${e.label} Repository`),
        ...tipsOf("component", e.label),
    ];
}

// ---------- PlantUML: the sticky's second line, and class diagrams ----------

/** Puts "5 fields, 2 undecided" on the lowest lines of the sticky. */
function withCounts(puml: string, view: View, full: boolean): string {
    if (!full) return puml;
    for (const [id, aliases] of Object.entries(viewAliases(MODEL, view))) {
        const { all, undecided } = countFields(fieldsOf(id, full));
        if (!all) continue;
        const lines = [`${all} field${all === 1 ? "" : "s"}${undecided ? "," : ""}`];
        if (undecided) lines.push(`${undecided} undecided`);
        for (const alias of aliases)
            puml = puml.replace(new RegExp(`rectangle "([^"]*)" (<<\\w+>> as ${alias})$`, "m"), (_, text, rest) => {
                const kept = text.split("\\n");
                while (kept.at(-1) === "") kept.pop();
                while (kept.length + lines.length < 6) kept.push("");
                return `rectangle "${[...kept, ...lines.map((l) => `<size:10>${l}</size>`)].join("\\n")}" ${rest}`;
            });
    }
    return puml;
}

const GRAY = "<color:#777777>";
const wrapText = (text: string, width = 44) =>
    text.split(" ").reduce<string[]>((lines, w) => {
        if (lines.length && `${lines.at(-1)} ${w}`.length <= width) lines[lines.length - 1] += ` ${w}`;
        else lines.push(w);
        return lines;
    }, []);
const bullets = (items: string[], mark: (i: number) => string) =>
    items.flatMap((item, i) => wrapText(item).map((l, n) => (n ? `    ${l}` : `${mark(i)} ${l}`)));
function fieldLines(fields: Field[], indent = "", owner = ""): string[] {
    return fields.flatMap((f) => [
        `${indent}${f.name}${f.optional ? " (optional)" : ""}: ${isUndecided(f) ? red(`type:${owner}:${f.name}`, "undecided") : typeText(f)}${current.some((g) => g.key === `origin:${owner}:${f.name}`) ? ` ${red(`origin:${owner}:${f.name}`, "origin unknown")}` : ""}`,
        ...(f.group ? fieldLines(f.group, `${indent}\u00a0\u00a0\u00a0\u00a0`) : []),
    ]);
}
const inline = (fields: Field[]) => fields.map((f) => `${f.name}: ${typeText(f)}`).join(", ");
/** Computed boxes have a dashed border, dictated ones a solid one. */
function box(alias: string, name: string, kind: string, color: string, dashed: boolean, sections: string[][]): string {
    const body = sections
        .filter((s) => s.length)
        .map((s) => s.join("\n"))
        .join("\n--\n");
    return `class "${name}" as ${alias} <<${kind}>> ${color}${dashed ? ";line.dashed" : ""} {\n--\n${body}\n}`;
}
const messageBox = (e: Element, full: boolean) => {
    const [kind, color] = (
        { command: ["Command", "#A7C7E7"], domain_event: ["Domain Event", "#FFB66C"] } as Record<string, string[]>
    )[e.kind] ?? ["Read Model", "#B5E3A1"];
    const fields = fieldsOf(e.id, full);
    return box(`x_${e.id}`, e.label, kind!, color!, false, [
        fields.length ? fieldLines(fields, "", e.id) : [red(`fields:${e.id}`, "no fields described")],
        isGap(e) ? [red(`component:${e.id}`, "not assigned to a Component")] : [],
    ]);
};

function operationLines(o: Operation): string[] {
    const signature = o.takes
        ? `<b>${o.name}</b>`
        : `<b>${o.name}</b> (${inline(o.inputs)})${o.result ? ` → ${typeText(o.result)}` : ""}`;
    return [
        ...wrapText(signature, 60),
        ...bullets(o.rules ?? [], () => "§"),
        ...(o.steps ? bullets(o.steps, (i) => `${i + 1}.`) : [`${GRAY}steps not described</color>`]),
    ];
}

function modulePuml(m: Module): { boxes: string[]; arrows: string[] } {
    const p = m.element.id;
    const boxes: string[] = [];
    const arrows: string[] = [];
    const color = m.element.kind === "policy" ? "#D7B8F3" : "#FFE066";
    m.services.forEach((s, i) => {
        boxes.push(
            box(
                `${p}_s${i}`,
                s.name,
                s.sort ?? "Service, sort undecided",
                m.element.kind === "policy" ? "#EFE3FA" : "#FFF6CC",
                !!s.computed,
                [
                    ...(s.sort ? [] : [[red(`sort:${p}:${s.name}`, "sort undecided")]]),
                    ...s.operations.map(operationLines),
                ],
            ),
        );
        if (m.aggregate) arrows.push(`${p}_s${i} ..> ${p}_agg`);
    });
    if (m.aggregate) {
        boxes.push(
            box(`${p}_agg`, m.aggregate.name, "Aggregate", color, !m.aggregateDescribed, [
                m.aggregate.fields.length ? fieldLines(m.aggregate.fields) : [`${GRAY}nothing dictated yet</color>`],
                (m.aggregate.rules ?? []).flatMap((rule, i) => [
                    ...bullets([rule], () => "§"),
                    `    ${red(`rejection:${p}:${i}`, "rejection not named")}`,
                ]),
            ]),
            box(`${p}_repo`, `${m.aggregate.name} Repository`, "Repository", "#EEEEEE", true, []),
        );
        arrows.push(`${p}_repo ..> ${p}_agg`);
    }
    const parts = [
        ...m.entities.map((t) => ["Entity", t] as const),
        ...m.values.map((t) => ["Value Object", t] as const),
    ];
    parts.forEach(([kind, t], i) => {
        boxes.push(
            box(`${p}_v${i}`, t.name, kind, "#FFFFFF", false, [
                fieldLines(t.fields),
                bullets(t.rules ?? [], () => "§"),
            ]),
        );
        const held = m.aggregate?.fields.find((f) => f.holds === t.name);
        if (held) arrows.push(`${p}_agg *--> "${held.list ? "*" : "1"}" ${p}_v${i}`);
    });
    m.factories.forEach((f, i) => {
        boxes.push(
            box(`${p}_f${i}`, f.name, "Factory", "#FFFFFF", false, [
                [`<b>creates ${f.creates}</b>`, `from ${inline(f.inputs)}`],
            ]),
        );
        arrows.push(`${p}_f${i} ..> ${p}_agg`);
    });
    return { boxes, arrows };
}

const CLASS_STYLE = `left to right direction
skinparam shadowing false
skinparam defaultFontName Helvetica
skinparam ArrowColor #444444
skinparam ClassBorderColor #666666
skinparam ClassAttributeIconSize 0
skinparam ClassAttributeFontSize 12
skinparam PackageBorderColor #888888
skinparam nodesep 25
skinparam ranksep 45
hide circle
hide empty members
`;

/** One Component, Policy, System or Read Model. */
function onePuml(id: string, full: boolean): string {
    const e = byId.get(id)!;
    const boxes: string[] = [];
    const arrows: string[] = [];
    if (e.kind === "read_model") {
        boxes.push(messageBox(e, full));
        for (const f of fieldsOf(id, full)) {
            const v = DICTATED.cart!.values!.find((x) => x.name === f.holds);
            if (!v) continue;
            boxes.push(box("held", v.name, "Value Object of Shopping Cart", "#FFFFFF", false, [fieldLines(v.fields)]));
            arrows.push(`x_${id} *--> "*" held`);
        }
    } else if (e.kind === "system") {
        for (const c of commandsOf(id)) {
            boxes.push(messageBox(c, full), ...eventsOf(c.id).map((ev) => messageBox(ev, full)));
            for (const ev of eventsOf(c.id)) arrows.push(`x_${c.id} --> x_${ev.id}`);
        }
    } else {
        const m = moduleOf(e, full);
        const p = modulePuml(m);
        const around = m.services[0]!.operations.flatMap((o) => [o.takes!, ...(o.gives ?? [])]);
        boxes.push(...[...new Set(around)].map((x) => messageBox(byId.get(x)!, full)));
        boxes.push(`package "${e.label}" as x_${id} {`, ...p.boxes, "}");
        arrows.push(...p.arrows);
        for (const o of m.services[0]!.operations) {
            arrows.push(`x_${o.takes} --> ${id}_s0`);
            for (const g of o.gives ?? []) arrows.push(`${id}_s0 --> x_${g}`);
        }
    }
    return `@startuml\n${CLASS_STYLE}${boxes.join("\n")}\n${arrows.join("\n")}\n@enduml`;
}

const renderer = plantumlRenderer(process.env.PLANTUML_SERVER_URL ?? "");
const cache = new Map<string, string>();
async function draw(puml: string): Promise<string> {
    if (!cache.has(puml)) {
        // The renderer sends no charset, and the server then reads UTF-8 as Latin-1; numeric entities get around it.
        const r = await renderer.render(puml.replace(/\P{ASCII}/gu, (ch) => `&#${ch.codePointAt(0)};`)).promise;
        if (r.isErr()) return `<p class="error">${r.error.message}</p>`;
        cache.set(puml, r.value);
    }
    return cache.get(puml)!;
}

// ---------- the page ----------

interface At {
    variant: Variant;
    view: View;
    inside: string | null;
    /** The Command, Domain Event or Read Model whose fields the panel shows. */
    fields: string | null;
    /** Variant B: the Element of the gap that was chosen in the list. */
    mark: string | null;
    /** Variant B: the open tab of the side panel. */
    tab: "gaps" | "statements";
    full: boolean;
    lang: keyof Say;
}
const url = (at: At, change: Partial<At> = {}) => {
    const a = { ...at, ...change };
    const q = new URLSearchParams({ variant: a.variant, view: a.view });
    for (const k of ["inside", "fields", "mark"] as const) if (a[k]) q.set(k, a[k]);
    if (a.tab === "statements") q.set("tab", a.tab);
    if (!a.full) q.set("dictated", "no");
    if (a.lang === "de") q.set("lang", "de");
    return `/?${q}`;
};
const OUT = { inside: null, fields: null, mark: null };
const hasFields = (e: Element) => ["command", "domain_event", "read_model"].includes(e.kind);
function ownerOf(id: string): string {
    const e = byId.get(id)!;
    if (e.kind === "command") return e.handledBy!;
    if (e.kind === "domain_event") return byId.get(e.resultsFrom!)!.handledBy!;
    return id;
}

/** An example sentence. A click puts it into the field, with the first part to replace selected. */
const SayIt = ({ say: s, at }: { say: Say; at: At }) => (
    <button type="button" class="say" data-say={s[at.lang]} title="Put this into the field">
        “{s[at.lang].split(/[[\]]/).map((part, i) => (i % 2 ? <u>{part}</u> : part))}”
    </button>
);
const GapSays = ({ gap, at }: { gap: Gap; at: At }) => (
    <>
        {gap.says.map((s) => (
            <SayIt say={s} at={at} />
        ))}
    </>
);
const Tips = ({ tips, at }: { tips: Tip[]; at: At }) => (
    <ul class="tips">
        {tips.map((t) => (
            <li>
                <small>{t.what}</small> <SayIt say={t.say} at={at} />
            </li>
        ))}
    </ul>
);

const Tabs = ({ at }: { at: At }) => (
    <nav id="tabs">
        {(
            [
                ["time", "Time-based"],
                ["responsibility", "Responsibility-based"],
            ] as [View, string][]
        ).map(([v, name]) => (
            <a href={url(at, { view: v, ...OUT })} aria-current={v === at.view ? "page" : undefined}>
                {name}
            </a>
        ))}
        {at.variant === "A" && (
            <button type="button" popovertarget="what-can-i-say">
                + What can I say?
            </button>
        )}
    </nav>
);
const Crumbs = ({ at }: { at: At }) => (
    <nav id="crumbs">
        <a class="back" href={url(at, OUT)}>
            ← {at.view === "time" ? "Time-based View" : "Responsibility-based View"} <kbd>Esc</kbd>
        </a>
        <span class="muted">inside</span>
        {MODEL.elements
            .filter((e) => ["component", "policy", "system"].includes(e.kind))
            .map((e) => (
                <a
                    href={url(at, { ...OUT, inside: e.id })}
                    class={`chip ${e.kind}`}
                    aria-current={e.id === at.inside ? "page" : undefined}
                >
                    {e.label}
                </a>
            ))}
    </nav>
);

const FieldList = ({ fields }: { fields: Field[] }) => (
    <ul class="fields">
        {fields.map((f) => (
            <li>
                <span>
                    {f.name}
                    {f.optional && <small> optional</small>}
                </span>
                <span class={isUndecided(f) ? "gap" : "type"}>{typeText(f)}</span>
                {f.group && <FieldList fields={f.group} />}
                {f.holds && <FieldList fields={DICTATED.cart!.values!.find((v) => v.name === f.holds)?.fields ?? []} />}
            </li>
        ))}
    </ul>
);
/** The field panel of #67. Only variant A adds the gaps with their sentences to it. */
const Panel = ({ at }: { at: At }) => {
    const e = byId.get(at.fields!)!;
    const fields = fieldsOf(e.id, at.full);
    const mine = current.filter((g) => g.element === e.id);
    // Outside a Component, what only the DDD Layer needs is folded away.
    const open = mine.filter((g) => at.inside || g.layer === "es");
    const folded = mine.filter((g) => !open.includes(g));
    const GapItem = ({ gap }: { gap: Gap }) => (
        <details class="gap-item">
            <summary class="gap">{gap.what}</summary>
            <GapSays gap={gap} at={at} />
        </details>
    );
    return (
        <aside id="side-panel" class="detail-panel">
            <header class={e.kind}>
                <h2>
                    {e.label} <small>{e.kind.replace("_", " ")}</small>
                </h2>
                <a href={url(at, { fields: null })} title="Close (Esc)">
                    ✕
                </a>
            </header>
            <div class="body">
                {fields.length ? <FieldList fields={fields} /> : <p class="gap">No fields described.</p>}
                {e.kind !== "read_model" && (
                    <p>
                        {e.kind === "command" ? "Handled by " : "Produced by "}
                        <a href={url(at, { ...OUT, inside: ownerOf(e.id) })}>{labelOf(ownerOf(e.id))}</a>
                    </p>
                )}
                {at.variant === "A" && (
                    <>
                        {open.map((g) => (
                            <GapItem gap={g} />
                        ))}
                        {folded.length > 0 && (
                            <details>
                                <summary class="muted">
                                    {folded.length} more question{folded.length === 1 ? "" : "s"} for the design
                                </summary>
                                {folded.map((g) => (
                                    <GapItem gap={g} />
                                ))}
                            </details>
                        )}
                        <details>
                            <summary class="muted">You can also say…</summary>
                            <Tips tips={tipsOf(e.kind as Spot, e.label)} at={at} />
                        </details>
                    </>
                )}
            </div>
        </aside>
    );
};

// ---------- variant A: at the place itself ----------

const Popovers = ({ at }: { at: At }) => (
    <>
        <div popover="auto" class="pop" id="what-can-i-say">
            <b>{at.inside ? `About ${labelOf(at.inside)}, you can say` : "You can say, for example"}</b>
            <Tips
                tips={at.inside ? tipsOf(byId.get(at.inside)!.kind as Spot, labelOf(at.inside)) : tipsOf("view", "")}
                at={at}
            />
        </div>
        {current.map((g, i) => (
            <div popover="auto" class="pop" id={`gap-${i + 1}`}>
                <b class="gap">{g.what}</b>
                <small>Say, for example:</small>
                <GapSays gap={g} at={at} />
            </div>
        ))}
        {at.inside &&
            Object.entries(tipsInside(at.inside, at.full)).map(([alias, tips]) => (
                <div popover="auto" class="pop" id={`tips-${alias}`}>
                    <b>You can also say</b>
                    <Tips tips={tips} at={at} />
                </div>
            ))}
    </>
);

// ---------- variant B: one list for the whole Model ----------

const GapRow = ({ gap, at }: { gap: Gap; at: At }) => (
    <li class={gap.element === at.mark ? "marked" : undefined}>
        <a href={url(at, { ...OUT, inside: gap.layer === "ddd" || at.inside ? gap.place : null, mark: gap.element })}>
            <span class={`chip ${byId.get(gap.element)!.kind}`}>{labelOf(gap.element)}</span>{" "}
            <span class="gap">{gap.what}</span>
        </a>
        <GapSays gap={gap} at={at} />
    </li>
);
const GapList = ({ at }: { at: At }) => {
    const here = current.filter((g) => (at.inside ? g.place === at.inside : g.layer === "es"));
    const rest = current.filter((g) => !here.includes(g));
    return (
        <aside id="side-panel" class="gap-list">
            <nav>
                <a href={url(at, { tab: "statements" })} aria-current={at.tab === "statements" ? "page" : undefined}>
                    Statements
                </a>
                <a href={url(at, { tab: "gaps" })} aria-current={at.tab === "gaps" ? "page" : undefined}>
                    Gaps {at.inside ? here.length : current.length}
                </a>
            </nav>
            {at.tab === "statements" ? (
                <ol id="statements">
                    {state.statements.map((s) => (
                        <li class="done">
                            <span />
                            <span class="text">{s.text}</span>
                            <span class="modeler">{s.modeler}</span>
                            <span class="detail">{s.summary}</span>
                        </li>
                    ))}
                </ol>
            ) : (
                <div class="body">
                    <h3>{at.inside ? `Undecided in ${labelOf(at.inside)}` : "Undecided in the process"}</h3>
                    {here.length ? (
                        <ul>
                            {here.map((g) => (
                                <GapRow gap={g} at={at} />
                            ))}
                        </ul>
                    ) : (
                        <p class="muted">Nothing.</p>
                    )}
                    <details>
                        <summary>
                            {at.inside ? "Elsewhere" : "For the DDD Layer"}: {rest.length}
                        </summary>
                        <ul>
                            {rest.map((g) => (
                                <GapRow gap={g} at={at} />
                            ))}
                        </ul>
                    </details>
                    <h3>You can also say</h3>
                    <Tips tips={tipsAt(at)} at={at} />
                </div>
            )}
        </aside>
    );
};

// ---------- variant C: under the field, for what is open ----------

const Strip = ({ at }: { at: At }) => {
    const place = at.fields ?? at.inside;
    const here = current.filter((g) =>
        at.fields
            ? g.element === at.fields && (at.inside || g.layer === "es")
            : at.inside
              ? g.place === at.inside
              : g.layer === "es",
    );
    const tips = tipsAt(at);
    return (
        <div id="strip">
            <span class="muted">{place ? `About ${labelOf(place)}, say:` : "Say, for example:"}</span>
            {here.slice(0, 2).map((g) => (
                <span class="for-gap" title={g.what}>
                    <SayIt say={g.says[0]!} at={at} />
                </span>
            ))}
            {tips.slice(0, here.length ? 1 : 3).map((t) => (
                <SayIt say={t.say} at={at} />
            ))}
            <button type="button" popovertarget="strip-more">
                More ▾
            </button>
            <div id="strip-more" popover="auto">
                <section>
                    <h3>Still undecided {place ? `in ${labelOf(place)}` : "in the process"}</h3>
                    {here.length ? (
                        <ul class="tips">
                            {here.map((g) => (
                                <li>
                                    <small>
                                        {labelOf(g.element)}: <span class="gap">{g.what}</span>
                                    </small>
                                    <GapSays gap={g} at={at} />
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p class="muted">Nothing.</p>
                    )}
                </section>
                <section>
                    <h3>Also possible</h3>
                    <Tips tips={tips} at={at} />
                </section>
            </div>
        </div>
    );
};

const Switcher = ({ at }: { at: At }) => {
    const keys = Object.keys(VARIANTS) as Variant[];
    const step = (n: number) => url(at, { variant: keys[(keys.indexOf(at.variant) + n + keys.length) % keys.length]! });
    return (
        <div id="proto-switcher">
            <a href={step(-1)} data-proto="prev">
                ←
            </a>
            <b>
                {at.variant} ({VARIANTS[at.variant]})
            </b>
            <a href={step(1)} data-proto="next">
                →
            </a>
            <a class="state" href={url(at, { full: !at.full })}>
                {at.full ? "details dictated" : "nothing dictated"}
            </a>
            <a class="state" href={url(at, { lang: at.lang === "en" ? "de" : "en" })}>
                sentences: {at.lang}
            </a>
        </div>
    );
};

const STYLE = `
#proto-switcher { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); z-index: 10; display: flex; gap: 12px; padding: 8px 16px; border-radius: 20px; background: #111; color: #fff; font-size: .875rem; box-shadow: 0 4px 16px rgb(0 0 0 / .35); white-space: nowrap; }
#proto-switcher a { color: #fff; text-decoration: none; }
#proto-switcher .state { border-left: 1px solid #666; padding-left: 12px; color: #ffd76b; }
g.opens, .gap-text, .plus { cursor: pointer; }
g.opens:hover { filter: drop-shadow(0 0 3px var(--accent)) drop-shadow(0 0 3px var(--accent)); }
.gap-text { text-decoration: underline dotted; }
.gap-text:hover { font-weight: bold; }
.plus circle { fill: var(--accent); } .plus text { fill: #fff; font: bold 14px sans-serif; text-anchor: middle; }
.muted, small { color: var(--muted); font-weight: normal; }
.gap { color: var(--danger); }
.chip { display: inline-block; padding: 2px 8px; border: 1px solid #999; border-radius: 3px; color: var(--text); text-decoration: none; font-size: .8rem; }
.command { background: #A7C7E7; } .domain_event { background: #FFB66C; } .read_model { background: #B5E3A1; }
.component { background: #FFE066; } .policy { background: #D7B8F3; } .system { background: #FADADD; }
#crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0 16px; padding: 8px; border: 1px solid var(--line); border-top: none; font-size: .875rem; }
#crumbs .back { color: var(--accent); text-decoration: none; }
#crumbs .chip { opacity: .55; }
#crumbs .chip[aria-current] { opacity: 1; font-weight: 600; box-shadow: var(--focus-ring); }
.say { display: block; margin: 4px 0; padding: 5px 9px; border: 1px solid var(--line); border-radius: 12px; background: #f6f9fc; text-align: left; }
.say u { text-decoration: none; padding: 0 5px; border: 1px solid color-mix(in srgb, var(--accent) 55%, transparent); border-radius: 4px; background: #fff; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
.say { line-height: 1.5; }
.tips { margin: 0; padding: 0; list-style: none; } .tips li { margin-bottom: 6px; }
.detail-panel, .gap-list { width: min(400px, 45%) !important; border: 1px solid var(--line); border-top: none; font-size: .875rem; }
.detail-panel > header { display: flex; justify-content: space-between; padding: 8px 12px; }
.detail-panel > header a { color: inherit; text-decoration: none; }
.detail-panel h2 { margin: 0; font-size: 1rem; }
.body { flex: 1; overflow: auto; padding: 12px 12px 72px; }
.body details { margin-top: 10px; } summary { cursor: pointer; }
.fields { margin: 4px 0; padding: 0; list-style: none; }
.fields li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 12px; padding: 2px 0; border-bottom: 1px dotted var(--line); }
.fields .fields { flex-basis: 100%; padding-left: 16px; }
.type { color: var(--muted); }
.pop { position: fixed; inset: auto; margin: 0; width: 360px; padding: 12px; border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 4px 20px rgb(0 0 0 / .2); font-size: .875rem; }
#tabs button { margin-left: auto; color: var(--accent); anchor-name: --what; }
#what-can-i-say { position-anchor: --what; top: calc(anchor(bottom) + 4px); right: anchor(right); }
.pop > small { display: block; margin-top: 4px; }
.gap-list > nav { display: flex; border-bottom: 1px solid var(--line); }
.gap-list > nav a { padding: 6px 14px; color: var(--muted); text-decoration: none; }
.gap-list > nav a[aria-current] { color: var(--text); font-weight: 600; box-shadow: inset 0 -2px var(--accent); }
.gap-list h3, #strip-more h3 { margin: 4px 0 8px; font-size: .9rem; }
.gap-list details { margin: 0 0 16px; }
.gap-list .body > ul, .gap-list details ul { margin: 0 0 12px; padding: 0; list-style: none; }
.gap-list li { padding: 6px; border-bottom: 1px solid var(--line); } .gap-list li a { text-decoration: none; }
.gap-list li.marked { background: color-mix(in srgb, var(--accent) 12%, transparent); }
#strip { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-top: 6px; font-size: .875rem; }
#strip > .say, #strip .for-gap .say { margin: 0; }
#strip .for-gap .say { border-color: var(--danger); }
#strip [popovertarget] { anchor-name: --more; color: var(--accent); }
#strip-more { position-anchor: --more; inset: auto; top: calc(anchor(bottom) + 6px); left: 16px; margin: 0; width: min(900px, 94vw); max-height: 65vh; overflow: auto; padding: 14px 18px; border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 4px 20px rgb(0 0 0 / .2); }
#strip-more:popover-open { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; }
`;

/** Clicks on the diagram's boxes, gaps and plus signs, and on example sentences. */
const clientScript = (opens: Record<string, string>, focus: string[], up: string | null) => `
const opens = ${JSON.stringify(opens)}, focus = new Set(${JSON.stringify(focus)}), up = ${JSON.stringify(up)};
const show = (id, x, y) => {
  const p = document.getElementById(id);
  if (!p) return;
  p.showPopover();
  p.style.left = Math.min(x, innerWidth - 380) + "px";
  p.style.top = Math.max(8, Math.min(y + 10, innerHeight - p.offsetHeight - 70)) + "px";
};
let first = true;
for (const g of document.querySelectorAll("#picture g[data-qualified-name]")) {
  const alias = g.getAttribute("data-qualified-name").split(".").pop();
  if (opens[alias]) { g.classList.add("opens"); g.addEventListener("click", () => { location.href = opens[alias]; }); }
  if (document.getElementById("tips-" + alias)) {
    const box = g.getBBox(), plus = document.createElementNS("http://www.w3.org/2000/svg", "g");
    plus.setAttribute("class", "plus");
    plus.innerHTML = '<circle r="9"/><text y="5">+</text>';
    plus.setAttribute("transform", "translate(" + (box.x + box.width - 2) + "," + (box.y + 2) + ")");
    plus.addEventListener("click", (e) => { e.stopPropagation(); show("tips-" + alias, e.clientX, e.clientY); });
    g.append(plus);
  }
  if (focus.has(alias)) {
    g.classList.add("outlined");
    if (first) addEventListener("load", () => setTimeout(() => g.scrollIntoView({ block: "center", inline: "center" }), 50));
    first = false;
  }
}
for (const t of document.querySelectorAll("#picture text")) {
  const n = /^#B000([0-9A-F]{2})$/i.exec(t.getAttribute("fill") ?? "");
  const id = n && "gap-" + (parseInt(n[1], 16) - 0x20);
  if (!id || !document.getElementById(id)) continue;
  t.classList.add("gap-text");
  t.addEventListener("click", (e) => { e.stopPropagation(); show(id, e.clientX, e.clientY); });
}
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-say]");
  if (!b) return;
  document.querySelector(":popover-open")?.hidePopover();
  const field = document.getElementById("statement"), said = b.dataset.say;
  const from = said.indexOf("["), to = said.indexOf("]") - 1;
  field.value = said.replace(/[[\\]]/g, "");
  field.focus();
  if (from >= 0) field.setSelectionRange(from, to);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && up && !document.querySelector("dialog[open], :popover-open")) {
    e.preventDefault();
    setTimeout(() => { location.href = up; }, 50);
    return;
  }
  if (e.ctrlKey || e.altKey || e.metaKey || document.activeElement?.value) return;
  if (e.key === "ArrowLeft") document.querySelector("[data-proto=prev]").click();
  if (e.key === "ArrowRight") document.querySelector("[data-proto=next]").click();
}, true);`;

const room = {
    id: "prototype",
    name: "Pizzeria",
    nextWall: 2,
    nextModel: 2,
    apiKey: { hint: "sk-ant-…demo", deletedAt: null, refused: false },
} as unknown as Parameters<typeof Page>[0]["room"];

const app = new Hono();
app.get("/app/htmx.min.js", (c) => c.body(HTMX, 200, { "Content-Type": "text/javascript" }))
    .get("/app/page.js", (c) => c.body(SCRIPT, 200, { "Content-Type": "text/javascript" }))
    .get("/app/room.js", (c) => c.body(ROOM_SCRIPT, 200, { "Content-Type": "text/javascript" }))
    .get("/", async (c) => {
        const variant = (c.req.query("variant") ?? "A") as Variant;
        const known = (k: string) => (byId.has(c.req.query(k) ?? "") ? c.req.query(k)! : null);
        const at: At = {
            variant: variant in VARIANTS ? variant : "A",
            view: c.req.query("view") === "responsibility" ? "responsibility" : "time",
            inside: known("inside"),
            fields: known("fields"),
            mark: known("mark"),
            tab: c.req.query("tab") === "statements" ? "statements" : "gaps",
            full: c.req.query("dictated") !== "no",
            lang: c.req.query("lang") === "de" ? "de" : "en",
        };
        const gaps = gapsOf(at.full);
        current = gaps;
        const puml = at.inside ? onePuml(at.inside, at.full) : withCounts(viewPuml(state, at.view), at.view, at.full);
        const svg = await draw(puml);
        // Another request may have come in while PlantUML was drawing.
        current = gaps;

        const opens: Record<string, string> = {};
        let focus: string[] = [];
        const focused = at.fields ?? at.mark;
        if (at.inside) {
            for (const e of MODEL.elements)
                if (hasFields(e)) opens[`x_${e.id}`] = url(at, { fields: e.id, mark: null });
            if (focused) focus = [`x_${focused}`];
        } else {
            const aliases = at.view === "time" ? viewAliases(MODEL, at.view) : responsibilityPumlAliases(MODEL);
            for (const [id, all] of Object.entries(aliases)) {
                const e = byId.get(id)!;
                if (e.kind === "actor" || e.kind === "hot_spot") continue;
                for (const a of all)
                    opens[a] = url(at, hasFields(e) ? { fields: id, mark: null } : { ...OUT, inside: id });
            }
            focus = aliases[focused ?? ""] ?? [];
        }

        const wall = { number: 1, name: "default", position: 1, order: "alphabetic" as const };
        let html = String(
            await (
                <Page
                    base="/stub"
                    newModel="/stub/new"
                    wall={{ url: "#", name: "default" }}
                    room={room}
                    walls={[wall]}
                    state={state}
                    version={1}
                    view={at.view}
                    drawing={Some({ version: 1, svg, error: null })}
                    modeler={Some("Ada")}
                    plausibleScriptUrl={undefined as never}
                />
            ),
        );
        const put = (pattern: RegExp, by: unknown) => {
            html = html.replace(pattern, () => String(by));
        };
        put(/hx-trigger="[^"]*"/g, "");
        put(/<nav id="tabs".*?<\/nav>/s, `${<Tabs at={at} />}${at.inside ? <Crumbs at={at} /> : ""}`);
        if (at.fields) put(/<aside id="side-panel".*?<\/aside>/s, <Panel at={at} />);
        else if (at.variant === "B") put(/<aside id="side-panel".*?<\/aside>/s, <GapList at={at} />);
        if (at.variant === "C") put(/<output id="status-line"/, `${<Strip at={at} />}<output id="status-line"`);
        const up = at.fields ? url(at, { fields: null }) : at.inside ? url(at, OUT) : null;
        put(
            /<\/body>/,
            <>
                {at.variant === "A" && <Popovers at={at} />}
                <Switcher at={at} />
                <style>{raw(STYLE)}</style>
                <script>{raw(clientScript(opens, focus, up))}</script>
                {raw("</body>")}
            </>,
        );
        return c.html(html);
    })
    .all("/stub/*", (c) => c.body(null, 204));

Bun.serve({ port: PORT, hostname: "127.0.0.1", fetch: app.fetch });
console.log(`What-to-dictate prototype: http://localhost:${PORT}/  (variants ${Object.keys(VARIANTS).join(", ")})`);
