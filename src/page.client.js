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

// Closing the key (Esc or the Key button) puts the focus back in the field.
document.addEventListener(
    "toggle",
    (event) => {
        if (event.target.id === "key-all" && event.newState === "closed") document.getElementById("statement")?.focus();
    },
    true,
);
