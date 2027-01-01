import { describe, expect, test } from "bun:test";
import SCRIPT from "./bounded-contexts.client.js" with { type: "text" };

/** A name with its button and its field, as far as the script looks at them. `refused` is a name that came back. */
function anEditable(name: string, refused?: string) {
    const attributes = new Set(refused === undefined ? [] : ["aria-invalid", "aria-describedby"]);
    const error = { shown: refused !== undefined, remove: () => (error.shown = false) };
    const closed = { hidden: refused !== undefined };
    const field = {
        value: refused ?? name,
        dataset: { name },
        focused: 0,
        selected: 0,
        attributes,
        focus: () => field.focused++,
        select: () => field.selected++,
        removeAttribute: (a: string) => attributes.delete(a),
        closest: (selector: string) => (selector === ".editable" ? editable : null),
    };
    const form = {
        hidden: refused === undefined,
        querySelector: (selector: string) => (selector === "input" ? field : error.shown ? error : null),
    };
    const button = {
        focused: 0,
        focus: () => button.focused++,
        closest: (selector: string): unknown =>
            selector === "[data-open-field]" ? button : selector === ".editable" ? editable : null,
    };
    const parts: Record<string, unknown> = {
        ".closed": closed,
        ":scope > form": form,
        input: field,
        "[data-open-field]": button,
    };
    const editable = { querySelector: (selector: string) => parts[selector] };
    return { editable, closed, form, field, button, error };
}

/** A page in a browser that runs the script. */
function aPage(...editables: ReturnType<typeof anEditable>[]) {
    const document = Object.assign(new EventTarget(), {
        querySelectorAll: () => editables.map((e) => e.editable),
    });
    new Function("document", SCRIPT)(document);
    const fire = (type: string, target: unknown, more = {}) => {
        const event = Object.assign(new Event(type), more);
        Object.defineProperty(event, "target", { value: target });
        document.dispatchEvent(event);
    };
    return {
        click: (target: unknown) => fire("click", target),
        press: (key: string, target: unknown, more = {}) => fire("keydown", target, { key, ...more }),
    };
}

describe("the Bounded Contexts page's script", () => {
    test("opens the field in place of the name, with the cursor in it and the name selected", () => {
        const owners = anEditable("Owners");
        aPage(owners).click(owners.button);
        expect([owners.closed.hidden, owners.form.hidden]).toEqual([true, false]);
        expect([owners.field.focused, owners.field.selected]).toEqual([1, 1]);
    });

    test("closes the field that was open before", () => {
        const [owners, agents] = [anEditable("Owners"), anEditable("Agents")];
        const page = aPage(owners, agents);
        page.click(owners.button);
        owners.field.value = "Typed";
        page.click(agents.button);
        expect([owners.form.hidden, owners.closed.hidden, owners.field.value]).toEqual([true, false, "Owners"]);
        expect(agents.form.hidden).toBe(false);
    });

    test("on Esc closes the field, changes nothing, and puts the focus back on the button", () => {
        const owners = anEditable("Owners");
        const page = aPage(owners);
        page.click(owners.button);
        owners.field.value = "Typed";
        page.press("a", owners.field);
        page.press("Escape", owners.field, { isComposing: true });
        expect(owners.form.hidden).toBe(false);
        page.press("Escape", owners.field);
        expect([owners.form.hidden, owners.closed.hidden, owners.field.value]).toEqual([true, false, "Owners"]);
        expect(owners.button.focused).toBe(1);
    });

    test("on Esc forgets a refused name and why it was refused", () => {
        const owners = anEditable("Owners", "AGENTS");
        aPage(owners).press("Escape", owners.field);
        expect(owners.field.value).toBe("Owners");
        expect([...owners.field.attributes]).toEqual([]);
        expect(owners.error.shown).toBe(false);
    });

    test("leaves Esc alone while no field is open, and other clicks too", () => {
        const owners = anEditable("Owners");
        const page = aPage(owners);
        page.press("Escape", owners.button);
        page.press("Escape", { closest: () => null });
        page.click({ closest: () => null });
        expect([owners.form.hidden, owners.button.focused]).toEqual([true, 0]);
    });
});
