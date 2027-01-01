// The script of the Bounded Contexts page, served as is: no framework, no build step (ARCHITECTURE.md, Frontend). The
// forms are htmx, and the server says where the focus goes after a change. This only opens a field and closes it.

// Rename, + Bounded Context and + Module open their field in place of the button. Only one is open at a time.
document.addEventListener("click", (event) => {
    const editable = event.target.closest?.("[data-open-field]")?.closest(".editable");
    if (!editable) return;
    for (const other of document.querySelectorAll(".editable")) closeField(other);
    editable.querySelector(".closed").hidden = true;
    editable.querySelector(":scope > form").hidden = false;
    const field = editable.querySelector("input");
    field.focus();
    field.select();
});

// Esc closes the field and changes nothing. The focus goes back to the button that opened it. While an input method
// composes a word, Esc belongs to that.
document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    const editable = event.target.closest?.(".editable");
    if (!editable || !closeField(editable)) return;
    editable.querySelector("[data-open-field]").focus();
});

/** Closes the field, if it is open, with the name as it is now: what was typed and why it was refused are gone. */
function closeField(editable) {
    const form = editable.querySelector(":scope > form");
    if (form.hidden) return false;
    const field = form.querySelector("input");
    field.value = field.dataset.name;
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-describedby");
    form.querySelector(".error")?.remove();
    form.hidden = true;
    editable.querySelector(".closed").hidden = false;
    return true;
}
