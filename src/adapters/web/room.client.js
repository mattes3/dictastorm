// The Room dialog's script, served as is on the Wall page and the Model page: no framework, no
// build step (ARCHITECTURE.md, Frontend). The dialog's forms are htmx; this only opens the dialog
// and copies the invite link.

// The Room's name, and Room… on the Wall page, open the dialog. htmx fetches its body fresh.
document.addEventListener("click", (event) => {
    if (event.target.closest?.("[data-open-room]")) document.getElementById("room-dialog")?.showModal();
});

// Copy invite link puts the Room's link on the clipboard, as an absolute URL, and says so for a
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

// A refused name comes back in a new dialog body. The cursor goes into its field, so that the
// Modeler can correct it.
document.addEventListener("htmx:after:swap", () => {
    const dialog = document.getElementById("room-dialog");
    if (dialog?.open) dialog.querySelector('[aria-invalid="true"]')?.focus();
});
