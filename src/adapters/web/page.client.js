// The page's own script, served as is: no framework, no build step (ARCHITECTURE.md, Frontend).
// It is checked by hand in the browser.

// Every HTMX request sends the diagram key of the diagram shown, so that the server sends the
// diagram back only when it would look different, and the Element whose field panel is open, so that
// the server sends the panel as it is now.
document.addEventListener("htmx:config:request", (event) => {
    const key = document.getElementById("picture")?.dataset.diagramKey ?? "";
    const { headers } = event.detail.ctx.request;
    headers["Diagram-Key"] = key;
    const element = openElement();
    // Encoded, because a header holds no umlauts.
    if (element !== undefined) headers["Open-Element"] = encodeURIComponent(element);
});

// Zoom, in the browser only: the diagram is scaled with CSS between Fit and 200%, in steps.
// Fit shrinks it to the diagram area and never enlarges it beyond 100%. The level ("fit" or a
// scale) is kept across diagram updates and in this browser; 100% is the default (SPEC §6.1).
// Registered before the scroll position is restored, so that a new diagram is scaled first.
const ZOOM_STEPS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const ZOOM_CHOICE = "dictastorm.zoom";
const storedZoom = remembered(ZOOM_CHOICE);
let zoom = storedZoom === "fit" ? "fit" : Number(storedZoom) || 1;

// The browser may refuse its storage (private mode, blocked site data); then nothing is kept.
function remembered(key) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function remember(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch {}
}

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
    remember(ZOOM_CHOICE, String(value));
    applyZoom();
}

document.addEventListener("htmx:after:swap", applyZoom);
document.addEventListener("DOMContentLoaded", applyZoom);

// At Fit, the diagram follows the diagram area's size: on a window resize, and also when the side
// panel collapses or expands, which changes the area without resizing the window. Switching Views
// replaces the area, so the observer moves to the new one.
const areaObserver = new ResizeObserver(() => zoom === "fit" && applyZoom());
let observedArea = null;
function observeArea() {
    const area = document.getElementById("diagram");
    if (area === observedArea) return;
    if (observedArea) areaObserver.unobserve(observedArea);
    if (area) areaObserver.observe(area);
    observedArea = area;
}
observeArea();
document.addEventListener("htmx:after:swap", observeArea);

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

/**
 * Fetches from the Room as htmx does. If the Admin closed the Room, the answer asks for the page to load again,
 * which then says so. The promise never settles then, so that no error is shown meanwhile.
 */
async function fetchFromRoom(url) {
    const response = await fetch(url, { headers: { "HX-Request": "true" } });
    if (response.headers.get("HX-Refresh") !== "true") return response;
    location.reload();
    return new Promise(() => {});
}

// Download and Copy in the dialog of an export fetch the file from the same link, Copy with `&inline`. A Model may have been
// taken off, or a Gap may be new, since the dialog was drawn. Then there is no file, and the dialog says so, instead of a
// download that fails.
document.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-export-file], [data-copy-export]");
    if (!button) return;
    event.preventDefault();
    const dialog = dialogOf(event);
    const link = dialog.querySelector("[data-export-file]");
    sayFailed(dialog, false);
    const done = button === link ? download(link) : copy(`${link.href}&inline`, dialog);
    done.catch((error) => showChoiceAgain(dialog, error.reason));
});

// The link follows the choice at once, before the server's answer brings the dialog's body for it, so that nobody gets a
// file of an earlier choice. `chosen` is in the form, so a choice of nothing stays one.
document.addEventListener("change", (event) => {
    if (event.isTrusted) sayFailed(dialogOf(event), false);
    const link = dialogOf(event)?.querySelector("[data-export-file]");
    if (link && event.target.form) link.search = new URLSearchParams(new FormData(event.target.form));
});

// The body of the last time goes away when the dialog opens again, because its choice does too.
document.addEventListener("click", (event) => {
    const opens = event.target.closest?.("[data-open-dialog]");
    if (!opens) return;
    sayFailed(document.getElementById(opens.dataset.openDialog), false);
    document.getElementById(`${opens.dataset.openDialog}-body`)?.replaceChildren();
});

/** The dialog in which the event happened. */
const dialogOf = (event) => event.target.closest?.(DIALOGS);

/**
 * Shows or hides the message of an export's dialog that there is no file; the Room dialog has none. In the PDF dialog, the
 * server's reason stands in its place.
 */
function sayFailed(dialog, failed, reason) {
    const message = dialog?.querySelector(":scope > .stopped[role=alert]");
    if (!message) return;
    if (message.hasAttribute("data-says-why")) {
        message.dataset.otherwise ??= message.textContent;
        message.textContent = reason ?? message.dataset.otherwise;
    }
    message.hidden = !failed;
}

/**
 * Says that there is no file, and fetches the dialog's body again for the same choice, which says what is no longer there
 * and what is undecided. The PlantUML dialog and the PDF dialog have nothing to choose, and polling brings the links of the
 * first.
 */
function showChoiceAgain(dialog, reason) {
    sayFailed(dialog, true, reason);
    document.getElementById(`${dialog?.id}-body`)?.dispatchEvent(new Event("change"));
}

function saveAs(blob, name) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Saves the file at the link, under the name that the answer gives, or else the link. */
async function download(link) {
    const response = await fetchFile(link.href);
    const name = /filename="([^"]*)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
    saveAs(await response.blob(), name ?? link.download);
}

/**
 * Copies the text at the URL, and says on the dialog's Copy whether that worked. The ClipboardItem takes the pending
 * text, so that Safari still counts the click. The promise fails if there is no text at the URL.
 */
function copy(url, dialog) {
    const text = fetchFile(url).then((r) => r.text());
    const copied =
        typeof ClipboardItem === "function"
            ? navigator.clipboard.write([
                  new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) }),
              ])
            : text.then((t) => navigator.clipboard.writeText(t));
    copied.then(
        () => showCopyResult(dialog, "Copied"),
        () => showCopyResult(dialog, "Copy failed"),
    );
    return text;
}

/** The file at the URL. If there is none and the server says why, the error has that as its `reason`. */
async function fetchFile(url) {
    const response = await fetchFromRoom(url);
    if (response.ok) return response;
    const error = new Error(`HTTP ${response.status}`);
    if (response.status === 409) error.reason = await response.text();
    throw error;
}

/**
 * Shows the result on Copy for a moment; a swap may have replaced it meanwhile.
 * room.client.js runs on this page too, so its function names must not be used here.
 */
function showCopyResult(dialog, message) {
    const button = dialog.querySelector("[data-copy-export]");
    if (!button) return;
    button.textContent = message;
    setTimeout(() => {
        button.textContent = "Copy";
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

// Switching Views replaces the Statements and the open field panel; they keep their scroll position.
// Polling only morphs them, so they keep it anyway.
const SCROLLING = ["statements", "field-panel-body"];
let scrollTops = [];
document.addEventListener("htmx:before:swap", () => {
    scrollTops = SCROLLING.map((id) => [id, document.getElementById(id)?.scrollTop]);
});
document.addEventListener("htmx:after:swap", () => {
    for (const [id, top] of scrollTops) {
        const list = document.getElementById(id);
        if (list && top !== undefined) list.scrollTop = top;
    }
    scrollTops = [];
});

// What the last processed Statement changed is outlined in the diagram, and marked in the bar inside an
// Element. #outline names it, for the drawing with its hash only, and comes with every answer, so an
// outline needs no new diagram. PlantUML marks each box's group with `data-qualified-name`, inside a
// package or box qualified with its alias (`box_triggers.e1`), so only the last part counts. The outline
// is CSS only; the SVG's shapes stay as they are.
// A Statement's outline is over once a newer Statement is processed, the Modeler here submits one, or
// the server says so, e.g. after an Undo. It never comes back, whatever polling brings. Statements that
// were done when the page loaded are over from the start.
const aliasOf = (group) => group.getAttribute("data-qualified-name").split(".").pop();
const doneStatements = () =>
    [...document.querySelectorAll("#statements li.done[data-statement-id]")].map((li) => li.dataset.statementId);
const outlineOver = new Set(doneStatements());

function showOutline() {
    const outline = document.getElementById("outline");
    const picture = document.getElementById("picture");
    // While htmx settles the swap, it puts back the groups' own attributes, which would drop the outline.
    if (!outline || !picture || picture.classList.contains("htmx-settling")) return;
    const { statement, over, hash, aliases, insides } = outline.dataset;
    if (statement && over !== undefined) outlineOver.add(statement);
    for (const id of doneStatements().slice(0, -1)) outlineOver.add(id);
    const shows = statement !== undefined && !outlineOver.has(statement);
    const wanted = new Set(shows && hash === picture.dataset.hash ? aliases.split(" ") : []);
    for (const group of picture.querySelectorAll("g[data-qualified-name]")) {
        mark(group, "outlined", wanted.has(aliasOf(group)));
    }
    const changed = new Set(shows ? JSON.parse(insides) : []);
    for (const link of document.querySelectorAll("#inside-bar [data-inside]")) {
        mark(link, "outlined", changed.has(link.dataset.inside));
    }
}
// Watches the page rather than an htmx event, so that it also catches what is swapped in out of band,
// and the end of settling, when htmx takes away its class.
new MutationObserver(showOutline).observe(document.body, {
    childList: true,
    subtree: true,
    attributeFilter: ["class"],
});
showOutline();

// A click on any copy of an Element opens it: a Component, Policy or System has a link in #openers,
// which steps inside it, and any other Element opens the field panel. #openers says which alias opens
// which Element, for the drawing with its hash only: a drawing of an older Model may have another
// Element under that alias.
//
// The field panel shows the fields of one Command, Domain Event or Read Model in place of the
// Statements. The panel itself names the open Element, and only this script opens and closes it.
const fieldPanel = () => document.getElementById("field-panel");
const openElement = () => fieldPanel()?.dataset.element;

/** #openers, while it belongs to the diagram shown. */
function currentOpeners() {
    const openers = document.getElementById("openers");
    const hash = document.getElementById("picture")?.dataset.hash;
    return openers && openers.dataset.hash === hash ? openers : null;
}

/** The Element whose field panel each alias in the diagram shown opens. */
const elementsByAlias = () => JSON.parse(currentOpeners()?.dataset.elements ?? "{}");

/** The link that steps inside the Element with this alias, if it has an inside. */
const linkInside = (alias) => currentOpeners()?.querySelector(`[data-opened-by~="${CSS.escape(alias)}"]`);

function openFieldPanel(element) {
    const panel = fieldPanel();
    if (!panel) return;
    // Another Element's fields start at the top.
    const body = document.getElementById("field-panel-body");
    if (body && element !== openElement()) body.scrollTop = 0;
    panel.dataset.element = element;
    showOpenElement();
    htmx.trigger(panel, "openFieldPanel");
}

function closeFieldPanel() {
    const panel = fieldPanel();
    if (!panel) return;
    delete panel.dataset.element;
    panel.hidden = true;
    panel.replaceChildren();
    showOpenElement();
}

/** Marks what can be opened, and outlines every copy of the open Element. */
function showOpenElement() {
    const picture = document.getElementById("picture");
    // While htmx settles the swap, it puts back the groups' own attributes.
    if (!picture || picture.classList.contains("htmx-settling")) return;
    const elements = elementsByAlias();
    const open = openElement();
    for (const group of picture.querySelectorAll("g[data-qualified-name]")) {
        const element = elements[aliasOf(group)];
        mark(group, "opens", element !== undefined || Boolean(linkInside(aliasOf(group))));
        mark(group, "open", element !== undefined && element === open);
    }
}

/** Changes the class only if needed, because the observers watch for changed classes. */
function mark(group, name, on) {
    if (group.classList.contains(name) !== on) group.classList.toggle(name, on);
}

new MutationObserver(showOpenElement).observe(document.body, {
    childList: true,
    subtree: true,
    attributeFilter: ["class"],
});
showOpenElement();

document.addEventListener("click", (event) => {
    if (event.target.closest?.("#close-field-panel")) {
        closeFieldPanel();
        return;
    }
    // A red text or a "+" stands on the box of its Element, and opens example sentences instead.
    if (event.target.closest?.(`${GAP_LINK}, ${PLUS}`)) return;
    const group = event.target.closest?.("#picture g[data-qualified-name]");
    if (!group) return;
    const inside = linkInside(aliasOf(group));
    const element = elementsByAlias()[aliasOf(group)];
    if (!inside && element === undefined) return;
    if (inside) inside.click();
    else openFieldPanel(element);
    setTimeout(() => field()?.focus());
});

// The example sentences. A click on a red text inside an Element opens a box with those of its Gap: the
// text is a link to `#gap-…`, the ID that the server knows the Gap by. "+ What can I say?" opens the same
// box with what can be said about the open diagram, and a "+" on a box in it, about that box.
// `openSentences` shows any fragment of sentences there.
const GAP_LINK = '#picture a[href^="#gap-"]';
const PLUS = "#picture a.plus";
const sentencesBox = () => document.getElementById("sentences-box");
/** The last box asked for: an answer that comes later than a newer click is dropped. */
let askedFor = 0;

async function openSentences(url, x, y) {
    const asked = ++askedFor;
    const response = await fetchFromRoom(url).catch(() => null);
    const text = response?.ok ? await response.text() : "<p>The example sentences can't be loaded right now.</p>";
    const box = sentencesBox();
    if (!box || asked !== askedFor) return;
    box.innerHTML = text;
    box.showPopover();
    box.style.left = `${Math.max(8, Math.min(x, innerWidth - box.offsetWidth - 8))}px`;
    box.style.top = `${Math.max(8, Math.min(y + 10, innerHeight - box.offsetHeight - 8))}px`;
}

document.addEventListener("click", (event) => {
    const link = event.target.closest?.(GAP_LINK);
    if (!link) return;
    event.preventDefault();
    openSentences(`${sentencesBox().dataset.gaps}/${link.getAttribute("href").slice(1)}`, event.clientX, event.clientY);
});

const whatCanISay = () => document.getElementById("what-can-i-say");

document.addEventListener("click", (event) => {
    if (!event.target.closest?.("#what-can-i-say")) return;
    // The menu and the keyboard click it too, so the box opens below the button, not at the mouse.
    const { right, bottom } = whatCanISay().getBoundingClientRect();
    openSentences(whatCanISay().dataset.offers, right - 400, bottom);
});

document.addEventListener("click", (event) => {
    const plus = event.target.closest?.(PLUS);
    if (!plus) return;
    event.preventDefault();
    const { right, bottom } = plus.getBoundingClientRect();
    openSentences(`${whatCanISay().dataset.offers}&box=${encodeURIComponent(plus.dataset.box)}`, right, bottom);
});

/** Puts a "+" on the corner of each box that #openers names, for the drawing with its hash only. */
function showPluses() {
    const picture = document.getElementById("picture");
    if (!picture) return;
    const boxes = JSON.parse(currentOpeners()?.dataset.boxes ?? "{}");
    for (const group of picture.querySelectorAll("g[data-qualified-name]")) {
        const box = boxes[aliasOf(group)];
        const old = group.querySelector(":scope > a.plus");
        // Changes nothing that is right already, because this runs again after each change.
        if (old?.dataset.box === box) continue;
        old?.remove();
        if (box !== undefined) group.append(plusFor(group, box));
    }
}

function plusFor(group, box) {
    const { x, y, width } = group.getBBox();
    const plus = document.createElementNS("http://www.w3.org/2000/svg", "a");
    plus.setAttribute("class", "plus");
    plus.setAttribute("href", "#what-can-i-say");
    plus.setAttribute("aria-label", "What can I say about this?");
    plus.setAttribute("transform", `translate(${x + width - 2},${y + 2})`);
    plus.dataset.box = box;
    plus.innerHTML = '<circle r="9"/><text y="5">+</text>';
    return plus;
}

new MutationObserver(showPluses).observe(document.body, {
    childList: true,
    subtree: true,
    attributeFilter: ["class", "data-hash", "data-boxes"],
});
showPluses();

// A click on a sentence, wherever it is offered, puts it into the field with its first part to replace
// selected. It is typed in as an edit, so that Ctrl/⌘+Z brings back what was there; a line below the
// field shows that text too. A sentence that nobody changed isn't worth keeping.
let lastSentence = null;

function putIntoField(sentence, from, to) {
    const input = field();
    if (!input) return;
    const before = input.value;
    input.focus();
    input.select();
    if (!document.execCommand("insertText", false, sentence)) input.value = sentence;
    input.setSelectionRange(from, to);
    if (before.trim() && before !== lastSentence && before !== sentence) showReplacedText(before);
    lastSentence = null;
}

/** Shows the text that a sentence took the place of; with null, there is none any more. */
function showReplacedText(text) {
    const line = document.getElementById("replaced-text");
    if (!line) return;
    line.hidden = text === null;
    line.querySelector("q").textContent = text ?? "";
}

document.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-sentence]");
    if (button) {
        const { sentence } = button.dataset;
        const part = button.querySelector("mark");
        let from = 0;
        for (let node = part?.previousSibling; node; node = node.previousSibling) from += node.textContent.length;
        // Closed first, because closing gives the focus back to where it was.
        if (sentencesBox()?.matches(":popover-open")) sentencesBox().hidePopover();
        putIntoField(sentence, part ? from : sentence.length, part ? from + part.textContent.length : sentence.length);
        lastSentence = sentence;
    } else if (event.target.closest?.("[data-put-back]")) {
        const text = document.querySelector("#replaced-text q").textContent;
        showReplacedText(null);
        putIntoField(text, text.length, text.length);
    }
});

// What a Modeler unfolded in the field panel stays unfolded when polling brings the panel again. It is
// unfolded in the answer, before the swap, so that it is never seen folded.
document.addEventListener("htmx:before:swap", (event) => {
    const unfolded = [...document.querySelectorAll("#field-panel details[open]")].map((details) => details.id);
    for (const { fragment } of event.detail.tasks) {
        for (const details of fragment?.querySelectorAll?.("#field-panel details") ?? []) {
            if (unfolded.includes(details.id)) details.open = true;
        }
    }
});

// A response that was on its way while the Modeler opened or closed the panel brings the panel as it
// was before. The page keeps its own then.
document.addEventListener("htmx:before:swap", (event) => {
    for (const { fragment } of event.detail.tasks) {
        const brought = fragment?.querySelector?.("#field-panel");
        if (brought && brought.dataset.element !== openElement()) brought.replaceWith(fieldPanel().cloneNode(true));
    }
});

// The Title saves itself when it loses the focus after a change. Enter only leaves the field. Escape puts back the
// Title that was there when the Modeler came into it, so there is nothing to save. Every other key but the shortcuts
// belongs to the field, also Ctrl/⌘+Z.
const TITLE = "#model-title";
const titleField = () => document.querySelector(`input${TITLE}`);
const isEditingTitle = () => titleField() !== null && document.activeElement === titleField();
let titleBefore = "";

document.addEventListener("focusin", (event) => {
    if (event.target === titleField()) titleBefore = event.target.value;
});

/** Whether this key, pressed in the Title's field, is the field's own. */
function isTitlesKey(event, mod) {
    if (event.target !== titleField()) return false;
    // While an input method composes a word, Enter and Escape are for that word.
    if (event.isComposing) return true;
    if (event.code === "Escape") titleField().value = titleBefore;
    if (event.code === "Escape" || event.key === "Enter") {
        // The browser's own Esc would stop a request that is just on its way.
        event.preventDefault();
        // While the page asks for the Modeler's name, there is no field for Statements that could take the focus.
        titleField().blur();
        field()?.focus();
        return true;
    }
    return mod && event.code === "KeyZ";
}

// An answer never brings the Title while a Modeler is editing it; the next one after that does. The answer to a typed
// Title shows it as it is kept: trimmed, or the old one if it couldn't be saved. Nothing else would, because htmx
// changes the text only when the Title is another one than before.
document.addEventListener("htmx:before:swap", (event) => {
    const { tasks, ctx } = event.detail;
    if (isEditingTitle()) {
        const at = tasks.findIndex(({ target }) => target === titleField());
        if (at >= 0) tasks.splice(at, 1);
    } else if (ctx.sourceElement === titleField() && titleField()) {
        titleField().value = titleField().defaultValue;
    }
});

// Submitting the next Statement clears the outline, and the text that a sentence replaced.
document.addEventListener(
    "submit",
    (event) => {
        if (!event.target.querySelector?.("#statement")) return;
        for (const id of doneStatements()) outlineOver.add(id);
        showOutline();
        showReplacedText(null);
        lastSentence = null;
    },
    true,
);

// The side panel with the Statements. The modeler's choice to collapse or expand it is kept in
// this browser. Without one, the CSS starts it collapsed on a narrow window. The choice lives on
// <html>, so it survives switching Views, which replaces the panel.
const PANEL_CHOICE = "dictastorm.side-panel";
const NARROW = "(max-width: 900px)";

function showPanel() {
    const choice = remembered(PANEL_CHOICE);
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
    remember(PANEL_CHOICE, open ? "open" : "collapsed");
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

/** The Room dialog (room.client.js) and the dialogs of the exports: while one is open, its keys and its focus are its own. */
const DIALOGS = ".dialog";
const inDialog = () => document.querySelector(`${DIALOGS}[open]`) !== null;

document.addEventListener("keydown", (event) => {
    if (inDialog()) return;
    const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    const plain = !event.shiftKey && !event.altKey;
    if (mod && plain && event.code === "KeyK") {
        event.preventDefault();
        if (palette()?.open) palette().close();
        else openPalette();
        return;
    }
    // While the palette is open, the keys belong to it; it closes itself on Esc.
    if (palette()?.open) return;
    if (isTitlesKey(event, mod)) return;
    if (mod && plain && event.code === "KeyZ") {
        // With text in the field, Ctrl/⌘+Z keeps undoing the typing.
        if (field()?.value) return;
        event.preventDefault();
        run("undo");
    } else if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
        const view = { Digit1: "time", Digit2: "responsibility" }[event.code];
        if (!view) return;
        // Also keeps ⌥1 and ⌥2 from typing a character into the field.
        event.preventDefault();
        run(view);
    } else if (event.code === "Escape") {
        // Closes the key or the example sentences, also when the focus is already back in the field, or
        // else the field panel, or else goes back from the inside of an Element.
        const popover = document.querySelector(":popover-open");
        if (popover) popover.hidePopover();
        else if (openElement() !== undefined) {
            // The browser's own Esc would stop a request that is just on its way.
            event.preventDefault();
            closeFieldPanel();
        } else if (document.querySelector('[data-shortcut="back"]')) {
            event.preventDefault();
            run("back");
        }
        field()?.focus();
        return;
    } else {
        return;
    }
    field()?.focus();
});

// After every button and link the focus goes back to the field, so the next dictation lands there.
// The palette's own button opens the palette instead.
// The dialogs keep the focus while they are open, and give it back to the field when they close. So does the
// menu under Export….
document.addEventListener("click", (event) => {
    const opens = event.target.closest?.("[data-open-dialog]");
    if (event.target.closest?.('[data-shortcut="palette"]')) openPalette();
    else if (opens) document.getElementById(opens.dataset.openDialog)?.showModal();
    else if (event.target.closest?.(`${DIALOGS}, [data-open-room], #export-menu, #export-menu-button`)) return;
    else if (event.target.closest?.("button, a, summary")) setTimeout(() => field()?.focus());
});
// On the document, because the browser's Back button replaces the dialogs and the palette.
document.addEventListener("close", (event) => event.target.matches?.(`${DIALOGS}, #palette`) && field()?.focus(), true);

// The menu under Export… opens with the focus on its first entry. The arrow keys, Home and End choose, Enter runs, and
// Esc closes it, as does moving the focus elsewhere. While a dialog is open, the field can't take the focus, so an
// entry's dialog keeps it.
const exportMenu = () => document.getElementById("export-menu");
const exportMenuEntries = () => [...exportMenu().querySelectorAll('[role="menuitem"]:not(:disabled)')];

document.addEventListener(
    "toggle",
    (event) => {
        if (event.target !== exportMenu()) return;
        if (event.newState === "open") exportMenuEntries()[0]?.focus();
        else field()?.focus();
    },
    true,
);
document.addEventListener("keydown", (event) => {
    if (!exportMenu()?.matches(":popover-open")) return;
    const entries = exportMenuEntries();
    const at = entries.indexOf(document.activeElement);
    const next = {
        ArrowDown: at + 1,
        ArrowUp: at < 0 ? -1 : at - 1,
        Home: 0,
        End: -1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    entries.at(next % entries.length)?.focus();
});
document.addEventListener("focusout", (event) => {
    const to = event.relatedTarget;
    // A click on Export… closes the menu itself; closed here before, it would open again.
    if (!to || !event.target.closest?.("#export-menu") || to.closest("#export-menu, #export-menu-button")) return;
    if (exportMenu().matches(":popover-open")) exportMenu().hidePopover();
});

// The menu lists what can be done right now. Its entries come with the button
// bar, so they follow the State, and each names the control it runs: choosing an entry clicks that
// control, which sends the same HTMX request or follows the same link as its button. Typing
// filters the list, the arrow keys choose, Enter runs, and Esc closes. Then the focus goes back to
// the field.
const palette = () => document.getElementById("palette");
const paletteFilter = () => document.getElementById("palette-filter");
let chosen = 0;

/** The entries whose label contains every word typed, in their order. */
function matchingEntries() {
    const words = (paletteFilter()?.value ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    return [...document.querySelectorAll("#palette-entries li")]
        .map((li) => ({ label: li.textContent, runs: li.dataset.runs }))
        .filter(({ label }) => words.every((w) => label.toLowerCase().includes(w)));
}

function showEntries() {
    const list = document.getElementById("palette-list");
    if (!list) return;
    const entries = matchingEntries();
    chosen = Math.max(0, Math.min(chosen, entries.length - 1));
    list.replaceChildren(
        ...entries.map((entry, i) => {
            const option = document.createElement("div");
            option.id = `palette-entry-${i}`;
            option.setAttribute("role", "option");
            option.textContent = entry.label;
            option.dataset.runs = entry.runs;
            option.setAttribute("aria-selected", String(i === chosen));
            return option;
        }),
    );
    const filter = paletteFilter();
    if (entries.length) filter?.setAttribute("aria-activedescendant", `palette-entry-${chosen}`);
    else filter?.removeAttribute("aria-activedescendant");
    list.children[chosen]?.scrollIntoView({ block: "nearest" });
}

function openPalette() {
    const dialog = palette();
    if (!dialog || dialog.open) return;
    paletteFilter().value = "";
    chosen = 0;
    showEntries();
    dialog.showModal();
    paletteFilter().focus();
}

/** Closes the palette and clicks the entry's control, unless it is gone or disabled by now. */
function runEntry(runs) {
    palette()?.close();
    const control = runs && document.querySelector(runs);
    if (control && !control.disabled) control.click();
    field()?.focus();
}

// On the document too, because Back replaces the palette.
document.addEventListener("input", (event) => {
    if (event.target !== paletteFilter()) return;
    chosen = 0;
    showEntries();
});
document.addEventListener("keydown", (event) => {
    if (event.target !== paletteFilter()) return;
    const count = document.getElementById("palette-list")?.children.length ?? 0;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        if (count) chosen = (chosen + (event.key === "ArrowDown" ? 1 : count - 1)) % count;
        showEntries();
    } else if (event.key === "Enter") {
        event.preventDefault();
        runEntry(document.getElementById("palette-list")?.children[chosen]?.dataset.runs);
    }
});
document.addEventListener("click", (event) => {
    const entry = event.target.closest?.('#palette-list [role="option"]');
    if (entry) runEntry(entry.dataset.runs);
    // A click on the backdrop closes it.
    else if (palette() && event.target === palette()) palette().close();
});
// Polling may change the actions while the palette is open, e.g. Undo becomes possible.
document.addEventListener("htmx:after:swap", () => palette()?.open && showEntries());
// Polling morphs the button bar and the tabs, so a control keeps the focus. Switching Views replaces
// them, and a keyboard user stays on the replacement. When a swap removed the focused control
// and it has none, e.g. Retry, the focus goes to the field.
const SAME_CONTROL = ["data-shortcut", "data-open-dialog", "id", "popovertarget", "hx-post", "hx-get"];
let focusedControl = null;
document.addEventListener("htmx:before:swap", () => {
    const control = document.activeElement;
    const attribute = SAME_CONTROL.find((a) => control?.hasAttribute?.(a));
    focusedControl = attribute && `[${attribute}="${CSS.escape(control.getAttribute(attribute))}"]`;
});
document.addEventListener("htmx:after:swap", () => {
    if (inDialog()) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    const control = focusedControl && document.querySelector(focusedControl);
    (control ?? field())?.focus();
});
