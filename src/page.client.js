// The page's own script, served as is: no framework, no build step (ARCHITECTURE.md, Frontend).
// It is checked by hand in the browser.

// Every HTMX request sends the diagram key of the diagram shown, so that the server sends the
// diagram back only when it would look different.
document.addEventListener("htmx:config:request", (event) => {
    const key = document.getElementById("picture")?.dataset.diagramKey ?? "";
    event.detail.ctx.request.headers["Diagram-Key"] = key;
});

// Zoom, in the browser only: the diagram is scaled with CSS between Fit and 200%, in steps.
// Fit shrinks it to the diagram area and never enlarges it beyond 100%. The level ("fit" or a
// scale) is kept across diagram updates and in this browser; 100% is the default (SPEC §6.1).
// Registered before the scroll position is restored, so that a new diagram is scaled first.
const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const storedZoom = localStorage.getItem("zoom");
let zoom = storedZoom === "fit" ? "fit" : Number(storedZoom) || 1;

const diagramSvg = () => document.querySelector("#picture > svg");

/** The diagram's size at 100%, measured once, before it is first scaled. */
function naturalSize(svg) {
    if (!svg.dataset.naturalWidth) {
        const { width, height } = svg.getBoundingClientRect();
        svg.dataset.naturalWidth = String(width);
        svg.dataset.naturalHeight = String(height);
    }
    return { width: Number(svg.dataset.naturalWidth), height: Number(svg.dataset.naturalHeight) };
}

/** The scale at which the whole diagram fits into the diagram area, but at most 100%. */
function fitScale(svg) {
    const area = document.getElementById("diagram");
    const { width, height } = naturalSize(svg);
    if (!area || !width || !height) return 1;
    return Math.min(1, area.clientWidth / width, area.clientHeight / height);
}

function applyZoom() {
    const svg = diagramSvg();
    const level = document.getElementById("zoom-level");
    if (!svg) {
        if (level) level.textContent = zoom === "fit" ? "Fit" : `${Math.round(zoom * 100)}%`;
        return;
    }
    const { width, height } = naturalSize(svg);
    const scale = zoom === "fit" ? fitScale(svg) : zoom;
    // Width and height, not a transform, so that the diagram area scrolls over the scaled size.
    svg.style.width = `${width * scale}px`;
    svg.style.height = `${height * scale}px`;
    if (level) level.textContent = `${Math.round(scale * 100)}%`;
}

function setZoom(value) {
    zoom = value;
    localStorage.setItem("zoom", String(value));
    applyZoom();
}

document.addEventListener("htmx:after:swap", applyZoom);
document.addEventListener("DOMContentLoaded", applyZoom);
window.addEventListener("resize", () => zoom === "fit" && applyZoom());

document.addEventListener("click", (event) => {
    const control = event.target.closest?.("[data-zoom]");
    if (control) setZoom(control.dataset.zoom === "fit" ? "fit" : Number(control.dataset.zoom));
});

// Ctrl/⌘ + scroll over the diagram zooms in steps, from Fit up to 200%.
document.addEventListener(
    "wheel",
    (event) => {
        const svg = diagramSvg();
        if (!(event.ctrlKey || event.metaKey) || !svg || !event.target.closest?.("#diagram")) return;
        event.preventDefault();
        const fit = fitScale(svg);
        const current = zoom === "fit" ? fit : zoom;
        const steps = [fit, ...ZOOM_STEPS.filter((s) => s > fit)];
        const next =
            event.deltaY < 0 ? steps.find((s) => s > current + 0.001) : steps.findLast((s) => s < current - 0.001);
        if (next !== undefined) setZoom(next === fit && fit < 1 ? "fit" : next);
    },
    { passive: false },
);

// Copy .puml fetches the open View's .puml from the download route, served inline, and puts it on
// the clipboard. The ClipboardItem takes the pending text, so that Safari still counts the click.
document.addEventListener("click", (event) => {
    const control = event.target.closest?.("[data-copy-puml]");
    if (!control) return;
    const text = fetch(control.dataset.copyPuml).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
    });
    const copied =
        typeof ClipboardItem === "function"
            ? navigator.clipboard.write([
                  new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) }),
              ])
            : text.then((t) => navigator.clipboard.writeText(t));
    copied.then(
        () => showCopied("Copied"),
        () => showCopied("Copy failed"),
    );
});

/** Shows the result on Copy .puml for a moment; polling may have swapped the button bar meanwhile. */
function showCopied(message) {
    const button = document.querySelector("[data-copy-puml]");
    if (!button) return;
    button.textContent = message;
    button.classList.add("copied");
    setTimeout(() => {
        button.textContent = "Copy .puml";
        button.classList.remove("copied");
    }, 1500);
}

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

// The side panel with the Statements. The modeler's choice to collapse or expand it is kept in
// this browser. Without one, the CSS starts it collapsed on a narrow window. The choice lives on
// <html>, so it survives switching Views, which replaces the panel.
const PANEL_CHOICE = "dictastorm.side-panel";
const NARROW = "(max-width: 900px)";

function rememberedPanel() {
    try {
        return localStorage.getItem(PANEL_CHOICE);
    } catch {
        return null;
    }
}

function showPanel() {
    const choice = rememberedPanel();
    const root = document.documentElement;
    root.classList.toggle("panel-open", choice === "open");
    root.classList.toggle("panel-collapsed", choice === "collapsed");
    const open = choice ? choice === "open" : !matchMedia(NARROW).matches;
    document.getElementById("side-panel-toggle")?.setAttribute("aria-expanded", String(open));
}

showPanel();
document.addEventListener("htmx:after:swap", showPanel);
document.addEventListener("click", (event) => {
    const toggle = event.target.closest?.("#side-panel-toggle");
    if (!toggle) return;
    const open = toggle.getAttribute("aria-expanded") !== "true";
    try {
        localStorage.setItem(PANEL_CHOICE, open ? "open" : "collapsed");
    } catch {}
    showPanel();
});
// Without a choice, crossing the breakpoint collapses or expands the panel; keep the button in step.
matchMedia(NARROW).addEventListener("change", showPanel);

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
