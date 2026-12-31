// The Room dialog's script, served as is on the Wall page and the Model page: no framework, no
// build step (ARCHITECTURE.md, Frontend). The dialog's forms are htmx; this only opens the dialog,
// puts the cursor into the API Key's field when the No API Key badge opened it, and copies the
// invite link.

/** Whether the body htmx brings next should get the cursor in the API Key's field. */
let toApiKey = false;

// The Room's name, Room… on the Wall page, and the No API Key badge open the dialog. htmx fetches
// its body fresh.
document.addEventListener("click", (event) => {
    if (!event.target.closest?.("[data-open-room]")) return;
    toApiKey = Boolean(event.target.closest("[data-open-api-key]"));
    document.getElementById("room-dialog")?.showModal();
});

// Copy invite link puts the Room's invite link on the clipboard, as an absolute URL, and says so for a
// moment on the button.
document.addEventListener("click", (event) => {
    const button = event.target.closest?.("[data-copy-invite]");
    if (!button) return;
    const link = new URL(button.dataset.copyInvite, location.href).href;
    navigator.clipboard.writeText(link).then(
        () => showCopied(button, "Copied"),
        () => showCopied(button, "Copy failed"),
    );
});

function showCopied(button, message) {
    button.textContent = message;
    button.classList.add("copied");
    setTimeout(() => {
        button.textContent = "Copy invite link";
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
