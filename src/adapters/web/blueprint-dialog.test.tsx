import { describe, expect, test } from "bun:test";
import type { ExportOptions } from "../../application/blueprint-service";
import { BlueprintDialog, BlueprintDialogBody } from "./blueprint-dialog";

const BASE = "/app/rooms/AbCdEfGhIjKlMnOpQr-_09/models/7";
const context = { ticked: false, refersTo: [], referredToBy: [] };
const OPTIONS: ExportOptions = {
    boundedContexts: [
        { ...context, number: 7, name: "Ordering", ticked: true, models: ["Order", "Cancel"] },
        { ...context, number: 9, name: "Delivery", models: ["Courier"], refersTo: ["Ordering"] },
        { ...context, number: 4, name: "Kitchen <b>", ticked: true, models: ["Menu <i>"], referredToBy: ["Ordering"] },
    ],
    archetypes: ["web application"],
    strict: false,
    withoutModels: [],
    alsoContains: [],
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
    (<BlueprintDialogBody base={BASE} options={{ ...OPTIONS, ...options }} />).toString();
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

describe("the Blueprint dialog", () => {
    test("lists the Bounded Contexts with their Models, ticks the chosen ones, and says how the others are related to them", () => {
        const html = body();
        expect(text(html)).toContain(
            "Ordering Order Cancel Delivery refers to Ordering Courier Kitchen &lt;b&gt; referred to by Ordering Menu &lt;i&gt;",
        );
        expect(html.match(/name="context" value="\d+" checked/g)).toHaveLength(2);
        // Only a whole Bounded Context can be ticked.
        expect(html.match(/type="checkbox" id="blueprint-context-/g)).toHaveLength(3);
        expect(html).not.toContain('name="model"');
        // A change fetches the dialog's body for the new choice.
        expect(html).toContain(`hx-get="${BASE}/export" hx-trigger="change"`);
    });

    test("says which Models it also contains, because a Component is described there", () => {
        const html = body({
            alsoContains: [
                { model: "Stock", components: ["Stock Item"] },
                { model: "Shelves", components: ["Shelf", "Rack"] },
            ],
        });
        expect(text(html)).toContain("also contains Stock (taken off), because Stock Item is described there");
        expect(text(html)).toContain("because Shelf and Rack are described there");
        expect(text(body())).not.toContain("also contains");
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
            `<a href="${BASE}/blueprint?context=4&amp;context=7&amp;archetype=web%20application" download`,
        );
        expect(html).toContain(
            `data-copy-blueprint="${BASE}/blueprint?context=4&amp;context=7&amp;archetype=web%20application&amp;inline"`,
        );
        expect(body({ strict: true, undecided: [] })).toContain("&amp;archetype=web%20application&amp;strict=on");
    });

    test("says which ticked Bounded Contexts have no Model on a Wall any more", () => {
        expect(text(body())).not.toContain("no longer ticked");
        expect(text(body({ withoutModels: ["Delivery"] }))).toContain(
            "“Delivery” has no Model on a Wall any more, so it is no longer ticked.",
        );
        expect(text(body({ withoutModels: ["Delivery", "Kitchen"] }))).toContain(
            "“Delivery”, “Kitchen” have no Model on a Wall any more, so they are no longer ticked.",
        );
    });

    test("lets the page script fetch the file, so that a refusal is said in the dialog", () => {
        expect(body()).toMatch(/<a href="[^"]*" download="" data-blueprint-file="true">/);
        const dialog = (<BlueprintDialog />).toString();
        expect(dialog).toMatch(/<p class="stopped" role="alert" hidden="">[^<]+<\/p>/);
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
        expect(both).toContain("context=7&amp;archetype=web%20application&amp;archetype=CLI&amp;inline");
    });

    test("offers neither while something stops a strict Blueprint, or nothing is ticked", () => {
        const stopped = body({ strict: true });
        expect(text(stopped)).toContain("These Gaps and Hot Spots stopped it: 2 Gaps · 1 Hot Spot");
        const empty = body({
            boundedContexts: OPTIONS.boundedContexts.map((b) => ({ ...b, ticked: false })),
            undecided: [],
        });
        expect(text(empty)).toContain("Tick at least one Bounded Context.");
        const withoutArchetype = body({ archetypes: [] });
        expect(text(withoutArchetype)).toContain("Tick at least one archetype.");
        for (const html of [stopped, empty, withoutArchetype]) {
            expect(html).not.toContain("/blueprint");
            expect(html.match(/<button type="button" disabled/g)).toHaveLength(2);
        }
    });
});
