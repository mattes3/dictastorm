// The Room dialog's script, served as is on the Wall page and the Model page: no framework, no
// build step (ARCHITECTURE.md, Frontend). The dialog's forms are htmx; this only opens the dialog,
// puts the cursor into the API Key's field when the No API Key badge opened it, and copies the
// invite link and the read-only link.

/** Whether the body htmx brings next should get the cursor in the API Key's field. */
let toApiKey = false;

// The Room's name, Room… on the Wall page, and the No API Key badge open the dialog. htmx fetches
// its body fresh.
document.addEventListener("click", (event) => {
    if (!event.target.closest?.("[data-open-room]")) return;
    toApiKey = Boolean(event.target.closest("[data-open-api-key]"));
    document.getElementById("room-dialog")?.showModal();
});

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
