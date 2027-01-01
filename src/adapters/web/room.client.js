// The Room dialog's script, served as is on the Wall page and the Model page: no framework, no
// build step (ARCHITECTURE.md, Frontend). The dialog's forms are htmx; this only opens the dialog,
// switches its tabs, puts the cursor into the API Key's field when the No API Key badge opened it, and copies
// the invite link and the read-only link.

/** Whether the body htmx brings next should get the cursor in the API Key's field. */
let toApiKey = false;

// The Room's name, Room… on the Wall page, and the No API Key badge open the dialog. htmx fetches
// its body fresh.
document.addEventListener("click", (event) => {
    if (!event.target.closest?.("[data-open-room]")) return;
    toApiKey = Boolean(event.target.closest("[data-open-api-key]"));
    document.getElementById("room-dialog")?.showModal();
});

// A tab shows its panel and hides the other one. The server says which tab is open in a body it sends.
document.addEventListener("click", (event) => {
    const tab = event.target.closest?.('#room-dialog [role="tab"]');
    if (tab) openTab(tab);
});

// The arrow keys go from one tab to the other, as in every list of tabs, and open it.
document.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const tab = event.target.closest?.('#room-dialog [role="tab"]');
    const other = tab && tabs().find((it) => it !== tab && !it.disabled);
    if (!other) return;
    event.preventDefault();
    openTab(other);
    other.focus();
});

const tabs = () => [...document.querySelectorAll('#room-dialog [role="tab"]')];

function openTab(opened) {
    for (const tab of tabs()) {
        const isOpen = tab === opened;
        tab.setAttribute("aria-selected", String(isOpen));
        tab.tabIndex = isOpen ? 0 : -1;
        document.getElementById(tab.getAttribute("aria-controls")).hidden = !isOpen;
    }
}

// Copy invite link and Copy read-only link put the link on the clipboard, as an absolute URL, and say so
// for a moment on the button.
document.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-copy-link]");
    if (!button) return;
    const link = new URL(button.dataset.copyLink, location.href).href;
    navigator.clipboard.writeText(link).then(
        () => showCopied(button, "Copied"),
        () => showCopied(button, "Copy failed"),
    );
});

function showCopied(button, message) {
    // A second click comes while the button still says "Copied".
    button.dataset.label ??= button.textContent;
    button.textContent = message;
    button.classList.add("copied");
    setTimeout(() => {
        button.textContent = button.dataset.label;
        button.classList.remove("copied");
    }, 1500);
}

// The badge's dialog body comes with the API Key section in view and the cursor in its field. A
// refused name or API Key comes back in a new dialog body: the cursor goes into its field, so that
// the Modeler can correct it.
document.addEventListener("htmx:after:swap", () => {
    const dialog = document.getElementById("room-dialog");
    if (!dialog?.open) return;
    if (toApiKey) {
        toApiKey = false;
        const field = document.getElementById("room-dialog-api-key");
        field?.scrollIntoView({ block: "nearest" });
        field?.focus();
        return;
    }
    dialog.querySelector('[aria-invalid="true"]')?.focus();
});
