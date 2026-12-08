import { describe, expect, test } from "bun:test";
import SCRIPT from "./wall.client.js" with { type: "text" };

/** A "Taken off" list, as the browser shows it: open or closed. */
type List = { open: boolean; matches: (selector: string) => boolean };

/**
 * A Wall in a browser that runs the Wall's script: a Modeler opens or closes the "Taken off"
 * list, and a poll or a click swaps in the Models on the Wall, with a new list, closed.
 */
function aWall() {
    const document = new EventTarget() as EventTarget & { querySelector: (selector: string) => List | null };
    const newList = (): List => ({ open: false, matches: (selector) => selector === ".taken-off" });
    let list: List | null = newList();
    document.querySelector = (selector) => (selector === "#models-on-wall .taken-off" ? list : null);
    new Function("document", SCRIPT)(document);

    /** The browser fires `toggle` on the list; the script hears it while it captures. */
    const fire = (type: string, target: unknown) => {
        const event = new Event(type);
        Object.defineProperty(event, "target", { value: target });
        document.dispatchEvent(event);
    };
    return {
        list: () => list,
        toggle(open: boolean) {
            if (!list) throw new Error("no list to toggle");
            list.open = open;
            fire("toggle", list);
        },
        swap({ withList = true } = {}) {
            list = withList ? newList() : null;
            fire("htmx:after:process", list);
        },
    };
}

describe("the Taken off list", () => {
    test("opened by the Modeler stays open when a poll swaps the Models on the Wall", () => {
        const wall = aWall();
        wall.toggle(true);
        wall.swap();
        expect(wall.list()?.open).toBe(true);
        wall.swap();
        expect(wall.list()?.open).toBe(true);
    });

    test("stays closed when the Modeler never opened it, or closed it again", () => {
        const wall = aWall();
        wall.swap();
        expect(wall.list()?.open).toBe(false);
        wall.toggle(true);
        wall.toggle(false);
        wall.swap();
        expect(wall.list()?.open).toBe(false);
    });

    test("comes back open when it was gone for a while: the Modeler has not closed it", () => {
        const wall = aWall();
        wall.toggle(true);
        wall.swap({ withList: false });
        wall.swap();
        expect(wall.list()?.open).toBe(true);
    });
});
