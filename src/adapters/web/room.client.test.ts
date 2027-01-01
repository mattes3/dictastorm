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
function aPage(href = "https://dictastorm.example/app/rooms/AbCdEfGhIjKlMnOpQr-_09/walls/1") {
    const dialog = { open: false, showModal: () => (dialog.open = true), querySelector: () => null };
    /** The field an API Key is pasted into, in the dialog's body as it is now. */
    const apiKeyField = { focused: 0, focus: () => apiKeyField.focused++, scrollIntoView: () => {} };
    const copied: string[] = [];
    const document = new EventTarget() as EventTarget & { getElementById: (id: string) => unknown };
    document.getElementById = (id) =>
        id === "room-dialog" ? dialog : id === "room-dialog-api-key" ? apiKeyField : null;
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
                (selector === "[data-open-api-key]" && "openApiKey" in dataset) ||
                (selector === "[data-copy-link]" && "copyLink" in dataset),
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
    /** htmx swapped the dialog's body fresh. */
    const swapped = () => document.dispatchEvent(new Event("htmx:after:swap"));
    return { dialog, apiKeyField, copied, control, click, swapped };
}

describe("the Room dialog's script", () => {
    test("opens the dialog when the Room's name or Room… is clicked", () => {
        const page = aPage();
        page.click(page.control({ openRoom: "true" }));
        expect(page.dialog.open).toBe(true);
    });

    test("copies the invite link as an absolute URL, and says so on the button", async () => {
        const page = aPage();
        const button = page.control({ copyLink: "/app/invite/SeCrEtSeCrEtSeCrEt-_09" });
        page.click(button);
        await Promise.resolve();
        await Promise.resolve();
        expect(page.copied).toEqual(["https://dictastorm.example/app/invite/SeCrEtSeCrEtSeCrEt-_09"]);
        expect(button.textContent).toBe("Copied");
    });

    test("opens the dialog at the API Key when the No API Key badge is clicked, with the cursor in its field", () => {
        const page = aPage();
        page.click(page.control({ openRoom: "true", openApiKey: "true" }));
        expect(page.dialog.open).toBe(true);
        page.swapped();
        expect(page.apiKeyField.focused).toBe(1);
        // Only once: a later swap, such as after Rename, leaves the cursor where it is.
        page.swapped();
        expect(page.apiKeyField.focused).toBe(1);
    });

    test("opened by the Room's name, leaves the cursor alone", () => {
        const page = aPage();
        page.click(page.control({ openRoom: "true" }));
        page.swapped();
        expect(page.apiKeyField.focused).toBe(0);
    });

    test("leaves other clicks alone", () => {
        const page = aPage();
        page.click(page.control({}));
        expect(page.dialog.open).toBe(false);
        expect(page.copied).toEqual([]);
    });
});

/** A tab of the dialog and its panel, as far as the script looks at them. */
interface Tab {
    selected: string;
    tabIndex: number;
    disabled: boolean;
    focused: boolean;
    panel: { hidden: boolean };
}

/** The dialog with its two tabs, the first one open, in a browser that runs the script. */
function twoTabs({ isSecondDisabled = false } = {}) {
    const tab = (id: string, isOpen: boolean, disabled = false) => ({
        selected: String(isOpen),
        tabIndex: isOpen ? 0 : -1,
        disabled,
        focused: false,
        panel: { hidden: !isOpen },
        focus() {
            this.focused = true;
        },
        getAttribute: () => id,
        setAttribute(_: string, value: string) {
            this.selected = value;
        },
        closest(selector: string) {
            return selector.endsWith('[role="tab"]') ? this : null;
        },
    });
    const general = tab("general", true);
    const access = tab("access", false, isSecondDisabled);
    const document = Object.assign(new EventTarget(), {
        querySelectorAll: () => [general, access],
        getElementById: (id: string) => (id === "general" ? general.panel : access.panel),
    });
    new Function("document", "navigator", "location", "setTimeout", SCRIPT)(document, {}, {}, () => 0);
    const fire = (type: string, target: unknown, more = {}) => {
        const event = Object.assign(new Event(type, { cancelable: true }), more);
        Object.defineProperty(event, "target", { value: target });
        document.dispatchEvent(event);
    };
    return { general: general as Tab, access: access as Tab, fire };
}

describe("the Room dialog's tabs", () => {
    const isOpen = (tab: Tab) => tab.selected === "true" && tab.tabIndex === 0 && !tab.panel.hidden;
    const isClosed = (tab: Tab) => tab.selected === "false" && tab.tabIndex === -1 && tab.panel.hidden;

    test("show their panel when they are clicked, and hide the other one", () => {
        const { general, access, fire } = twoTabs();
        fire("click", access);
        expect(isOpen(access) && isClosed(general)).toBe(true);
        fire("click", general);
        expect(isOpen(general) && isClosed(access)).toBe(true);
    });

    test("open with the arrow keys, which take the focus along", () => {
        const { general, access, fire } = twoTabs();
        fire("keydown", general, { key: "ArrowRight" });
        expect(isOpen(access) && access.focused).toBe(true);
        fire("keydown", access, { key: "ArrowLeft" });
        expect(isOpen(general) && general.focused).toBe(true);
    });

    test("stay as they are on other keys, or while the other one can't be opened", () => {
        const { general, access, fire } = twoTabs({ isSecondDisabled: true });
        fire("keydown", general, { key: "ArrowRight" });
        fire("keydown", general, { key: "a" });
        expect(isOpen(general) && isClosed(access)).toBe(true);
    });
});
