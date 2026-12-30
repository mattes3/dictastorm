import { describe, expect, test } from "bun:test";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import {
    ACTOR_ICON,
    generatePuml,
    generateResponsibilityPuml,
    KIND_COLORS,
    pumlAliases,
    pumlFileName,
    responsibilityPumlAliases,
    timeElements,
} from "./generator";
import { applyChanges, type Change, type Element, emptyModel, type Model } from "./model";
import { type Original, type RoomModel, resolveReferences } from "./references";

const build = (changes: Change[]): Model => applyChanges(emptyModel(), changes);

/** A node's label as one line: its wrapping and blank padding lines removed. */
const unwrap = (shown: string) =>
    shown
        .split("\\n")
        .filter((l) => l && l !== ACTOR_ICON)
        .join(" ");

/** The generated PlantUML, with every node label unwrapped so tests can find it by text. */
const generate = (model: Model, statements: string[]) =>
    generatePuml(model, statements).replace(
        /rectangle "([^"]*)" <</g,
        (_, shown: string) => `rectangle "${unwrap(shown)}" <<`,
    );

/** The label text of each node of a stereotype, as written in the PlantUML. */
function shownLabels(puml: string, stereotype: string): string[] {
    return [...puml.matchAll(new RegExp(`rectangle "([^"]*)" <<${stereotype}>>`, "g"))].map((m) => m[1]!);
}

/** The lines between `rectangle "<title>" <<box>> ... {` and the matching `}`. */
function boxBody(puml: string, title: string): string[] | null {
    const lines = puml.split("\n");
    const start = lines.findIndex((l) => l.startsWith(`rectangle "${title}" <<box>>`));
    if (start < 0) return null;
    const end = lines.findIndex((l, i) => i > start && l === "}");
    return lines.slice(start + 1, end);
}

/** The alias of the node whose label is `label`. */
function aliasOf(puml: string, label: string): string {
    const escaped = label.replace(/[?()]/g, "\\$&");
    const m = puml.match(new RegExp(`rectangle "${escaped}" <<\\w+>> as (\\w+)`));
    if (!m) throw new Error(`no node labelled ${label}`);
    return m[1]!;
}

function aliasesOf(puml: string, label: string, stereotype = "system"): string[] {
    return [...puml.matchAll(new RegExp(`rectangle "${label}" <<${stereotype}>> as (\\w+)`, "g"))].map((m) => m[1]!);
}

const ticketBooking: Change[] = [
    { op: "set_title", title: "Ticket Booking" },
    { op: "add_element", id: "customer", kind: "actor", label: "Customer", role: "trigger" },
    { op: "add_element", id: "book", kind: "command", label: "Book Ticket", role: "trigger" },
    { op: "add_element", id: "portal", kind: "system", label: "Booking Portal", systemUnderDesign: true },
    { op: "add_element", id: "booked", kind: "domain_event", label: "Ticket Booked" },
    { op: "add_element", id: "policy", kind: "policy", label: "Confirm Booking" },
    { op: "add_element", id: "send", kind: "command", label: "Send Confirmation", role: "outcome" },
    { op: "add_element", id: "mailer", kind: "system", label: "Mail Service" },
    { op: "add_element", id: "overview", kind: "read_model", label: "Booking Overview", role: "outcome" },
    { op: "add_link", from: "customer", to: "book" },
    { op: "add_link", from: "book", to: "portal" },
    { op: "add_link", from: "portal", to: "booked", command: "book" },
    { op: "add_link", from: "booked", to: "policy" },
    { op: "add_link", from: "policy", to: "send" },
    { op: "add_link", from: "send", to: "mailer" },
    { op: "add_link", from: "booked", to: "overview" },
];

describe("generator", () => {
    test("is a complete PlantUML document reading left to right", () => {
        const puml = generate(build(ticketBooking), []);
        const lines = puml.split("\n");
        expect(lines[0]).toBe("@startuml");
        expect(lines.at(-1)).toBe("@enduml");
        expect(lines).toContain("left to right direction");
    });

    test("shows the Title", () => {
        expect(generate(build(ticketBooking), [])).toContain("\ntitle Ticket Booking\n");
        expect(generate(build([]), [])).not.toContain("\ntitle");
    });

    test("puts all Statements as comments directly after @startuml, in order", () => {
        const puml = generate(build(ticketBooking), ["the customer books a ticket", "then\nwe send a mail"]);
        const lines = puml.split("\n");
        expect(lines.slice(0, 3)).toEqual(["@startuml", "' the customer books a ticket", "' then we send a mail"]);
    });

    test("Triggers box holds the Trigger Elements, Outcomes box the Outcome Elements", () => {
        const puml = generate(build(ticketBooking), []);
        const triggers = boxBody(puml, "Triggers")!.join("\n");
        const outcomes = boxBody(puml, "Outcomes")!.join("\n");
        expect(triggers).toContain('"Customer"');
        expect(triggers).toContain('"Book Ticket"');
        expect(triggers).not.toContain("Booking Portal");
        expect(outcomes).toContain('"Send Confirmation"');
        expect(outcomes).toContain('"Booking Overview"');
        expect(outcomes).not.toContain('"Ticket Booked"');
    });

    test("the Triggers box comes before the process and the Outcomes box after it", () => {
        const puml = generate(build(ticketBooking), []);
        const t = puml.indexOf('rectangle "Triggers"');
        const p = puml.indexOf('"Ticket Booked"');
        const o = puml.indexOf('rectangle "Outcomes"');
        expect(t).toBeLessThan(p);
        expect(p).toBeLessThan(o);
    });

    test("leaves out a box that has no Elements", () => {
        const puml = generate(
            build([{ op: "add_element", id: "e", kind: "domain_event", label: "Ticket Booked" }]),
            [],
        );
        expect(puml).not.toContain('"Triggers"');
        expect(puml).not.toContain('"Outcomes"');
    });

    test("draws a System once per Command that goes to it, between the Command and its Domain Events", () => {
        const puml = generate(
            build([
                { op: "add_element", id: "s", kind: "system", label: "Booking Portal" },
                { op: "add_element", id: "c1", kind: "command", label: "Book Ticket" },
                { op: "add_element", id: "c2", kind: "command", label: "Cancel Ticket" },
                { op: "add_element", id: "e1", kind: "domain_event", label: "Ticket Booked" },
                { op: "add_element", id: "e2", kind: "domain_event", label: "Ticket Cancelled" },
                { op: "add_element", id: "e3", kind: "domain_event", label: "Refund Requested" },
                { op: "add_link", from: "c1", to: "s" },
                { op: "add_link", from: "c2", to: "s" },
                { op: "add_link", from: "s", to: "e1", command: "c1" },
                { op: "add_link", from: "s", to: "e2", command: "c2" },
                { op: "add_link", from: "s", to: "e3", command: "c2" },
            ]),
            [],
        );
        const copies = aliasesOf(puml, "Booking Portal");
        expect(copies).toHaveLength(2);
        const [s1, s2] = copies;
        const c1 = aliasOf(puml, "Book Ticket");
        const c2 = aliasOf(puml, "Cancel Ticket");
        expect(puml).toContain(`${c1} --> ${s1}`);
        expect(puml).toContain(`${s1} --> ${aliasOf(puml, "Ticket Booked")}`);
        expect(puml).toContain(`${c2} --> ${s2}`);
        expect(puml).toContain(`${s2} --> ${aliasOf(puml, "Ticket Cancelled")}`);
        expect(puml).toContain(`${s2} --> ${aliasOf(puml, "Refund Requested")}`);
        expect(puml).not.toContain(`${s1} --> ${aliasOf(puml, "Ticket Cancelled")}`);
    });

    test("every Element other than a System or an Actor appears exactly once", () => {
        const puml = generate(build(ticketBooking), []);
        for (const label of ["Customer", "Book Ticket", "Ticket Booked", "Confirm Booking", "Send Confirmation"]) {
            expect(puml.split(`"${label}"`).length - 1).toBe(1);
        }
    });

    test("the System copy for an Outcome Command sits inside the Outcomes box", () => {
        const puml = generate(build(ticketBooking), []);
        const outcomes = boxBody(puml, "Outcomes")!.join("\n");
        expect(outcomes).toContain("Mail Service");
    });

    test("the System copy for a Trigger Command sits in the process area", () => {
        const puml = generate(build(ticketBooking), []);
        expect(boxBody(puml, "Triggers")!.join("\n")).not.toContain("Booking Portal");
        expect(boxBody(puml, "Outcomes")!.join("\n")).not.toContain("Booking Portal");
        expect(aliasesOf(puml, "Booking Portal")).toHaveLength(1);
    });

    test("a System without Commands is drawn once", () => {
        const puml = generate(build([{ op: "add_element", id: "s", kind: "system", label: "Payment Provider" }]), []);
        expect(aliasesOf(puml, "Payment Provider")).toHaveLength(1);
    });

    test("renaming a System updates every copy", () => {
        let model = build(ticketBooking);
        model = applyChanges(model, [
            { op: "add_element", id: "cancel", kind: "command", label: "Cancel Ticket" },
            { op: "add_link", from: "cancel", to: "portal" },
            { op: "rename_element", id: "portal", label: "Ticket Shop" },
        ]);
        const puml = generate(model, []);
        expect(aliasesOf(puml, "Ticket Shop")).toHaveLength(2);
        expect(puml).not.toContain("Booking Portal");
    });

    describe("Actors", () => {
        /** Customer books and cancels; the Booking Overview informs the cancelling. */
        const decisions: Change[] = [
            ...ticketBooking,
            { op: "add_element", id: "cancel", kind: "command", label: "Cancel Ticket" },
            { op: "add_link", from: "customer", to: "cancel" },
        ];

        describe("a Read Model the Trigger Actor decides on", () => {
            const schedule = (command: string | null): Change[] => [
                { op: "add_element", id: "schedule", kind: "read_model", label: "Event Schedule" },
                { op: "add_link", from: "schedule", to: "customer", command },
            ];
            const triggers = (changes: Change[]) => boxBody(generate(build(changes), []), "Triggers")!.join("\n");

            test("sits in the Triggers box when nothing leads to it", () => {
                expect(triggers([...ticketBooking, ...schedule("book")])).toContain('"Event Schedule"');
                expect(triggers([...ticketBooking, ...schedule(null)])).toContain('"Event Schedule"');
            });

            test("stays in the process area when a Domain Event leads to it", () => {
                const changes: Change[] = [
                    ...ticketBooking,
                    ...schedule("book"),
                    { op: "add_element", id: "published", kind: "domain_event", label: "Schedule Published" },
                    { op: "add_link", from: "published", to: "schedule" },
                ];
                expect(triggers(changes)).not.toContain("Event Schedule");
            });

            test("stays in the process area when it also informs a later decision", () => {
                const changes: Change[] = [
                    ...decisions,
                    ...schedule("book"),
                    { op: "add_link", from: "schedule", to: "customer", command: "cancel" },
                ];
                expect(triggers(changes)).not.toContain("Event Schedule");
            });
        });

        test("an Actor is drawn once per Command they issue, each copy issuing its Command", () => {
            const puml = generate(build(decisions), []);
            const copies = aliasesOf(puml, "Customer", "actor");
            expect(copies).toHaveLength(2);
            const [a1, a2] = copies;
            expect(puml).toContain(`${a1} --> ${aliasOf(puml, "Book Ticket")}`);
            expect(puml).toContain(`${a2} --> ${aliasOf(puml, "Cancel Ticket")}`);
            expect(puml).not.toContain(`${a1} --> ${aliasOf(puml, "Cancel Ticket")}`);
        });

        test("a Read Model feeds the Actor copy for the Command it names", () => {
            const puml = generate(
                build([...decisions, { op: "add_link", from: "overview", to: "customer", command: "cancel" }]),
                [],
            );
            const [book, cancel] = aliasesOf(puml, "Customer", "actor");
            const overview = aliasOf(puml, "Booking Overview");
            expect(puml).toContain(`${overview} --> ${cancel}`);
            expect(puml).not.toContain(`${overview} --> ${book}`);
        });

        test("a Read Model that names no Command feeds the Actor's only copy", () => {
            const puml = generate(build([...ticketBooking, { op: "add_link", from: "overview", to: "customer" }]), []);
            const copies = aliasesOf(puml, "Customer", "actor");
            expect(copies).toHaveLength(1);
            expect(puml).toContain(`${aliasOf(puml, "Booking Overview")} --> ${copies[0]}`);
        });

        test("with several copies, a Read Model that names no Command feeds an Actor copy of its own", () => {
            const puml = generate(build([...decisions, { op: "add_link", from: "overview", to: "customer" }]), []);
            const copies = aliasesOf(puml, "Customer", "actor");
            expect(copies).toHaveLength(3);
            const [book, cancel, own] = copies;
            const overview = aliasOf(puml, "Booking Overview");
            expect(puml).toContain(`${overview} --> ${own}`);
            expect(puml).not.toContain(`${overview} --> ${book}`);
            expect(puml).not.toContain(`${overview} --> ${cancel}`);
            expect(puml).not.toMatch(new RegExp(`\\b${own} -->`));
        });

        test("an Actor who issues no Command is drawn once", () => {
            const puml = generate(
                build([
                    { op: "add_element", id: "r", kind: "read_model", label: "Booking Overview" },
                    { op: "add_element", id: "a", kind: "actor", label: "Clerk" },
                    { op: "add_link", from: "r", to: "a" },
                ]),
                [],
            );
            const copies = aliasesOf(puml, "Clerk", "actor");
            expect(copies).toHaveLength(1);
            expect(puml).toContain(`${aliasOf(puml, "Booking Overview")} --> ${copies[0]}`);
        });

        test("the copy for a Trigger Command sits in the Triggers box, the others in the process area", () => {
            const puml = generate(build(decisions), []);
            expect(boxBody(puml, "Triggers")!.filter((l) => l.includes('"Customer"'))).toHaveLength(1);
            expect(puml.split("\n").filter((l) => l.startsWith('rectangle "Customer"'))).toHaveLength(1);
        });

        test("a Hot Spot attached to an Actor is drawn to their first copy", () => {
            const model = applyChanges(build(decisions), [
                {
                    op: "add_element",
                    id: "hs",
                    kind: "hot_spot",
                    label: "Registered customers only?",
                    attachedTo: "customer",
                },
            ]);
            const puml = generate(model, []);
            const [first] = aliasesOf(puml, "Customer", "actor");
            expect(puml).toContain(`${aliasOf(puml, "Registered customers only?")} .. ${first}`);
        });
    });

    test("draws the plain Links as arrows", () => {
        const puml = generate(build(ticketBooking), []);
        expect(puml).toContain(`${aliasOf(puml, "Customer")} --> ${aliasOf(puml, "Book Ticket")}`);
        expect(puml).toContain(`${aliasOf(puml, "Ticket Booked")} --> ${aliasOf(puml, "Confirm Booking")}`);
        expect(puml).toContain(`${aliasOf(puml, "Confirm Booking")} --> ${aliasOf(puml, "Send Confirmation")}`);
        expect(puml).toContain(`${aliasOf(puml, "Ticket Booked")} --> ${aliasOf(puml, "Booking Overview")}`);
    });

    test("attaches a Hot Spot with a dashed line, or leaves it free", () => {
        const model = applyChanges(build(ticketBooking), [
            { op: "add_element", id: "hs1", kind: "hot_spot", label: "Who can cancel?", attachedTo: "booked" },
            { op: "add_element", id: "hs2", kind: "hot_spot", label: "One process or two?" },
        ]);
        const puml = generate(model, []);
        const hs1 = aliasOf(puml, "Who can cancel?");
        const hs2 = aliasOf(puml, "One process or two?");
        expect(puml).toContain(`${hs1} .. ${aliasOf(puml, "Ticket Booked")}`);
        expect(puml).not.toMatch(new RegExp(`\\b${hs2} (\\.\\.|-->)`));
    });

    test("a Hot Spot attached to a System is drawn to its first copy", () => {
        const model = build([{ op: "add_element", id: "c", kind: "command", label: "Book Ticket" }]);
        const puml = generate(model, []);
        const [sud] = aliasesOf(puml, "System under Design");
        expect(puml).toContain(`${aliasOf(puml, "What is the System under Design called?")} .. ${sud}`);
    });

    describe("Components", () => {
        const model = build([
            { op: "add_element", id: "book", kind: "command", label: "Book Ticket" },
            { op: "add_element", id: "cancel", kind: "command", label: "Cancel Ticket" },
            { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
            { op: "add_element", id: "seat", kind: "component", label: "Seat" },
            { op: "add_element", id: "booked", kind: "domain_event", label: "Ticket Booked" },
            { op: "add_element", id: "h", kind: "hot_spot", label: "Is Ticket an Aggregate?", attachedTo: "ticket" },
            { op: "add_link", from: "book", to: "ticket" },
            { op: "add_link", from: "cancel", to: "ticket" },
            { op: "add_link", from: "ticket", to: "booked", command: "book" },
        ]);
        const puml = generate(model, []);

        test("a Component is drawn once per Command that goes to it, between the Command and its Domain Events", () => {
            const copies = aliasesOf(puml, "Ticket", "component");
            expect(copies).toHaveLength(2);
            expect(puml).toContain(`${aliasOf(puml, "Book Ticket")} --> ${copies[0]}`);
            expect(puml).toContain(`${copies[0]} --> ${aliasOf(puml, "Ticket Booked")}`);
            expect(puml).toContain(`${aliasOf(puml, "Cancel Ticket")} --> ${copies[1]}`);
        });

        test("a Component no Command goes to is drawn once, and a Hot Spot goes to the first copy", () => {
            expect(aliasesOf(puml, "Seat", "component")).toHaveLength(1);
            const [first] = aliasesOf(puml, "Ticket", "component");
            expect(puml).toContain(`${aliasOf(puml, "Is Ticket an Aggregate?")} .. ${first}`);
        });

        test("a Component sticky is wide and yellow", () => {
            const [, color] = KIND_COLORS.component;
            expect(puml).toMatch(new RegExp(`skinparam rectangle<<component>> \\{\\s*BackgroundColor ${color}`));
            const width = (st: string) => Number(puml.match(new RegExp(`\\.${st} \\{\\s*MinimumWidth (\\d+)`))![1]);
            expect(width("component")).toBe(width("system"));
            expect(width("component")).toBeGreaterThan(width("command"));
        });
    });

    test("every Element kind gets its color and the styling is self-contained", () => {
        const puml = generate(build(ticketBooking), []);
        for (const [stereotype, color] of Object.values(KIND_COLORS)) {
            expect(puml).toContain(`skinparam rectangle<<${stereotype}>> {`);
            expect(puml).toContain(`BackgroundColor ${color}`);
        }
        expect(puml).toContain("<<command>> as");
        expect(puml).toContain("<<event>> as");
        expect(puml).toContain("<<actor>> as");
        expect(puml).not.toMatch(/!include|!theme/);
    });

    test("a System sticky is large and an Actor sticky is small", () => {
        const puml = generate(build(ticketBooking), []);
        const fontSize = (st: string) => Number(puml.match(new RegExp(`<<${st}>> \\{[^}]*FontSize (\\d+)`))![1]);
        expect(fontSize("system")).toBeGreaterThan(fontSize("command"));
        expect(fontSize("actor")).toBeLessThan(fontSize("command"));
        // Small, but still readable next to the other stickies.
        expect(fontSize("actor")).toBeGreaterThanOrEqual(12);
    });

    describe("sticky shapes", () => {
        const shapes: Change[] = [
            { op: "add_element", id: "s", kind: "system", label: "Booking Portal" },
            { op: "add_element", id: "p", kind: "policy", label: "Whenever a ticket is booked, send a confirmation" },
            { op: "add_element", id: "c1", kind: "command", label: "Book" },
            { op: "add_element", id: "c2", kind: "command", label: "Book a Ticket for the Evening Show" },
            { op: "add_element", id: "e", kind: "domain_event", label: "Ticket Booked" },
            { op: "add_element", id: "r", kind: "read_model", label: "Booking Overview" },
            { op: "add_element", id: "a", kind: "actor", label: "Customer" },
            { op: "add_element", id: "h", kind: "hot_spot", label: "Who can cancel?" },
            { op: "add_element", id: "k", kind: "component", label: "Ticket" },
        ];
        const puml = generatePuml(build(shapes), []);
        const width = (st: string) => Number(puml.match(new RegExp(`\\.${st} \\{\\s*MinimumWidth (\\d+)`))![1]);
        const lineCount = (st: string) => shownLabels(puml, st)[0]!.split("\\n").length;

        test("every kind of sticky has one fixed width", () => {
            for (const [stereotype] of Object.values(KIND_COLORS)) {
                const w = width(stereotype);
                expect(puml).toMatch(
                    new RegExp(`\\.${stereotype} \\{\\s*MinimumWidth ${w}\\s*MaximumWidth ${w}\\s*\\}`),
                );
            }
        });

        test("a System and a Policy are wider than high, all others square", () => {
            const square = ["command", "event", "readmodel", "actor", "hotspot"];
            for (const wide of ["system", "policy", "component"]) {
                for (const st of square) {
                    expect(width(wide)).toBeGreaterThan(width(st));
                    expect(lineCount(wide)).toBeLessThan(lineCount(st));
                }
            }
        });

        test("short and long labels of one kind fill the same number of lines, centered", () => {
            const [short, long] = shownLabels(puml, "command");
            expect(short!.split("\\n")).toHaveLength(long!.split("\\n").length);
            expect(short!.split("\\n")[0]).toBe("");
            expect(short!.split("\\n").at(-1)).toBe("");
        });

        test("a label is wrapped at word boundaries to its sticky's width", () => {
            const [, long] = shownLabels(puml, "command");
            const lines = long!.split("\\n").filter(Boolean);
            expect(lines.length).toBeGreaterThan(1);
            expect(lines.join(" ")).toBe("Book a Ticket for the Evening Show");
            for (const l of lines) expect(l.length * 13 * 0.55).toBeLessThanOrEqual(width("command"));
        });

        test("an Actor sticky shows a person icon right above the name", () => {
            const lines = shownLabels(puml, "actor")[0]!.split("\\n");
            expect(lines[lines.indexOf("Customer") - 1]).toBe(ACTOR_ICON);
            expect(ACTOR_ICON).toContain("<&person>");
            for (const st of ["command", "event", "readmodel", "hotspot", "system", "policy", "component"]) {
                expect(shownLabels(puml, st)[0]).not.toContain("<&");
            }
        });

        test("the text on a sticky is centered", () => {
            expect(puml).toContain("skinparam defaultTextAlignment center");
        });

        test("a label too long for its sticky is kept whole and makes it taller", () => {
            const label = "Send the Booking Confirmation and the Invoice to the Customer by Mail";
            const raw = generatePuml(build([{ op: "add_element", id: "c", kind: "command", label }]), []);
            const [shown] = shownLabels(raw, "command");
            expect(shown!.split("\\n").filter(Boolean).join(" ")).toBe(label);
            expect(shown!.split("\\n").length).toBeGreaterThan(lineCount("command"));
        });
    });

    describe("the count of the fields on a sticky", () => {
        const command = (label: string, language: string, ...changes: Change[]) =>
            applyChanges(
                emptyModel(),
                [
                    { op: "add_element", id: "c", kind: "command", label },
                    { op: "add_element", id: "k", kind: "component", label: "Cart" },
                    { op: "add_link", from: "c", to: "k" },
                    ...changes,
                ],
                { language },
            );
        const field = (name: string, type: "text" | null): Change => ({
            op: "add_field",
            id: name,
            of: "c",
            name,
            type,
        });
        const shown = (model: Model) => shownLabels(generatePuml(model, []), "command")[0]!.split("\\n");

        test("takes the lowest lines, says how many are undecided, and leaves the sticky as high", () => {
            const model = command("Pay", "en", field("a", "text"), field("b", null), field("c", null));
            const lines = ["", "Pay", "", "", "<size:10>3 fields,</size>", "<size:10>2 undecided</size>"];
            expect(shown(model)).toEqual(lines);
            expect(shownLabels(generateResponsibilityPuml(model, []), "command")).toEqual([lines.join("\\n")]);
        });

        test("leaves out undecided when there is none", () => {
            expect(shown(command("Pay", "en", field("a", "text"))).at(-1)).toBe("<size:10>1 field</size>");
        });

        test("follows the dictation language, and is English where Dictastorm doesn't know the words", () => {
            const fields = [field("a", "text"), field("b", null)];
            const last = (language: string) => shown(command("Pay", language, ...fields)).slice(-2);
            expect(last("de")).toEqual(["<size:10>2 Felder,</size>", "<size:10>1 offen</size>"]);
            expect(last("fr")).toEqual(["<size:10>2 fields,</size>", "<size:10>1 undecided</size>"]);
        });

        test("is missing without fields, also for a Command that carries no data", () => {
            const without = generatePuml(command("Pay", "en"), []);
            const noData: Change = { op: "set_carries_no_data", id: "c", carriesNoData: true };
            expect(without).not.toContain("<size:10>");
            expect(generatePuml(command("Pay", "en", noData), [])).toBe(without);
        });

        test("is on Domain Events and Read Models too, and counts what is inside a group instead of the group", () => {
            const model = command(
                "Pay",
                "en",
                { op: "add_element", id: "e", kind: "domain_event", label: "Paid" },
                { op: "add_field", id: "sum", of: "e", name: "sum", type: "amount_of_money" },
                { op: "add_element", id: "r", kind: "read_model", label: "Shopping Cart" },
                { op: "add_field", id: "l", of: "r", name: "lines", type: "group", list: true },
                { op: "add_field", id: "n", of: "r", parent: "l", name: "pizza name", type: "text" },
                { op: "add_field", id: "x", of: "r", parent: "l", name: "extras" },
            );
            const counts = (stereotype: string) =>
                shownLabels(generatePuml(model, []), stereotype)[0]!.match(/<size:10>[^<]*/g);
            expect(counts("event")).toEqual(["<size:10>1 field"]);
            expect(counts("readmodel")).toEqual(["<size:10>2 fields,", "<size:10>1 undecided"]);
        });

        test("is on every copy of an Actor too, and leaves it as high", () => {
            const actor = (...changes: Change[]) =>
                command(
                    "Pay",
                    "en",
                    { op: "add_element", id: "c2", kind: "command", label: "Cancel" },
                    { op: "add_element", id: "a", kind: "actor", label: "Customer" },
                    { op: "add_link", from: "a", to: "c" },
                    { op: "add_link", from: "a", to: "c2" },
                    ...changes,
                );
            const stickies = (model: Model) =>
                shownLabels(generatePuml(model, []), "actor").map((label) => label.split("\\n"));
            const known: Change = { op: "add_field", id: "cid", of: "a", name: "customer ID", type: "text" };
            const [plain] = stickies(actor());
            const [first, second] = stickies(actor(known));
            expect(first!.at(-1)).toBe("<size:10>1 field</size>");
            expect(first!.length).toBe(plain!.length);
            expect(second).toEqual(first);
        });

        test("makes a sticky taller whose label fills it", () => {
            const label = "Send the Booking Confirmation and the Invoice to the Customer by Mail";
            const plain = shown(command(label, "en"));
            expect(shown(command(label, "en", field("a", "text")))).toEqual([...plain, "<size:10>1 field</size>"]);
        });
    });

    test("escapes quotes and line breaks in labels", () => {
        const puml = generate(
            build([{ op: "add_element", id: "e", kind: "domain_event", label: 'Order "Placed"\nnow' }]),
            [],
        );
        expect(puml).toContain(`rectangle "Order 'Placed' now" <<event>>`);
    });

    test("produces identical output for the same Model", () => {
        const a = generate(build(ticketBooking), ["x"]);
        const b = generate(build(ticketBooking), ["x"]);
        const c = generate(structuredClone(build(ticketBooking)), ["x"]);
        expect(a).toBe(b);
        expect(a).toBe(c);
    });
});

describe("the aliases drawn for each Element", () => {
    /** Every alias of the map is declared in the `.puml`. */
    function expectDeclared(puml: string, aliases: Record<string, string[]>) {
        for (const alias of Object.values(aliases).flat()) expect(puml).toMatch(new RegExp(` as ${alias}( |$)`, "m"));
    }

    describe("in the Time-based View", () => {
        test("one alias per Element drawn once, and one per copy of an Actor or a System", () => {
            const model = build([
                ...ticketBooking,
                { op: "add_element", id: "cancel", kind: "command", label: "Cancel Ticket" },
                { op: "add_link", from: "customer", to: "cancel" },
                { op: "add_link", from: "cancel", to: "portal" },
                { op: "add_link", from: "overview", to: "customer" },
                { op: "add_element", id: "hs", kind: "hot_spot", label: "Refunds?", attachedTo: "portal" },
            ]);
            const aliases = pumlAliases(model);
            expect(aliases).toEqual({
                // Two copies issuing a Command, and one the Booking Overview feeds.
                customer: ["e1_e2", "e1_e9", "e1_e8"],
                book: ["e2"],
                portal: ["e3_e2", "e3_e9"],
                booked: ["e4"],
                policy: ["e5"],
                send: ["e6"],
                mailer: ["e7_e6"],
                overview: ["e8"],
                cancel: ["e9"],
                hs: ["e10"],
            });
            expectDeclared(generatePuml(model, []), aliases);
        });

        test("one alias per copy of a Component, and one for a Component no Command goes to", () => {
            const model = build([
                { op: "add_element", id: "book", kind: "command", label: "Book Ticket" },
                { op: "add_element", id: "cancel", kind: "command", label: "Cancel Ticket" },
                { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
                { op: "add_element", id: "seat", kind: "component", label: "Seat" },
                { op: "add_link", from: "book", to: "ticket" },
                { op: "add_link", from: "cancel", to: "ticket" },
            ]);
            const aliases = pumlAliases(model);
            expect(aliases).toEqual({ book: ["e1"], cancel: ["e2"], ticket: ["e3_e1", "e3_e2"], seat: ["e4"] });
            expectDeclared(generatePuml(model, []), aliases);
        });
    });

    describe("in the Responsibility-based View", () => {
        test("one alias per Component, Command and Domain Event drawn; other Elements are not drawn", () => {
            const model = build([
                { op: "add_element", id: "book", kind: "command", label: "Book Ticket" },
                { op: "add_element", id: "cancel", kind: "command", label: "Cancel Ticket" },
                { op: "add_element", id: "ticket", kind: "component", label: "Ticket" },
                { op: "add_element", id: "seat", kind: "component", label: "Seat" },
                { op: "add_element", id: "booked", kind: "domain_event", label: "Ticket Booked" },
                { op: "add_element", id: "h", kind: "hot_spot", label: "Aggregate?", attachedTo: "ticket" },
                { op: "add_element", id: "s", kind: "system", label: "Mail Service" },
                { op: "add_link", from: "book", to: "ticket" },
                { op: "add_link", from: "cancel", to: "ticket" },
                { op: "add_link", from: "ticket", to: "booked", command: "book" },
            ]);
            const aliases = responsibilityPumlAliases(model);
            expect(aliases).toEqual({ book: ["e1"], cancel: ["e2"], ticket: ["e3"], seat: ["e4"], booked: ["e5"] });
            expectDeclared(generateResponsibilityPuml(model, []), aliases);
        });
    });
});

describe("download file name", () => {
    test("is named after the Title", () => {
        expect(pumlFileName("Ticket Booking")).toBe("ticket-booking.puml");
        expect(pumlFileName("Rückerstattung für Großkunden")).toBe("ruckerstattung-fur-grosskunden.puml");
    });

    test("is event-storming.puml without a Title", () => {
        expect(pumlFileName(null)).toBe("event-storming.puml");
        expect(pumlFileName("!!!")).toBe("event-storming.puml");
    });
});

describe("an Element with its original in another Model", () => {
    const shown = (original: Original, fieldsLanguage?: string) => {
        const element: Element = { id: "e", kind: "domain_event", label: "Paid", role: null, original };
        const puml = generatePuml({ title: null, elements: [element], links: [], fieldsLanguage }, []);
        return puml.match(/rectangle "([^"]*)" <<event>>/)![1]!.split("\\n");
    };

    test("says below its name where the original is", () => {
        expect(shown({ model: 1, element: "x", title: "Order" })).toEqual([
            "",
            "",
            "Paid",
            "<size:10>↗ Order</size>",
            "",
            "",
        ]);
        expect(shown({ model: 4, element: "x", title: null })).toContain("<size:10>↗ Model 4</size>");
    });

    test("says in red that the original was removed, in the dictation language", () => {
        const gone = { model: 1, element: "x", title: "Order", removed: true } as const;
        expect(shown(gone).filter(Boolean)).toEqual([
            "Paid",
            "<size:10><color:#B00020>no longer in</color></size>",
            "<size:10><color:#B00020>Order</color></size>",
        ]);
        expect(shown(gone, "de").join(" ")).toContain("nicht mehr in");
    });
});

describe("an Element from another Bounded Context", () => {
    const supplier = build([
        { op: "set_title", title: "Supplier delivers goods" },
        { op: "add_element", id: "stock", kind: "component", label: "Stock Item" },
        { op: "add_element", id: "reserve", kind: "command", label: "Reserve Stock" },
        { op: "add_element", id: "reserved", kind: "domain_event", label: "Stock Reserved" },
        { op: "add_element", id: "level", kind: "read_model", label: "Stock Level" },
        { op: "add_link", from: "reserve", to: "stock" },
        { op: "add_link", from: "stock", to: "reserved", command: "reserve" },
        { op: "add_link", from: "reserved", to: "level" },
    ]);
    const COMMAND: Change[] = [
        { op: "add_element", id: "c", kind: "command", label: "Reserve Stock" },
        { op: "set_reference", id: "c", model: 1, original: "reserve" },
    ];
    const DOMAIN_EVENT: Change[] = [
        { op: "add_element", id: "e", kind: "domain_event", label: "Stock Reserved" },
        { op: "set_reference", id: "e", model: 1, original: "reserved" },
    ];
    /** An ordering Model after these changes, its references resolved; the supplier Model is in "Warehouse". */
    const ordering = (changes: Change[], its = supplier, warehouse = { number: 2, name: "Warehouse" }): Model => {
        const room = (theirs: Model, own: Model): RoomModel[] => [
            { number: 1, boundedContext: warehouse, model: theirs },
            { number: 3, boundedContext: DEFAULT_CONTEXT, model: own },
        ];
        const own = applyChanges(emptyModel(), changes, { room: { number: 3, models: room(supplier, emptyModel()) } });
        return resolveReferences(own, room(its, own), 3);
    };
    const arrowsOf = (puml: string) => puml.split("\n").filter((l) => l.includes(" --> "));

    test("names its Bounded Context and its Model below its name", () => {
        const puml = generatePuml(ordering(DOMAIN_EVENT), []);
        const shown = shownLabels(puml, "event")[0]!.replaceAll(/<\/?size[^>]*>/g, "");
        expect(unwrap(shown)).toBe("Stock Reserved ↗ Warehouse: Supplier delivers goods");
    });

    test("a Command goes to that System, and its Domain Event follows it", () => {
        const model = ordering([...DOMAIN_EVENT, ...COMMAND]);
        const puml = generate(model, []);
        expect(aliasesOf(puml, "Warehouse")).toEqual(["bc2_e2"]);
        expect(arrowsOf(puml)).toEqual(["e2 --> bc2_e2", "bc2_e2 --> e1"]);
        expect(pumlAliases(model)).toEqual({ e: ["e1"], c: ["e2"] });
        // The key of the diagram explains the color of the System too.
        expect(timeElements(model).map((e) => e.kind)).toContain("system");
    });

    test("a Domain Event without its Command has the System before it, also as a Trigger", () => {
        const puml = generate(ordering(DOMAIN_EVENT), []);
        expect(aliasesOf(puml, "Warehouse")).toEqual(["bc2_e1"]);
        expect(arrowsOf(puml)).toEqual(["bc2_e1 --> e1"]);
        const trigger = generate(ordering([...DOMAIN_EVENT, { op: "set_role", id: "e", role: "trigger" }]), []);
        expect(boxBody(trigger, "Triggers")!.map((l) => l.split(" as ")[1])).toEqual(["bc2_e1", "e1"]);
    });

    test("a Command that is an Outcome has the System beside it", () => {
        const puml = generate(ordering([...COMMAND, { op: "set_role", id: "c", role: "outcome" }]), []);
        expect(boxBody(puml, "Outcomes")!.map((l) => l.split(" as ")[1])).toEqual(["e1", "bc2_e1"]);
    });

    test("uses a dictated System of the same name, ignoring case, and what is attached to it", () => {
        const dictated: Change[] = [
            { op: "add_element", id: "s", kind: "system", label: "WAREHOUSE" },
            { op: "add_element", id: "h", kind: "hot_spot", label: "Which one?", attachedTo: "s" },
        ];
        const model = ordering([...dictated, ...COMMAND, ...DOMAIN_EVENT]);
        const puml = generate(model, []);
        expect(shownLabels(puml, "system")).toEqual(["WAREHOUSE"]);
        expect(arrowsOf(puml)).toEqual(["e3 --> e1_e3", "e1_e3 --> e4"]);
        expect(puml).toContain("e2 .. e1_e3");
        expect(pumlAliases(model).s).toEqual(["e1_e3"]);
        expect(shownLabels(generate(ordering([...dictated, ...DOMAIN_EVENT]), []), "system")).toEqual(["WAREHOUSE"]);
    });

    test("doesn't use the System under Design, even if it has that name", () => {
        const model = ordering([
            { op: "add_element", id: "s", kind: "system", label: "Warehouse", systemUnderDesign: true },
            ...COMMAND,
            ...DOMAIN_EVENT,
        ]);
        const puml = generate(model, []);
        const command = model.elements.findIndex((e) => e.id === "c") + 1;
        expect(aliasesOf(puml, "Warehouse")).toContain(`bc2_e${command}`);
        expect(arrowsOf(puml)[0]).toBe(`e${command} --> bc2_e${command}`);
        expect(pumlAliases(model).s).toEqual(["e1"]);
    });

    test("a Read Model has no System", () => {
        const puml = generate(
            ordering([
                { op: "add_element", id: "r", kind: "read_model", label: "Stock Level" },
                { op: "set_reference", id: "r", model: 1, original: "level" },
            ]),
            [],
        );
        expect(shownLabels(puml, "system")).toEqual([]);
    });

    test("has no System if its original was removed or is private, or within the same Bounded Context", () => {
        const removed = applyChanges(supplier, [{ op: "remove_element", id: "reserved" }]);
        const hidden = applyChanges(supplier, [{ op: "set_private", id: "reserved", private: true }]);
        for (const model of [
            ordering(DOMAIN_EVENT, removed),
            ordering(DOMAIN_EVENT, hidden),
            ordering([...COMMAND, ...DOMAIN_EVENT], supplier, DEFAULT_CONTEXT),
        ]) {
            expect(shownLabels(generatePuml(model, []), "system")).toEqual([]);
        }
    });

    test("changes nothing in the Responsibility-based View", () => {
        expect(generateResponsibilityPuml(ordering([...COMMAND, ...DOMAIN_EVENT]), [])).not.toContain("Warehouse");
    });
});
