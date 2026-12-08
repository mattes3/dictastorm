import { describe, expect, test } from "bun:test";
import SCRIPT from "./room.client.js" with { type: "text" };

/** A control on the page, as far as the script looks at it. */
interface Control {
    dataset: Record<string, string>;
    textContent: string;
    classList: Set<string>;
    matches: (selector: string) => boolean;
}

/**
 * A page in a browser that runs the Room dialog's script, at `href`: a Modeler clicks the Room's
 * name or Copy invite link, and the browser opens the dialog or writes to the clipboard.
 */
function aPage(href = "https://dictastorm.example/rooms/AbCdEfGhIjKlMnOpQr-_09/walls/1") {
    const dialog = { open: false, showModal: () => (dialog.open = true) };
    const copied: string[] = [];
    const document = new EventTarget() as EventTarget & { getElementById: (id: string) => unknown };
    document.getElementById = (id) => (id === "room-dialog" ? dialog : null);
    const navigator = { clipboard: { writeText: async (text: string) => void copied.push(text) } };
    const location = { href };
    new Function("document", "navigator", "location", "setTimeout", SCRIPT)(document, navigator, location, () => 0);

    const control = (dataset: Record<string, string>): Control => {
        const it: Control = {
            dataset,
            textContent: "Copy invite link",
            classList: new Set(),
            matches: (selector) =>
                (selector === "[data-open-room]" && "openRoom" in dataset) ||
                (selector === "[data-copy-invite]" && "copyInvite" in dataset),
        };
        return it;
    };
    const click = (target: Control) => {
        const event = new Event("click");
        Object.defineProperty(event, "target", {
            value: { closest: (selector: string) => (target.matches(selector) ? target : null) },
        });
        document.dispatchEvent(event);
    };
    return { dialog, copied, control, click };
}

describe("the Room dialog's script", () => {
    test("opens the dialog when the Room's name or Room… is clicked", () => {
        const page = aPage();
        page.click(page.control({ openRoom: "true" }));
        expect(page.dialog.open).toBe(true);
    });

    test("copies the Room's link as an absolute URL, and says so on the button", async () => {
        const page = aPage();
        const button = page.control({ copyInvite: "/rooms/AbCdEfGhIjKlMnOpQr-_09" });
        page.click(button);
        await Promise.resolve();
        await Promise.resolve();
        expect(page.copied).toEqual(["https://dictastorm.example/rooms/AbCdEfGhIjKlMnOpQr-_09"]);
        expect(button.textContent).toBe("Copied");
    });

    test("leaves other clicks alone", () => {
        const page = aPage();
        page.click(page.control({}));
        expect(page.dialog.open).toBe(false);
        expect(page.copied).toEqual([]);
    });
});
