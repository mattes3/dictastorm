import { describe, expect, test } from "bun:test";
import type { ScriptChoices } from "../../domain/script";
import { ScriptDialog, ScriptDialogBody } from "./script-dialog";

const BASE = "/app/rooms/AbCdEfGhIjKlMnOpQr-_09/models/7";
const CHOICES: ScriptChoices = {
    walls: [
        {
            number: 1,
            name: "default",
            models: [
                { number: 9, name: "Menu <i>", ticked: true },
                { number: 7, name: "Order", ticked: true },
            ],
        },
        { number: 2, name: "Ideas", models: [{ number: 8, name: "Model 8", ticked: false }] },
    ],
    takenOff: [],
    leftOut: [],
    hasStatements: true,
};
const body = (choices: Partial<ScriptChoices> = {}) =>
    (<ScriptDialogBody base={BASE} choices={{ ...CHOICES, ...choices }} />).toString();
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");

describe("the Script dialog", () => {
    test("says that the names of the Modelers are in the file, and where it says that there is none", () => {
        const dialog = (<ScriptDialog />).toString();
        expect(text(dialog)).toContain("contains the names of the Modelers");
        expect(dialog).toMatch(/<p class="stopped" role="alert" hidden="">[^<]+<\/p>/);
    });

    test("lists the Models by Wall and ticks the chosen ones; a change fetches the body for the new choice", () => {
        const html = body();
        expect(text(html)).toContain("default Menu &lt;i&gt; Order Ideas Model 8");
        const ticked = [...html.matchAll(/name="model" value="(\d+)"( checked)?/g)].map((m) => [m[1], !!m[2]]);
        expect(ticked).toEqual([
            ["9", true],
            ["7", true],
            ["8", false],
        ]);
        expect(html).toContain(`hx-get="${BASE}/script-dialog" hx-trigger="change"`);
        expect(html).toContain('<input type="hidden" name="chosen"');
    });

    test("offers Download and Copy for what is ticked", () => {
        const html = body();
        expect(html).toContain(`<a href="${BASE}/script?model=7&amp;model=9" download="script.md"`);
        expect(html).toMatch(/<a [^>]*data-export-file[^>]*>Download<\/a><button [^>]*data-copy-export[^>]*>Copy</);
    });

    test("switches both off while there is nothing to read, and says why", () => {
        const html = body({ hasStatements: false });
        expect(html).not.toContain(`${BASE}/script?`);
        expect(html.match(/<button type="button" disabled/g)).toHaveLength(2);
        expect(text(html)).toContain("No ticked Model has a processed Statement.");
        const none = CHOICES.walls.map((w) => ({ ...w, models: w.models.map((m) => ({ ...m, ticked: false })) }));
        expect(text(body({ hasStatements: false, walls: none }))).toContain("Tick at least one Model.");
    });

    test("says how many Statements of which Model are left out", () => {
        const html = text(
            body({
                leftOut: [
                    { model: "Order", statements: 2 },
                    { model: "Menu", statements: 1 },
                ],
            }),
        );
        expect(html).toContain("Left out, because not processed yet: 2 Statements of “Order”, 1 Statement of “Menu”.");
        expect(text(body())).not.toContain("Left out");
    });

    test("says which Models are taken off", () => {
        expect(text(body({ takenOff: ["Order"] }))).toContain("“Order” is taken off its Wall, so it is not ticked.");
        expect(text(body({ takenOff: ["Order", "Menu"] }))).toContain(
            "“Order”, “Menu” are taken off their Walls, so they are not ticked.",
        );
        expect(text(body())).not.toContain("taken off");
    });
});
