import { describe, expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import { blueprintOf } from "./blueprint";
import { DEFAULT_CONTEXT } from "./bounded-contexts";
import { gapsOf } from "./gaps";
import { generateInsidePuml } from "./inside";
import { insidesOf } from "./insides";
import { applyChanges, applyWithNotes, type Change, emptyModel, type Model } from "./model";
import { outlineOf } from "./outline";
import SCHEMA from "./schemas/blueprint/5.json";
import { complete, emptyState, startProcessing, submit } from "./state";

const link = (from: string, to: string, command?: string): Change => ({ op: "add_link", from, to, command });
const unlink = (from: string, to: string): Change => ({ op: "remove_link", from, to });
type Kind = Extract<Change, { op: "add_ddd_element" }>["kind"];
const dddElement = (id: string, kind: Kind, name: string, belongsTo: string, creates?: string): Change => ({
    op: "add_ddd_element",
    id,
    kind,
    name,
    belongsTo,
    creates,
});
const operation = (
    id: string,
    of: string,
    name: string,
    more: Partial<Extract<Change, { op: "add_operation" }>> = {},
): Change => ({ op: "add_operation", id, of, name, ...more });
const finder = (id: string, of: string, name: string, returnsList = false) =>
    operation(id, of, name, { finder: true, returnsList });
const amount = (of: string, part?: "inputs" | "result", id = `${of}-${part ?? "amount"}`): Change => ({
    op: "add_field",
    id,
    of,
    part,
    name: "amount",
    type: "amount_of_money",
});
const holding = (id: string, of: string, holds: string, part?: "inputs" | "result"): Change => ({
    op: "add_field",
    id,
    of,
    part,
    name: id,
    type: "ddd_element",
    holds,
});
const assign = (command: string, service: string | null): Change => ({ op: "assign_command", command, service });

/** Accounts, which know how to transfer, open and close; the bank's statements; a Policy and another System. */
const BANK = applyChanges(emptyModel(), [
    { op: "add_element", id: "account", kind: "component", label: "Account" },
    { op: "add_element", id: "archive", kind: "component", label: "Archive" },
    { op: "add_element", id: "post", kind: "system", label: "Post Office" },
    { op: "add_element", id: "transfer", kind: "command", label: "Transfer Money" },
    { op: "add_element", id: "open", kind: "command", label: "Open Account" },
    { op: "add_element", id: "send", kind: "command", label: "Send Letter" },
    { op: "add_element", id: "withdrawn", kind: "domain_event", label: "Money Withdrawn" },
    { op: "add_element", id: "deposited", kind: "domain_event", label: "Money Deposited" },
    { op: "add_element", id: "policy", kind: "policy", label: "Inform Owner" },
    { op: "add_element", id: "view", kind: "read_model", label: "Balance" },
    link("transfer", "account"),
    link("open", "account"),
    link("send", "post"),
    link("account", "withdrawn", "transfer"),
    link("account", "deposited", "transfer"),
    link("withdrawn", "policy"),
    link("policy", "send"),
    dddElement("entry", "value_object", "Entry", "account"),
    dddElement("owner", "entity", "Owner", "account"),
]);
/** "Transfer Money calls Withdraw and Deposit." */
const TRANSFER = applyChanges(BANK, [
    operation("withdraw", "account", "Withdraw", { commands: ["transfer"], handsOver: ["withdrawn"] }),
    operation("deposit", "account", "Deposit", { commands: ["transfer"], handsOver: ["deposited"] }),
    amount("withdraw"),
    amount("deposit"),
]);
/** The Application Service "Payments" has Transfer Money. */
const PAYMENTS = applyChanges(TRANSFER, [
    dddElement("payments", "application_service", "Payments", "account"),
    assign("transfer", "payments"),
]);
/** Everything that can be dictated in this slice. */
const FULL = applyChanges(PAYMENTS, [
    operation("reopen", "payments", "Reopen"),
    { op: "set_carries_no_data", id: "reopen", carriesNoData: true },
    dddElement("interest", "domain_service", "Interest", "account"),
    operation("compute", "interest", "Compute Interest"),
    amount("compute", "inputs"),
    amount("compute", "result"),
    { op: "add_rule", id: "year", of: "compute", text: "A year has 360 days." },
    { op: "add_step", id: "days", of: "compute", text: "Count the days." },
    { op: "add_rejection", of: "compute", name: "No Balance" },
    dddElement("limits", "undecided_service", "Limits", "account"),
    dddElement("opening", "factory", "Account Factory", "account", "account"),
    holding("owner-in", "opening", "owner"),
    dddElement("booking", "factory", "Entry Factory", "account", "entry"),
    operation("round", "entry", "Round"),
    { op: "set_carries_no_data", id: "round", carriesNoData: true },
    operation("rename", "owner", "Rename"),
    finder("rich", "account", "Find Rich Accounts", true),
    amount("rich", "inputs"),
    { op: "add_rule", id: "rich-is", of: "rich", text: "The balance is at least the amount." },
    dddElement("letters", "domain_service", "Letter Texts", "policy"),
]);

const insideFrom = (model: Model, id: string) => insidesOf(model).find((m) => m.from.id === id)!;
/** Which Application Service has which Commands. */
const services = (model: Model, id = "account") =>
    Object.fromEntries(
        insideFrom(model, id).application.services.map((s) => [s.id, s.operations.map((o) => o.from.id)]),
    );
const calls = (model: Model, command: string) =>
    insideFrom(model, "account")
        .application.services.flatMap((s) => s.operations)
        .find((o) => o.from.id === command)!.calls;
const inside = (model: Model, id: string) =>
    generateInsidePuml(model, model.elements.find((e) => e.id === id)!, []).replaceAll("<U+00A0>", " ");
const refusal = (model: Model, ...changes: Change[]) => {
    try {
        applyChanges(model, changes);
    } catch (e) {
        return (e as Error).message;
    }
    throw new Error("the changes were not refused");
};
const blueprintComponent = (model: Model, from: string) =>
    blueprintOf({
        chosen: [{ number: 7, boundedContext: DEFAULT_CONTEXT, model }],
        outside: [],
    }).models[0]!.ddd.components.find((m) => m.from === `m7/${from}`)!;

describe("the operations of an aggregate", () => {
    test("take the place of the computed one only for the Commands that use them", () => {
        expect(calls(BANK, "transfer")).toEqual(["account/aggregate/transfer"]);
        const unused = applyChanges(BANK, [operation("withdraw", "account", "Withdraw")]);
        expect(calls(unused, "transfer")).toEqual(["account/aggregate/transfer"]);
        expect(calls(TRANSFER, "transfer")).toEqual(["withdraw", "deposit"]);
        expect(calls(TRANSFER, "open")).toEqual(["account/aggregate/open"]);
        const aggregate = insideFrom(TRANSFER, "account").domain.aggregate!;
        expect(aggregate.operations.map((o) => o.from.id)).toEqual(["open"]);
        expect(aggregate.ownOperations.map((o) => [o.id, ...o.usedBy.map((c) => c.id)])).toEqual([
            ["withdraw", "transfer"],
            ["deposit", "transfer"],
        ]);
        const removed = applyChanges(TRANSFER, [
            { op: "remove_operation", id: "withdraw" },
            { op: "remove_operation", id: "deposit" },
        ]);
        expect(removed).toEqual(BANK);
    });

    test("hand over their Domain Events, and all of a Command that uses no other operation", () => {
        const handedOver = (model: Model) =>
            insideFrom(model, "account").domain.aggregate!.ownOperations.map((o) => o.handsOver.map((e) => e.id));
        expect(handedOver(TRANSFER)).toEqual([["withdrawn"], ["deposited"]]);
        const one = applyChanges(BANK, [operation("move", "account", "Move", { commands: ["transfer"] })]);
        expect(handedOver(one)).toEqual([["withdrawn", "deposited"]]);
    });

    test("lose a Command and a Domain Event that is removed or belongs to another Component", () => {
        const named = (...changes: Change[]) => {
            const { commands, handsOver } = applyChanges(TRANSFER, changes).ddd!.operations![0]!;
            return [commands, handsOver];
        };
        expect(named()).toEqual([["transfer"], ["withdrawn"]]);
        expect(named({ op: "remove_element", id: "transfer" })).toEqual([undefined, undefined]);
        expect(named({ op: "remove_element", id: "withdrawn" })).toEqual([["transfer"], undefined]);
        expect(named(unlink("transfer", "account"), link("transfer", "archive"))).toEqual([undefined, undefined]);
        // Back at the same Component, nothing has moved.
        expect(named(unlink("transfer", "account"), link("transfer", "account"))[0]).toEqual(["transfer"]);
    });

    test("name only Commands and Domain Events of their Component", () => {
        const using = (commands: string[], handsOver: string[] = []) =>
            refusal(BANK, operation("x", "account", "X", { commands, handsOver }));
        expect(using(["send"])).toContain('"send"');
        expect(using(["gone"])).toContain('"gone"');
        expect(using([], ["transfer"])).toContain('hand over "transfer"');
        expect(refusal(BANK, operation("x", "entry", "X", { commands: ["transfer"] }))).toContain(
            "only an operation of an aggregate",
        );
    });

    test("can't have the name of a computed one that stays", () => {
        expect(refusal(BANK, operation("x", "account", "transfer money"))).toContain("name the Command in commands");
        applyChanges(BANK, [operation("x", "account", "Transfer Money", { commands: ["transfer"] })]);
        expect(refusal(TRANSFER, operation("x", "account", "withdraw"))).toContain("already has");
    });

    test("move to another Component with the details of the aggregate, together with the Commands", () => {
        const moved = applyChanges(TRANSFER, [
            { op: "move_ddd_element", id: "account", belongsTo: "archive" },
            unlink("transfer", "account"),
            link("transfer", "archive"),
        ]);
        expect(moved.ddd!.operations).toMatchObject([
            { id: "withdraw", of: "archive", commands: ["transfer"] },
            { id: "deposit", of: "archive", commands: ["transfer"] },
        ]);
    });
});

test("the summary names what a Command and its Domain Events lose when it moves", () => {
    const move = [unlink("transfer", "account"), link("transfer", "archive")];
    expect(applyWithNotes(PAYMENTS, move).notes.filter((n) => n.kind === "tiesLost")).toEqual([
        { kind: "tiesLost", element: "Transfer Money", to: ["Payments", "Withdraw", "Deposit"] },
    ]);
    // A Domain Event stands alone if its Command stays.
    const event = [
        { op: "remove_link", from: "account", to: "withdrawn" } as Change,
        link("post", "withdrawn", "send"),
    ];
    expect(applyWithNotes(PAYMENTS, event).notes.filter((n) => n.kind === "tiesLost")).toEqual([
        { kind: "tiesLost", element: "Money Withdrawn", to: ["Withdraw"] },
    ]);
    // Nothing is lost if the operations move too, or if the Statement itself took them away.
    const others: Change[] = [
        { op: "move_ddd_element", id: "account", belongsTo: "archive" },
        { op: "remove_ddd_element", id: "payments" },
    ];
    expect(applyWithNotes(PAYMENTS, [...others, ...move]).notes.filter((n) => n.kind === "tiesLost")).toEqual([]);
});

describe("the Application Services of a Component", () => {
    test("share the Commands: a dictated one has those that a Modeler names, and the computed one the rest", () => {
        expect(services(BANK)).toEqual({ "account/service": ["transfer", "open"] });
        expect(services(PAYMENTS)).toEqual({ "account/service": ["open"], payments: ["transfer"] });
        const all = applyChanges(PAYMENTS, [assign("open", "payments")]);
        expect(services(all)).toEqual({ payments: ["transfer", "open"] });
        expect(services(applyChanges(all, [assign("transfer", null)]))).toEqual({
            "account/service": ["transfer"],
            payments: ["open"],
        });
    });

    test("lose a Command that is removed or moves, and give it back when the service goes", () => {
        const assigned = (...changes: Change[]) => applyChanges(PAYMENTS, changes).ddd?.assignments;
        expect(assigned()).toEqual([{ command: "transfer", service: "payments" }]);
        expect(assigned({ op: "remove_element", id: "transfer" })).toBeUndefined();
        expect(assigned(unlink("transfer", "account"), link("transfer", "archive"))).toBeUndefined();
        expect(assigned({ op: "remove_element", id: "account" })).toBeUndefined();
        // A new Command with the ID of the old one starts anew.
        expect(
            assigned(
                { op: "remove_element", id: "transfer" },
                { op: "add_element", id: "transfer", kind: "command", label: "Transfer Money" },
                link("transfer", "account"),
            ),
        ).toBeUndefined();
        const without = applyChanges(PAYMENTS, [{ op: "remove_ddd_element", id: "payments" }]);
        expect(without).toEqual(TRANSFER);
    });

    test("keep their Commands when both move to another Component in one Statement", () => {
        const moved = applyChanges(PAYMENTS, [
            { op: "move_ddd_element", id: "payments", belongsTo: "archive" },
            unlink("transfer", "account"),
            link("transfer", "archive"),
        ]);
        expect(services(moved, "archive")).toEqual({ payments: ["transfer"] });
        // The service alone leaves the Command where it is.
        const alone = applyChanges(PAYMENTS, [{ op: "move_ddd_element", id: "payments", belongsTo: "archive" }]);
        expect(services(alone)).toEqual({ "account/service": ["transfer", "open"] });
    });

    test("take only a Command of their Component, and only an Application Service takes one", () => {
        const undecided = dddElement("s", "undecided_service", "Limits", "account");
        expect(refusal(BANK, undecided, assign("open", "s"))).toContain("Make it an Application Service first");
        expect(refusal(PAYMENTS, assign("send", "payments"))).toContain('"account" doesn\'t handle');
        expect(refusal(BANK, assign("open", "gone"))).toContain('"gone"');
        expect(refusal(PAYMENTS, assign("view", "payments"))).toContain("only a Command");
        const change: Change = { op: "change_ddd_element", id: "payments", kind: "domain_service", name: "Payments" };
        expect(refusal(PAYMENTS, change)).toContain('Command "transfer"');
        applyChanges(PAYMENTS, [assign("transfer", null), change]);
    });

    test("have each Command of the Component exactly once, whatever is dictated, moved or removed", () => {
        const possible: Change[] = [
            ...["transfer", "open", "close"].flatMap((command) => [
                { op: "add_element", id: command, kind: "command", label: command } as const,
                { op: "remove_element", id: command } as const,
                ...["account", "archive", "post"].flatMap((to) => [link(command, to), unlink(command, to)]),
                ...["s1", "s2", null].map((service) => assign(command, service)),
            ]),
            ...["s1", "s2"].flatMap((id) => [
                dddElement(id, "application_service", id, "account"),
                { op: "remove_ddd_element", id } as const,
                { op: "move_ddd_element", id, belongsTo: "archive" } as const,
                { op: "move_ddd_element", id, belongsTo: "account" } as const,
                { op: "change_ddd_element", id, kind: "domain_service", name: id } as const,
                { op: "change_ddd_element", id, kind: "application_service", name: id } as const,
            ]),
            { op: "remove_element", id: "account" },
        ];
        // The same numbers in every run.
        let seed = 7;
        const random = (below: number) => {
            seed = (seed * 48271) % 2147483647;
            return seed % below;
        };
        let model = PAYMENTS;
        let applied = 0;
        let shared = 0;
        for (let i = 0; i < 3000; i++) {
            // Now and then from the start, because much is gone after a while.
            if (i % 30 === 0) model = PAYMENTS;
            const changes = Array.from({ length: 1 + random(3) }, () => possible[random(possible.length)]!);
            try {
                model = applyChanges(model, changes);
                applied++;
            } catch {
                continue;
            }
            for (const component of model.elements.filter((e) => e.kind === "component")) {
                const handled = model.elements.filter((e) => e.kind === "command" && e.handledBy === component.id);
                const had = Object.values(services(model, component.id));
                expect(had.flat().sort()).toEqual(handled.map((e) => e.id).sort());
                if (had.filter((commands) => commands.length > 0).length > 1) shared++;
            }
        }
        expect(applied).toBeGreaterThan(300);
        expect(shared).toBeGreaterThan(20);
    });
});

describe("what may have what", () => {
    test("services and factories belong to a Component or a Policy", () => {
        expect(insideFrom(FULL, "policy").domain.services).toMatchObject([{ id: "letters" }]);
        expect(refusal(BANK, dddElement("s", "domain_service", "S", "view"))).toContain("only shows data");
        expect(refusal(FULL, { op: "add_field", id: "f", of: "interest", name: "rate" })).toContain("no fields itself");
        const rule: Change = { op: "add_rule", id: "r", of: "interest", text: "Never negative." };
        expect(refusal(FULL, rule)).toContain("name the one of its operations");
    });

    test("a factory creates something of its own Component, and moves with it", () => {
        expect(refusal(BANK, dddElement("f", "factory", "F", "account"))).toContain("what it creates");
        expect(refusal(BANK, dddElement("f", "factory", "F", "archive", "entry"))).toContain('"entry"');
        expect(refusal(BANK, dddElement("s", "domain_service", "S", "account", "entry"))).toContain("only a factory");
        expect(refusal(FULL, { op: "remove_ddd_element", id: "entry" })).toContain("Entry Factory");
        const moved = applyChanges(FULL, [
            { op: "move_ddd_element", id: "opening", belongsTo: "archive" },
            { op: "remove_field", id: "owner-in" },
        ]);
        expect(insideFrom(moved, "archive").domain.factories).toMatchObject([{ creates: "archive/aggregate" }]);
        expect(
            refusal(BANK, operation("o", "opening", "Make"), dddElement("opening", "factory", "F", "account", "entry")),
        ).toContain("is an operation itself");
    });

    test("a service can't become an Entity or a factory, but another sort of service", () => {
        const change = (kind: Kind): Change => ({ op: "change_ddd_element", id: "limits", kind, name: "Limits" });
        expect(refusal(FULL, change("entity"))).toContain("remove it and add a new one");
        const decided = applyChanges(FULL, [change("domain_service")]);
        expect(insideFrom(decided, "account").undecidedServices).toEqual([]);
        expect(insideFrom(decided, "account").domain.services.map((s) => s.id)).toEqual(["interest", "limits"]);
    });

    test("an Entity leaves its Component through no Application Service, and nothing holds a service", () => {
        expect(refusal(PAYMENTS, operation("o", "payments", "Pay"), holding("h", "o", "owner"))).toContain(
            "called from outside",
        );
        applyChanges(PAYMENTS, [operation("o", "payments", "Pay"), holding("h", "o", "entry")]);
        expect(refusal(FULL, operation("o", "letters", "Write"), holding("h", "o", "entry"))).toContain(
            'belongs to "account"',
        );
        expect(refusal(FULL, holding("h", "account", "interest"))).toContain("can't hold the Domain Service");
    });

    test("an operation has inputs and at most one result, and copies fields like everything else", () => {
        expect(refusal(FULL, { ...amount("compute", "result", "second"), name: "days" } as Change)).toContain(
            "at most one result",
        );
        expect(refusal(FULL, amount("rich", "result"))).toContain('no part "result"');
        const copied = applyChanges(FULL, [{ op: "copy_fields", from: "withdraw", to: "rename" }]);
        expect(copied.ddd!.operations!.find((o) => o.id === "rename")!.inputs).toMatchObject([
            { id: "rename.withdraw-amount", name: "amount" },
        ]);
    });

    test("a finder has inputs and Business Rules, but no steps, and no name of a computed operation", () => {
        const step: Change = { op: "add_step", id: "s", of: "rich", text: "Look." };
        expect(refusal(FULL, step)).toContain("only a Business Rule");
        expect(refusal(BANK, finder("f", "account", "find by id"))).toContain("by itself");
        expect(refusal(BANK, finder("f", "account", "store"))).toContain("by itself");
        expect(applyChanges(BANK, [finder("f", "account", "Remove")]).ddd!.operations).toHaveLength(1);
        expect(refusal(BANK, finder("f", "entry", "Find Entries"))).toContain("needs the ID of a Component");
        expect(refusal(BANK, operation("o", "account", "List", { returnsList: true }))).toContain("only a finder");
    });

    test("a Component that keeps no data has no operations of an aggregate, finders or factories for it", () => {
        const none: Change = { op: "set_keeps_data", id: "archive", keepsData: false };
        expect(refusal(BANK, none, operation("o", "archive", "Sort"))).toContain('the operation "Sort"');
        expect(refusal(BANK, none, finder("f", "archive", "Find Old"))).toContain('the finder "Find Old"');
        expect(refusal(BANK, none, dddElement("f", "factory", "F", "archive", "archive"))).toContain('Factory "F"');
    });

    test("every ID exists once on both Layers", () => {
        expect(refusal(TRANSFER, operation("entry", "account", "X"))).toContain("already exists");
        expect(refusal(TRANSFER, dddElement("withdraw", "entity", "X", "account"))).toContain("already exists");
        const element: Change = { op: "add_element", id: "withdraw", kind: "actor", label: "X" };
        expect(refusal(TRANSFER, element)).toContain("already exists");
        expect(refusal(TRANSFER, operation("a/b", "account", "X"))).toContain("slash");
    });
});

describe("what belongs to an operation", () => {
    test("goes away with it, and with what it belongs to", () => {
        const left = (...changes: Change[]) => {
            const { operations, rules, steps, rejections, fields } = applyChanges(FULL, changes).ddd!;
            return {
                operations: operations?.map((o) => o.id),
                said: [...(rules ?? []), ...(steps ?? [])]
                    .map((x) => x.id)
                    .concat((rejections ?? []).map((r) => r.name)),
                holding: fields?.map((f) => f.field),
            };
        };
        expect(left().said).toEqual(["year", "rich-is", "days", "No Balance"]);
        expect(left({ op: "remove_operation", id: "compute" }).said).toEqual(["rich-is"]);
        expect(left({ op: "remove_ddd_element", id: "interest" })).toMatchObject({ said: ["rich-is"] });
        expect(left({ op: "remove_ddd_element", id: "opening" }).holding).toBeUndefined();
        expect(applyChanges(FULL, [{ op: "remove_element", id: "account" }]).ddd).toEqual({
            elements: [{ id: "letters", kind: "domain_service", name: "Letter Texts", belongsTo: "policy" }],
        });
    });

    test("stays when its description changes", () => {
        const model = applyChanges(FULL, [{ op: "change_operation", id: "compute", name: "Compute the Interest" }]);
        const [before, after] = [FULL, model].map((m) => m.ddd!.operations!.find((o) => o.id === "compute")!);
        expect(after).toEqual({ ...before!, name: "Compute the Interest" });
    });
});

describe("the Gaps", () => {
    const gaps = (model: Model, ...elements: string[]) => gapsOf(model).filter((g) => elements.includes(g.element));

    test("are a service whose sort is undecided, and an operation or factory of which nobody said what it takes", () => {
        expect(gaps(FULL, "limits", "rename", "booking", "round", "reopen", "payments", "interest")).toEqual([
            { element: "limits", reason: "sort of service undecided" },
            { element: "booking", reason: "no fields described" },
            { element: "rename", reason: "no fields described" },
        ]);
    });

    test("are inputs and results without a type, also once the Value Object they held is removed", () => {
        const model = applyChanges(BANK, [
            operation("o", "owner", "Check"),
            holding("in", "o", "entry"),
            holding("out", "o", "entry", "result"),
        ]);
        expect(gaps(model, "o")).toEqual([]);
        expect(gaps(applyChanges(model, [{ op: "remove_ddd_element", id: "entry" }]), "o")).toEqual([
            { element: "o", field: "in", reason: "type undecided" },
            { element: "o", field: "out", reason: "type undecided" },
        ]);
    });

    test("are no Entity or Value Object without operations, and no finder without inputs", () => {
        const model = applyChanges(BANK, [finder("f", "account", "Find Old Accounts")]);
        expect(gaps(model, "f")).toEqual([]);
        expect(gaps(BANK, "entry", "owner").map((g) => g.reason)).toEqual([
            "no fields described",
            "no fields described",
        ]);
    });
});

describe("the inside of a Component", () => {
    const puml = inside(FULL, "account");

    test("has a solid border around everything dictated, and a dashed one around what is computed", () => {
        const look = (name: string) => puml.match(new RegExp(`class "${name}" as (\\S+) <<(.+)>> (\\S+)`))!.slice(1);
        expect(look("Account Service")).toEqual(["service", "Application Service", "#FFF6CC;line.dashed"]);
        expect(look("Payments")).toEqual(["d3", "Application Service", "#FFF6CC"]);
        expect(look("Limits")).toEqual(["d4", "Service", "#FFFFFF"]);
        expect(look("Interest")).toEqual(["d5", "Domain Service", "#FFFFFF"]);
        expect(look("Account Factory")).toEqual(["d6", "Factory", "#FFFFFF"]);
        expect(look("Account")).toEqual(["aggregate", "Aggregate", "#FFE066"]);
        expect(look("Account Repository")).toEqual(["repository", "Repository", "#EEEEEE"]);
        expect(inside(BANK, "account")).toContain("<<Repository>> #EEEEEE;line.dashed");
    });

    test("says what each operation takes, returns, hands over and calls", () => {
        expect(puml).toContain(`<<Domain Service>> #FFFFFF {
  --
  <b>Compute Interest</b>
      amount: amount of money
  <color:#777777>returns</color>
      amount: amount of money
  § A year has 360 days.
  1. Count the days.
  <color:#777777>rejects with No Balance</color>
  }`);
        expect(puml).toContain(`  <b>Withdraw</b>
      amount: amount of money
  <color:#777777>hands over Money Withdrawn</color>
  <color:#777777>steps not described</color>`);
        expect(puml).toContain(`  <b>Transfer Money</b>
  <color:#777777>calls Withdraw, Deposit</color>`);
        expect(puml).toContain(`  <b>Find Rich Accounts</b>
      amount: amount of money
  <color:#777777>returns</color>
      Account: list of Account
  § The balance is at least the amount.
  }`);
        expect(puml).toContain("<color:#B00020>sort of service undecided</color>");
        expect(puml).toContain("<b>Rename</b>\n  <color:#B00020>no fields described</color>");
        expect(puml).toContain("<b>Reopen</b>\n  <color:#777777>takes nothing</color>");
    });

    test("leads each Command to the service that has it, and each factory to what it creates", () => {
        for (const arrow of [
            "e2 --> d3",
            "e1 --> service",
            "service ..> aggregate",
            "d3 ..> aggregate",
            "d6 ..> aggregate",
            "d7 ..> d2",
        ]) {
            expect(`${puml}\n`).toContain(`\n${arrow}\n`);
        }
        const all = inside(applyChanges(PAYMENTS, [assign("open", "payments")]), "account");
        expect(all).not.toContain("as service");
        expect(all).not.toMatch(/^service|service$/m);
    });

    test("of a Policy has its services too", () => {
        expect(inside(FULL, "policy")).toContain('class "Letter Texts" as d1 <<Domain Service>>');
    });

    test("outlines the box that changed", () => {
        const outline = (model: Model, ...changes: Change[]) => {
            const s = submit({ ...emptyState(), model }, { id: "s", text: "x", modeler: "Ann" });
            const after = applyChanges(model, changes);
            return outlineOf(complete(startProcessing(s, "s"), "s", after, "ok"), "inside/account").aliases;
        };
        expect(outline(FULL, amount("rename"))).toEqual(["d1"]);
        expect(outline(FULL, amount("booking"))).toEqual(["d7"]);
        expect(outline(FULL, { op: "remove_rule", id: "rich-is" })).toEqual(["repository"]);
        expect(outline(FULL, { op: "remove_step", id: "days" })).toEqual(["d5"]);
        expect(outline(PAYMENTS, assign("open", "payments"))).toEqual(["module", "d3"]);
        expect(
            outline(TRANSFER, { op: "change_operation", id: "deposit", name: "Pay In", commands: ["transfer"] }),
        ).toEqual(["service", "aggregate"]);
    });
});

describe("the Blueprint", () => {
    const { application, domain, undecidedServices } = blueprintComponent(FULL, "account");
    const amountField = { name: "amount", type: "amount of money" };
    const notDescribed = [{ mark: "steps not described" as const }];

    test("has the dictated services with their operations, without 'from'", () => {
        expect(application.applicationServices).toEqual([
            {
                id: "m7/account/service",
                from: "m7/account",
                name: "Account Service",
                operations: [
                    {
                        id: "m7/open/operation",
                        from: "m7/open",
                        name: "Open Account",
                        input: "m7/open",
                        calls: ["m7/account/aggregate/open"],
                        publishes: [],
                    },
                ],
            },
            {
                id: "m7/payments",
                name: "Payments",
                operations: [
                    {
                        id: "m7/transfer/operation",
                        from: "m7/transfer",
                        name: "Transfer Money",
                        input: "m7/transfer",
                        calls: ["m7/withdraw", "m7/deposit"],
                        // A Policy reacts to it; nothing uses "Money Deposited".
                        publishes: ["m7/withdrawn"],
                        marks: notDescribed,
                    },
                    { id: "m7/reopen", name: "Reopen", inputs: [], marks: notDescribed },
                ],
            },
        ]);
        expect(domain.domainServices).toEqual([
            {
                id: "m7/interest",
                name: "Interest",
                operations: [
                    {
                        id: "m7/compute",
                        name: "Compute Interest",
                        inputs: [amountField],
                        result: amountField,
                        rules: [{ rule: "A year has 360 days." }],
                        steps: ["Count the days."],
                        rejections: ["No Balance"],
                    },
                ],
            },
        ]);
        expect(undecidedServices).toEqual([
            {
                id: "m7/limits",
                name: "Limits",
                marks: [{ mark: "gap", reason: "sort of service undecided" }],
                operations: [],
            },
        ]);
    });

    test("has the operations of the aggregate, its Entities and Value Objects, the factories and the finders", () => {
        expect(domain.aggregate!.operations.map((o) => o.id)).toEqual([
            "m7/account/aggregate/open",
            "m7/withdraw",
            "m7/deposit",
        ]);
        expect(domain.aggregate!.operations[1]).toEqual({
            id: "m7/withdraw",
            name: "Withdraw",
            inputs: [amountField],
            handsOver: ["m7/withdrawn"],
            marks: notDescribed,
        });
        // It never changes, so it returns a new one, although nobody said so.
        expect(domain.valueObjects[0]!.operations).toEqual([
            {
                id: "m7/round",
                name: "Round",
                inputs: [],
                result: { name: "Entry", holds: "m7/entry" },
                marks: notDescribed,
            },
        ]);
        expect(domain.entities[0]!.operations).toEqual([
            {
                id: "m7/rename",
                name: "Rename",
                marks: [{ mark: "gap", reason: "no fields described" }, ...notDescribed],
            },
        ]);
        expect(domain.factories).toMatchObject([
            { id: "m7/opening", creates: "m7/account/aggregate", inputs: [{ holds: "m7/owner" }] },
            { id: "m7/booking", creates: "m7/entry" },
        ]);
        expect(domain.repository!.finders).toEqual([
            {
                id: "m7/rich",
                name: "Find Rich Accounts",
                inputs: [amountField],
                result: { name: "Account", holds: "m7/account/aggregate", list: true },
                rules: [{ rule: "The balance is at least the amount." }],
            },
        ]);
    });

    test("has what is dictated on a Command at the Application Service once its computed operation is replaced", () => {
        const step: Change = {
            op: "add_step",
            id: "both",
            of: "transfer",
            text: "Withdraw from one, deposit to the other.",
        };
        const operations = (model: Model) =>
            blueprintComponent(applyChanges(model, [step]), "account").application.applicationServices.flatMap(
                (s) => s.operations,
            );
        const transfer = (model: Model) => operations(model).find((o) => o.id === "m7/transfer/operation")!;
        expect(transfer(BANK)).not.toHaveProperty("steps");
        expect(transfer(TRANSFER).steps).toEqual(["Withdraw from one, deposit to the other."]);
        expect(transfer(TRANSFER)).not.toHaveProperty("marks");
    });

    test("keeps to its schema, which describes every new property", () => {
        const schema = JSON.parse(JSON.stringify(SCHEMA), (_key, node) =>
            node?.type === "object" ? { ...node, additionalProperties: false } : node,
        );
        const validate = new Ajv2020({ allErrors: true }).compile(schema);
        validate(
            JSON.parse(
                JSON.stringify(
                    blueprintOf({ chosen: [{ number: 7, boundedContext: DEFAULT_CONTEXT, model: FULL }], outside: [] }),
                ),
            ),
        );
        expect(validate.errors).toBeNull();
    });
});
