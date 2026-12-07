import { describe, expect, test } from "bun:test";
import { generateResponsibilityPuml, pumlFileName } from "./generator";
import { applyChanges, type Change, emptyModel } from "./model";
import { componentGroups } from "./responsibility";

const model = (changes: Change[]) => applyChanges(emptyModel(), changes);

const shop = model([
    { op: "add_element", id: "cart", kind: "component", label: "Shopping Cart" },
    { op: "add_element", id: "order", kind: "component", label: "Order" },
    { op: "add_element", id: "pay", kind: "system", label: "Paying System" },
    { op: "add_element", id: "put", kind: "command", label: "Put Pizza into Cart" },
    { op: "add_element", id: "added", kind: "domain_event", label: "Pizza Added" },
    { op: "add_element", id: "checkout", kind: "command", label: "Check Out" },
    { op: "add_element", id: "started", kind: "domain_event", label: "Checkout Started" },
    { op: "add_element", id: "rejected", kind: "domain_event", label: "Checkout Rejected" },
    { op: "add_element", id: "pay-invoice", kind: "command", label: "Pay Invoice" },
    { op: "add_element", id: "paid", kind: "domain_event", label: "Invoice Paid" },
    { op: "add_link", from: "put", to: "cart" },
    { op: "add_link", from: "cart", to: "added", command: "put" },
    { op: "add_link", from: "checkout", to: "cart" },
    { op: "add_link", from: "cart", to: "started", command: "checkout" },
    { op: "add_link", from: "cart", to: "rejected", command: "checkout" },
    { op: "add_link", from: "pay-invoice", to: "pay" },
    { op: "add_link", from: "pay", to: "paid", command: "pay-invoice" },
]);

const ids = (groups: ReturnType<typeof componentGroups>) =>
    groups.map((g) => ({
        component: g.component.id,
        commands: g.commands.map((c) => [c.command.id, c.events.map((e) => e.id)]),
    }));

describe("grouping by Component", () => {
    test("shows each Component once with its Commands and the Domain Events resulting from each", () => {
        expect(ids(componentGroups(shop))).toEqual([
            {
                component: "cart",
                commands: [
                    ["put", ["added"]],
                    ["checkout", ["started", "rejected"]],
                ],
            },
            { component: "order", commands: [] },
        ]);
    });

    test("leaves out Systems and their Commands", () => {
        const all = componentGroups(shop).flatMap((g) => [g.component.id, ...g.commands.map((c) => c.command.id)]);
        expect(all).not.toContain("pay");
        expect(all).not.toContain("pay-invoice");
    });

    test("is empty for a Model without Components", () => {
        expect(componentGroups(emptyModel())).toEqual([]);
    });
});

describe("the Responsibility-based View as PlantUML", () => {
    const puml = generateResponsibilityPuml({ ...shop, title: "Pizza Online" }, ["first", "second"]);
    /** Alias per (unwrapped) label of the nodes of a stereotype. */
    const nodes = (stereotype: string) =>
        Object.fromEntries(
            [...puml.matchAll(new RegExp(`rectangle "([^"]*)" <<${stereotype}>> as (\\w+)`, "g"))].map((m) => [
                m[1]!.split("\\n").filter(Boolean).join(" "),
                m[2]!,
            ]),
        );

    test("draws each Component, Command and Domain Event exactly once, and no System", () => {
        const labels = (stereotype: string) => Object.keys(nodes(stereotype)).sort();
        expect(labels("component")).toEqual(["Order", "Shopping Cart"]);
        expect(labels("command")).toEqual(["Check Out", "Put Pizza into Cart"]);
        expect(labels("event")).toEqual(["Checkout Rejected", "Checkout Started", "Pizza Added"]);
        expect(puml.match(/<<\w+>> as /g)).toHaveLength(2 + 2 + 3 + 2); // and the two boxes
        expect(puml).not.toMatch(/<<system>> as/);
        expect(puml).not.toContain("Pay Invoice");
    });

    test("puts the Commands left of their Component and the Domain Events right of it", () => {
        const c = nodes("component");
        const cmd = nodes("command");
        const ev = nodes("event");
        expect(puml).toContain("left to right direction");
        for (const line of [
            `${cmd["Put Pizza into Cart"]} --> ${c["Shopping Cart"]}`,
            `${c["Shopping Cart"]} --> ${ev["Pizza Added"]}`,
            `${cmd["Check Out"]} --> ${c["Shopping Cart"]}`,
            `${c["Shopping Cart"]} --> ${ev["Checkout Started"]}`,
            `${c["Shopping Cart"]} --> ${ev["Checkout Rejected"]}`,
        ]) {
            expect(puml.split("\n")).toContain(line);
        }
    });

    test("groups each Component with its Commands and Domain Events in a box of its own", () => {
        const boxes = puml.split("\n").filter((l) => l.startsWith("rectangle") && l.includes("<<box>>"));
        expect(boxes).toHaveLength(2);
        const lines = puml.split("\n");
        const start = lines.indexOf(`rectangle " " <<box>> as box_${nodes("component")["Shopping Cart"]} {`);
        expect(start).toBeGreaterThan(0);
        const body = lines.slice(start + 1, lines.indexOf("}", start)).join("\n");
        expect(body).toContain("<<component>>");
        expect(body.match(/<<command>>/g)).toHaveLength(2);
        expect(body.match(/<<event>>/g)).toHaveLength(3);
    });

    test("is self-contained: Statements as comments, the Title, the styling", () => {
        expect(puml.split("\n").slice(0, 3)).toEqual(["@startuml", "' first", "' second"]);
        expect(puml).toContain("title Pizza Online");
        expect(puml).toContain("skinparam rectangle<<component>> {");
        expect(puml.endsWith("@enduml")).toBe(true);
    });

    test("declares everything in reverse, so PlantUML stacks it in Model order from top to bottom", () => {
        const declared = [...puml.matchAll(/rectangle "[^"]*" <<(?:component|command|event)>> as (\w+)/g)].map(
            (m) => m[1],
        );
        const c = nodes("component");
        const cmd = nodes("command");
        const ev = nodes("event");
        const order = (...aliases: string[]) => aliases.map((a) => declared.indexOf(a));
        const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
        for (const xs of [
            order(c["Order"]!, c["Shopping Cart"]!),
            order(cmd["Check Out"]!, cmd["Put Pizza into Cart"]!),
            order(ev["Checkout Rejected"]!, ev["Checkout Started"]!),
        ]) {
            expect(xs).toEqual(sorted(xs));
        }
    });

    test("gives the same output for the same Model", () => {
        expect(generateResponsibilityPuml(shop, [])).toBe(generateResponsibilityPuml(structuredClone(shop), []));
    });

    test("asks for Components in the Time-based View first when there are none", () => {
        expect(generateResponsibilityPuml(emptyModel(), [])).toContain("The Time-based View has no Components yet.");
    });

    test("is downloaded under a name of its own", () => {
        expect(pumlFileName("Pizza Online", "responsibility")).toBe("pizza-online-responsibility.puml");
        expect(pumlFileName(null, "responsibility")).toBe("event-storming-responsibility.puml");
    });
});
