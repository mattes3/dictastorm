// The Wall's own script, served as is, like page.client.js: no framework, no build step
// (ARCHITECTURE.md, Frontend).

// A poll, or a change made in this or another browser, swaps in the Models on the Wall, and with
// them a "Taken off" list that is closed. The list stays open in the browser that opened it, until
// the Modeler closes it. `toggle` does not bubble, so it is caught on the way down.
let takenOffOpen = false;
document.addEventListener(
    "toggle",
    (event) => {
        if (event.target.matches?.(".taken-off")) takenOffOpen = event.target.open;
    },
    true,
);
// htmx processes what it swapped in, after it is in the page.
document.addEventListener("htmx:after:process", () => {
    const list = document.querySelector("#models-on-wall .taken-off");
    if (list && takenOffOpen) list.open = true;
});
