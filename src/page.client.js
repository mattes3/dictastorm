// The page's own script, served as is: no framework, no build step (ARCHITECTURE.md, Frontend).
// It is checked by hand in the browser.

// Every HTMX request sends the diagram key of the diagram shown, so that the server sends the
// diagram back only when it would look different.
document.addEventListener("htmx:config:request", (event) => {
    const key = document.getElementById("picture")?.dataset.diagramKey ?? "";
    event.detail.ctx.request.headers["Diagram-Key"] = key;
});

// A new diagram keeps the scroll position of the diagram area. Switching Views replaces the
// whole main area, and with it the diagram area, so the new View starts at its top-left corner.
let scrolled = null;
document.addEventListener("htmx:before:swap", () => {
    const area = document.getElementById("diagram");
    scrolled = area && { area, left: area.scrollLeft, top: area.scrollTop };
});
document.addEventListener("htmx:after:swap", () => {
    if (scrolled?.area.isConnected) scrolled.area.scrollTo(scrolled.left, scrolled.top);
    scrolled = null;
});

// The Elements the last Statement changed are outlined. The diagram area names their aliases when a
// processed Statement brought a new diagram. PlantUML marks each Element's group with
// `data-qualified-name`, inside a box qualified with the box's alias (`box_triggers.e1`), so
// only the last part counts. The outline is CSS only; the SVG's shapes stay as they are.
function outlineChanged() {
    const picture = document.getElementById("picture");
    const aliases = picture?.dataset.outline;
    // While htmx settles the swap, it puts back the groups' own attributes, which would drop the outline.
    if (!aliases || picture.classList.contains("htmx-settling")) return;
    delete picture.dataset.outline;
    const wanted = new Set(aliases.split(" "));
    for (const group of picture.querySelectorAll("g[data-qualified-name]")) {
        if (wanted.has(group.getAttribute("data-qualified-name").split(".").pop())) group.classList.add("outlined");
    }
}
// Watches the page rather than an htmx event, so that it also catches the diagram swapped in out
// of band, and the end of settling, when htmx takes away its class.
new MutationObserver(outlineChanged).observe(document.body, {
    childList: true,
    subtree: true,
    attributeFilter: ["class"],
});
outlineChanged();

// Submitting the next Statement clears the outline.
document.addEventListener(
    "submit",
    (event) => {
        if (!event.target.querySelector?.("#statement")) return;
        for (const group of document.querySelectorAll("#picture .outlined")) group.classList.remove("outlined");
    },
    true,
);

// Closing the key (Esc or the Key button) puts the focus back in the field.
document.addEventListener(
    "toggle",
    (event) => {
        if (event.target.id === "key-all" && event.newState === "closed") document.getElementById("statement")?.focus();
    },
    true,
);

// Keyboard shortcuts, matched on `event.code` so that they work in any keyboard layout and
// dictation language. Ctrl is ⌘ on a Mac, Alt is ⌥. Ctrl/⌘+1 and 2 are left to the browser's tabs.
const isMac = /Mac|iPhone|iPad/.test(navigator.userAgentData?.platform ?? navigator.platform ?? "");
if (isMac) document.documentElement.classList.add("mac");

const field = () => document.getElementById("statement");

/** Runs the control marked with this shortcut, as a click would; a disabled one does nothing. */
function run(name) {
    const control = document.querySelector(`[data-shortcut="${name}"]`);
    if (control && !control.disabled) control.click();
}

document.addEventListener("keydown", (event) => {
    const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const plain = !event.shiftKey && !event.altKey;
    if (mod && plain && event.code === "KeyZ") {
        // With text in the field, Ctrl/⌘+Z keeps undoing the typing.
        if (field()?.value) return;
        event.preventDefault();
        run("undo");
    } else if (mod && plain && event.code === "KeyS") {
        event.preventDefault();
        run("download");
    } else if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        const view = { Digit1: "time", Digit2: "responsibility" }[event.code];
        if (!view) return;
        // Also keeps ⌥1 and ⌥2 from typing a character into the field.
        event.preventDefault();
        run(view);
    } else if (event.code === "Escape") {
        // Closes the key, also when the focus is already back in the field.
        document.getElementById("key-all")?.hidePopover?.();
        field()?.focus();
        return;
    } else {
        return;
    }
    field()?.focus();
});

// After every button and link the focus goes back to the field, so the next dictation lands there.
document.addEventListener("click", (event) => {
    if (event.target.closest?.("button, a")) setTimeout(() => field()?.focus());
});
// Polling swaps the button bar and the tabs every second while a Statement is queued. A keyboard
// user on one of their controls stays on its replacement. When a swap removed the focused control
// and it has none, e.g. Retry, the focus goes to the field.
const SAME_CONTROL = ["data-shortcut", "id", "popovertarget", "hx-post"];
let focusedControl = null;
document.addEventListener("htmx:before:swap", () => {
    const control = document.activeElement;
    const attribute = SAME_CONTROL.find((a) => control?.hasAttribute?.(a));
    focusedControl = attribute && `[${attribute}="${CSS.escape(control.getAttribute(attribute))}"]`;
});
document.addEventListener("htmx:after:swap", () => {
    if (document.activeElement && document.activeElement !== document.body) return;
    const control = focusedControl && document.querySelector(focusedControl);
    (control ?? field())?.focus();
});
