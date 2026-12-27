// PROTOTYPE, throw away. Answers "Looking inside a Component" (issue #67, map #61):
// three variants of getting from a sticky to its DDD Elements and back, on the real Model page, switchable via `?variant=`.
// Run: `bun run prototype:inside`, then open http://localhost:3003/.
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
const PORT = 3003;
const VARIANTS = {
    A: "DDD tab: one diagram for all",
    B: "Step inside: one diagram each",
    C: "Detail panel: text",
    D: "CHOSEN: B, with C's panel for fields",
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
const modules = (full: boolean) =>
    MODEL.elements.filter((e) => e.kind === "component" || e.kind === "policy").map((e) => moduleOf(e, full));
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

const RED = "<color:#B00020>";
const GRAY = "<color:#777777>";
const wrapText = (text: string, width = 44) =>
    text.split(" ").reduce<string[]>((lines, w) => {
        if (lines.length && `${lines.at(-1)} ${w}`.length <= width) lines[lines.length - 1] += ` ${w}`;
        else lines.push(w);
        return lines;
    }, []);
const bullets = (items: string[], mark: (i: number) => string) =>
    items.flatMap((item, i) => wrapText(item).map((l, n) => (n ? `    ${l}` : `${mark(i)} ${l}`)));
function fieldLines(fields: Field[], indent = ""): string[] {
    return fields.flatMap((f) => [
        `${indent}${f.name}${f.optional ? " (optional)" : ""}: ${isUndecided(f) ? `${RED}undecided</color>` : typeText(f)}`,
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
        fields.length ? fieldLines(fields) : [`${RED}no fields described</color>`],
        isGap(e) ? [`${RED}not assigned to a Component</color>`] : [],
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
                s.operations.map(operationLines),
            ),
        );
        if (m.aggregate) arrows.push(`${p}_s${i} ..> ${p}_agg`);
    });
    if (m.aggregate) {
        boxes.push(
            box(`${p}_agg`, m.aggregate.name, "Aggregate", color, !m.aggregateDescribed, [
                m.aggregate.fields.length ? fieldLines(m.aggregate.fields) : [`${GRAY}nothing dictated yet</color>`],
                bullets(m.aggregate.rules ?? [], () => "§"),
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

/** Variant A: every module, with the Commands, Domain Events and Read Models around them. */
function allPuml(full: boolean): string {
    const boxes: string[] = [];
    const arrows: string[] = [];
    for (const m of modules(full)) {
        const p = modulePuml(m);
        boxes.push(`package "${m.element.label}" as x_${m.element.id} {`, ...p.boxes, "}");
        arrows.push(...p.arrows);
        for (const o of m.services[0]!.operations) {
            arrows.push(`x_${o.takes} --> ${m.element.id}_s0`);
            for (const g of o.gives ?? []) arrows.push(`${m.element.id}_s0 --> x_${g}`);
        }
    }
    for (const e of MODEL.elements) {
        if (["command", "domain_event", "read_model"].includes(e.kind)) boxes.push(messageBox(e, full));
        if (e.kind === "command" && byId.get(e.handledBy ?? "")?.kind === "system")
            for (const ev of eventsOf(e.id)) arrows.push(`x_${e.id} ..> x_${ev.id} : ${labelOf(e.handledBy!)}`);
        if (e.kind === "domain_event")
            for (const to of linked(e.id))
                if (byId.get(to)!.kind === "read_model") arrows.push(`x_${e.id} --> x_${to}`);
    }
    return `@startuml\n${CLASS_STYLE}${boxes.join("\n")}\n${[...new Set(arrows)].join("\n")}\n@enduml`;
}

/** Variant B: one Component, Policy, System or Read Model. */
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
    view: View | "ddd";
    /** The Element looked into, or, outside, the one just left. */
    inside: string | null;
    /** Variant D: the Command, Domain Event or Read Model whose fields the panel shows. */
    fields?: string | null;
    full: boolean;
}
const url = (at: At, change: Partial<At> = {}) => {
    const a = { ...at, ...change };
    return `/?variant=${a.variant}&view=${a.view}${a.inside ? `&inside=${a.inside}` : ""}${a.fields ? `&fields=${a.fields}` : ""}${a.full ? "" : "&dictated=no"}`;
};
const hasFields = (e: Element) => ["command", "domain_event", "read_model"].includes(e.kind);
/** What clicking a sticky looks into: a Command or Domain Event opens the box it goes to or comes from (B). */
function ownerOf(id: string): string {
    const e = byId.get(id)!;
    if (e.kind === "command") return e.handledBy!;
    if (e.kind === "domain_event") return byId.get(e.resultsFrom!)!.handledBy!;
    return id;
}

const Tabs = ({ at }: { at: At }) => (
    <nav id="tabs">
        {(
            [
                ["time", "Time-based"],
                ["responsibility", "Responsibility-based"],
                ...(at.variant === "A" ? [["ddd", "DDD"]] : []),
            ] as [At["view"], string][]
        ).map(([v, name]) => (
            <a
                href={url(at, { view: v, inside: null, fields: null })}
                aria-current={v === at.view ? "page" : undefined}
            >
                {name}
            </a>
        ))}
    </nav>
);

const Crumbs = ({ at }: { at: At }) => (
    <nav id="crumbs">
        <a class="back" href={url(at, { inside: null, fields: null })}>
            ← {at.view === "time" ? "Time-based View" : "Responsibility-based View"} <kbd>Esc</kbd>
        </a>
        <span class="muted">inside</span>
        {MODEL.elements
            .filter((e) =>
                ["component", "policy", "system", ...(at.variant === "D" ? [] : ["read_model"])].includes(e.kind),
            )
            .map((e) => (
                <a
                    href={url(at, { inside: e.id, fields: null })}
                    class={`chip ${e.kind}`}
                    aria-current={e.id === at.inside ? "page" : undefined}
                    title={e.kind.replace("_", " ")}
                >
                    {e.label}
                </a>
            ))}
    </nav>
);

// Variant C's panel: plain HTML, no diagram.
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
const Rules = ({ rules }: { rules?: string[] }) =>
    rules?.length ? (
        <ul class="rules">
            {rules.map((r) => (
                <li>{r}</li>
            ))}
        </ul>
    ) : null;
const Card = ({
    kind,
    name,
    computed,
    children,
}: {
    kind: string;
    name: string;
    computed?: boolean;
    children?: unknown;
}) => (
    <section class={computed ? "card computed" : "card"}>
        <h3>
            {name} <small>{kind}</small>
        </h3>
        {children}
    </section>
);
const Message = ({ id, at }: { id: string; at: At }) => {
    const fields = fieldsOf(id, at.full);
    return (
        <details open={at.inside === id}>
            <summary>
                <span class={`chip ${byId.get(id)!.kind}`}>{labelOf(id)}</span>{" "}
                <small>
                    {fields.length ? `${countFields(fields).all} fields` : <span class="gap">no fields</span>}
                </small>
            </summary>
            <FieldList fields={fields} />
        </details>
    );
};
const Panel = ({ at }: { at: At }) => {
    const e = byId.get((at.fields ?? at.inside)!)!;
    const m = e.kind === "component" || e.kind === "policy" ? moduleOf(e, at.full) : null;
    return (
        <aside id="side-panel" class="detail-panel">
            <header class={e.kind}>
                <h2>
                    {e.label} <small>{e.kind.replace("_", " ")}</small>
                </h2>
                <a href={url(at, at.fields ? { fields: null } : { inside: null })} title="Close (Esc)">
                    ✕
                </a>
            </header>
            <div class="body">
                {isGap(e) && <p class="gap">Not assigned to a Component.</p>}
                {["command", "domain_event", "read_model"].includes(e.kind) &&
                    (fieldsOf(e.id, at.full).length ? (
                        <FieldList fields={fieldsOf(e.id, at.full)} />
                    ) : (
                        <p class="gap">No fields described.</p>
                    ))}
                {(e.kind === "command" || e.kind === "domain_event") && (
                    <p>
                        {e.kind === "command" ? "Handled by " : "Produced by "}
                        <a href={url(at, { inside: ownerOf(e.id), fields: null })}>{labelOf(ownerOf(e.id))}</a>
                    </p>
                )}
                {e.kind === "system" &&
                    commandsOf(e.id).map((c) => (
                        <>
                            <Message id={c.id} at={at} />
                            {eventsOf(c.id).map((ev) => (
                                <Message id={ev.id} at={at} />
                            ))}
                        </>
                    ))}
                {m?.aggregate && (
                    <Card kind="Aggregate" name={m.aggregate.name} computed={!m.aggregateDescribed}>
                        {m.aggregate.fields.length ? (
                            <FieldList fields={m.aggregate.fields} />
                        ) : (
                            <p class="muted">Nothing dictated yet, e.g. “an order has a delivery address”.</p>
                        )}
                        <Rules rules={m.aggregate.rules} />
                    </Card>
                )}
                {m?.entities.map((t) => (
                    <Card kind="Entity" name={t.name}>
                        <FieldList fields={t.fields} />
                        <Rules rules={t.rules} />
                    </Card>
                ))}
                {m?.values.map((t) => (
                    <Card kind="Value Object" name={t.name}>
                        <FieldList fields={t.fields} />
                        <Rules rules={t.rules} />
                    </Card>
                ))}
                {m?.services.map((s) => (
                    <Card kind={s.sort ?? "Service, sort undecided"} name={s.name} computed={s.computed}>
                        {s.operations.map((o) => (
                            <div class="operation">
                                {o.takes ? (
                                    <>
                                        <Message id={o.takes} at={at} />
                                        {o.gives?.map((g) => (
                                            <div class="gives">
                                                <Message id={g} at={at} />
                                            </div>
                                        ))}
                                    </>
                                ) : (
                                    <>
                                        <b>{o.name}</b>
                                        <FieldList fields={o.inputs} />
                                        {o.result && <p>gives {typeText(o.result)}</p>}
                                    </>
                                )}
                                <Rules rules={o.rules} />
                                {o.steps ? (
                                    <ol class="steps">
                                        {o.steps.map((x) => (
                                            <li>{x}</li>
                                        ))}
                                    </ol>
                                ) : (
                                    <p class="muted">Steps not described.</p>
                                )}
                            </div>
                        ))}
                    </Card>
                ))}
                {m?.factories.map((f) => (
                    <Card kind={`Factory for ${f.creates}`} name={f.name}>
                        <FieldList fields={f.inputs} />
                    </Card>
                ))}
            </div>
        </aside>
    );
};

const Switcher = ({ at }: { at: At }) => {
    const keys = Object.keys(VARIANTS) as Variant[];
    const step = (n: number) => {
        const variant = keys[(keys.indexOf(at.variant) + n + keys.length) % keys.length]!;
        return url(at, { variant, view: "time", inside: null, fields: null });
    };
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
        </div>
    );
};

const STYLE = `
#proto-switcher { position: fixed; bottom: 16px; left: 50%; transform: translateX(-50%); z-index: 10; display: flex; gap: 12px; padding: 8px 16px; border-radius: 20px; background: #111; color: #fff; font-size: .875rem; box-shadow: 0 4px 16px rgb(0 0 0 / .35); white-space: nowrap; }
#proto-switcher a { color: #fff; text-decoration: none; }
#proto-switcher .state { border-left: 1px solid #666; padding-left: 12px; color: #ffd76b; }
g.opens { cursor: pointer; }
g.opens:hover { filter: drop-shadow(0 0 3px var(--accent)) drop-shadow(0 0 3px var(--accent)); }
.muted, small { color: var(--muted); font-weight: normal; }
.gap { color: var(--danger); }
.chip { display: inline-block; padding: 2px 8px; border: 1px solid #999; border-radius: 3px; color: var(--text); text-decoration: none; font-size: .8rem; }
.command { background: #A7C7E7; } .domain_event { background: #FFB66C; } .read_model { background: #B5E3A1; }
.component { background: #FFE066; } .policy { background: #D7B8F3; } .system { background: #FADADD; }
#crumbs { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0 16px; padding: 8px; border: 1px solid var(--line); border-top: none; font-size: .875rem; }
#crumbs .back { color: var(--accent); text-decoration: none; }
#crumbs .chip { opacity: .55; }
#crumbs .chip[aria-current] { opacity: 1; font-weight: 600; box-shadow: var(--focus-ring); }
.detail-panel { width: min(460px, 45%) !important; border: 1px solid var(--line); border-top: none; font-size: .875rem; }
.detail-panel > header { display: flex; justify-content: space-between; padding: 8px 12px; }
.detail-panel > header a { color: inherit; text-decoration: none; }
.detail-panel h2, .detail-panel h3 { margin: 0; font-size: 1rem; }
.detail-panel .body { flex: 1; overflow: auto; padding: 12px 12px 72px; }
.card { margin-bottom: 12px; padding: 8px 10px; border: 1px solid #888; border-radius: 4px; }
.card.computed { border-style: dashed; }
.fields { margin: 4px 0; padding: 0; list-style: none; }
.fields li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 12px; padding: 2px 0; border-bottom: 1px dotted var(--line); }
.fields .fields { flex-basis: 100%; padding-left: 16px; }
.type { color: var(--muted); }
.rules { margin: 6px 0; padding: 6px 8px 6px 24px; background: #fff9e0; list-style: "§ "; }
.steps { margin: 6px 0; padding-left: 24px; }
.operation + .operation { margin-top: 10px; border-top: 1px solid var(--line); padding-top: 8px; }
.operation p { margin: 4px 0; }
.gives { padding-left: 16px; } .gives::before { content: "→ "; float: left; margin-right: 6px; }
summary { cursor: pointer; padding: 2px 0; }
`;

/** Clicks on the diagram's boxes: alias → where it leads. */
const clientScript = (opens: Record<string, string>, focus: string[], up: string | null) => `
const opens = ${JSON.stringify(opens)}, focus = new Set(${JSON.stringify(focus)}), up = ${JSON.stringify(up)};
let first = true;
for (const g of document.querySelectorAll("#picture g[data-qualified-name]")) {
  const alias = g.getAttribute("data-qualified-name").split(".").pop();
  if (opens[alias]) { g.classList.add("opens"); g.addEventListener("click", () => { location.href = opens[alias]; }); }
  if (focus.has(alias)) {
    g.classList.add("outlined");
    if (first) addEventListener("load", () => setTimeout(() => g.scrollIntoView({ block: "center", inline: "center" }), 50));
    first = false;
  }
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && up && !document.querySelector("dialog[open], :popover-open")) {
    // Without this, the browser's own Escape ("stop loading") may cancel the navigation just started.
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
        const inside = c.req.query("inside");
        const at: At = {
            variant: variant in VARIANTS ? variant : "A",
            view: (c.req.query("view") ?? "time") as At["view"],
            inside: inside && byId.has(inside) ? inside : null,
            fields: byId.has(c.req.query("fields") ?? "") ? c.req.query("fields")! : null,
            full: c.req.query("dictated") !== "no",
        };
        const view: View = at.view === "ddd" ? "time" : at.view;
        const stepped = (at.variant === "B" || at.variant === "D") && at.inside !== null;
        const puml =
            at.view === "ddd"
                ? allPuml(at.full)
                : stepped
                  ? onePuml(at.inside!, at.full)
                  : withCounts(viewPuml(state, view), view, at.full);

        const opens: Record<string, string> = {};
        let focus: string[] = [];
        if (at.view === "ddd") {
            // Back: a module or a message leads to its sticky in the Time-based View.
            for (const e of MODEL.elements) opens[`x_${e.id}`] = url(at, { view: "time", inside: e.id });
            if (at.inside) focus = [`x_${at.inside}`];
        } else if (stepped) {
            if (at.variant === "D")
                for (const e of MODEL.elements) if (hasFields(e)) opens[`x_${e.id}`] = url(at, { fields: e.id });
            if (at.fields) focus = [`x_${at.fields}`];
        } else {
            const aliases = view === "time" ? viewAliases(MODEL, view) : responsibilityPumlAliases(MODEL);
            for (const [id, all] of Object.entries(aliases)) {
                const kind = byId.get(id)!.kind;
                if (kind === "actor" || kind === "hot_spot") continue;
                const target =
                    at.variant === "A"
                        ? url(at, { view: "ddd", inside: kind === "system" ? commandsOf(id)[0]!.id : id })
                        : at.variant === "D" && hasFields(byId.get(id)!)
                          ? url(at, { fields: id })
                          : url(at, { inside: at.variant === "B" ? ownerOf(id) : id, fields: null });
                for (const a of all) opens[a] = target;
            }
            focus = aliases[at.fields ?? at.inside ?? ""] ?? [];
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
                    view={view}
                    drawing={Some({ version: 1, svg: await draw(puml), error: null })}
                    modeler={Some("Ada")}
                    plausibleScriptUrl={undefined as never}
                />
            ),
        );
        const put = (pattern: RegExp, by: unknown) => {
            html = html.replace(pattern, () => String(by));
        };
        put(/hx-trigger="[^"]*"/g, "");
        put(/<nav id="tabs".*?<\/nav>/s, `${<Tabs at={at} />}${stepped ? <Crumbs at={at} /> : ""}`);
        if ((at.variant === "C" && at.inside) || at.fields)
            put(/<aside id="side-panel".*?<\/aside>/s, <Panel at={at} />);
        const up = at.fields
            ? url(at, { fields: null })
            : at.inside || at.view === "ddd"
              ? url(at, { view: at.view === "ddd" ? "time" : at.view, inside: null })
              : null;
        put(
            /<\/body>/,
            <>
                <Switcher at={at} />
                <style>{raw(STYLE)}</style>
                <script>{raw(clientScript(opens, focus, up))}</script>
                {raw("</body>")}
            </>,
        );
        return c.html(html);
    })
    .get("/puml", (c) => c.text(c.req.query("inside") ? onePuml(c.req.query("inside")!, true) : allPuml(true)))
    .all("/stub/*", (c) => c.body(null, 204));

Bun.serve({ port: PORT, fetch: app.fetch });
console.log(`Inside-a-Component prototype: http://localhost:${PORT}/  (variants ${Object.keys(VARIANTS).join(", ")})`);
