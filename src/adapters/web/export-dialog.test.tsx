import { describe, expect, test } from "bun:test";
import type { ExportOptions } from "../../application/blueprint-service";
import { ExportDialog, ExportDialogBody } from "./export-dialog";

const BASE = "/app/rooms/AbCdEfGhIjKlMnOpQr-_09/models/7";
const model = { ticked: false, refersTo: [], referredToBy: [] };
const OPTIONS: ExportOptions = {
    models: [
        { ...model, number: 7, name: "Order", ticked: true },
        { ...model, number: 9, name: "Delivery", refersTo: ["Order"] },
        { ...model, number: 4, name: "Menu <b>", ticked: true, referredToBy: ["Order"] },
    ],
    archetypes: ["web application"],
    strict: false,
    takenOff: [],
    undecided: [
        {
            number: 7,
            name: "Order",
            places: [
                { kind: "gap", where: "Command “Place Order”, field “extras”", reason: "type undecided" },
                { kind: "gap", where: "Command “Place Order”", reason: "not assigned to a Component" },
                { kind: "hotSpot", where: "Command “Place Order”", text: "Who pays?" },
            ],
        },
    ],
};
const body = (options: Partial<ExportOptions> = {}) =>
    (<ExportDialogBody base={BASE} options={{ ...OPTIONS, ...options }} />).toString();
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

describe("the Export dialog", () => {
    test("lists the Models, ticks the chosen ones, and says how the others are related to them", () => {
        const html = body();
        expect(text(html)).toContain("Order Delivery refers to Order Menu &lt;b&gt; referred to by Order");
        expect(html.match(/name="model" value="\d+" checked/g)).toHaveLength(2);
        // A change fetches the dialog's body for the new choice.
        expect(html).toContain(`hx-get="${BASE}/export" hx-trigger="change"`);
    });

    test("counts and lists the Gaps and Hot Spots", () => {
        const shown = text(body());
        expect(shown).toContain("2 Gaps · 1 Hot Spot");
        expect(shown).toContain("Command “Place Order”, field “extras”: type undecided");
        expect(shown).toContain("Hot Spot at Command “Place Order”: Who pays?");
        expect(text(body({ undecided: [] }))).toContain("No Gaps and no Hot Spots");
    });

    test("offers Download and Copy for what is ticked", () => {
        const html = body();
        expect(html).toContain(
            `<a href="${BASE}/blueprint?model=4&amp;model=7&amp;archetype=web%20application" download`,
        );
        expect(html).toContain(
            `data-copy-blueprint="${BASE}/blueprint?model=4&amp;model=7&amp;archetype=web%20application&amp;inline"`,
        );
        expect(body({ strict: true, undecided: [] })).toContain("&amp;archetype=web%20application&amp;strict=on");
    });

    test("says which ticked Models were taken off meanwhile, so they are no longer ticked", () => {
        expect(text(body())).not.toContain("taken off");
        expect(text(body({ takenOff: ["Delivery"] }))).toContain(
            "“Delivery” was taken off its Wall meanwhile, so it is no longer ticked.",
        );
        expect(text(body({ takenOff: ["Delivery", "Menu"] }))).toContain(
            "“Delivery”, “Menu” were taken off their Walls meanwhile, so they are no longer ticked.",
        );
    });

    test("lets the page script fetch the file, so that a refusal is said in the dialog", () => {
        expect(body()).toMatch(/<a href="[^"]*" download="" data-blueprint-file="true">/);
        const dialog = (<ExportDialog />).toString();
        expect(dialog).toMatch(/<p id="export-failed" class="stopped" role="alert" hidden="">[^<]+<\/p>/);
    });

    test("has a checkbox per archetype, and both can be ticked", () => {
        const ticked = (html: string) =>
            [...html.matchAll(/name="archetype" value="([^"]*)"( checked)?/g)].map((m) => [m[1], m[2] !== undefined]);
        expect(ticked(body())).toEqual([
            ["web application", true],
            ["CLI", false],
        ]);
        const both = body({ archetypes: ["CLI", "web application"] });
        expect(ticked(both)).toEqual([
            ["web application", true],
            ["CLI", true],
        ]);
        expect(both).toContain("model=7&amp;archetype=web%20application&amp;archetype=CLI&amp;inline");
    });

    test("offers neither while something stops a strict Blueprint, or nothing is ticked", () => {
        const stopped = body({ strict: true });
        expect(text(stopped)).toContain("These Gaps and Hot Spots stopped it: 2 Gaps · 1 Hot Spot");
        const empty = body({ models: OPTIONS.models.map((m) => ({ ...m, ticked: false })), undecided: [] });
        expect(text(empty)).toContain("Tick at least one Model.");
        const withoutArchetype = body({ archetypes: [] });
        expect(text(withoutArchetype)).toContain("Tick at least one archetype.");
        for (const html of [stopped, empty, withoutArchetype]) {
            expect(html).not.toContain("/blueprint");
            expect(html.match(/<button type="button" disabled/g)).toHaveLength(2);
        }
    });
});
