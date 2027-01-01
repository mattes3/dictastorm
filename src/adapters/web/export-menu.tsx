// The menu under Export… on the Model page: what can leave Dictastorm as a file, each with one sentence about what it is
// for. An entry opens the dialog of its export. Pure, like page.tsx. The browser opens and closes the menu; the page
// script moves the focus in it.

import type { Model } from "../../domain/model";
import { hasPdf } from "../../domain/pdf";
import { drawsNothing } from "../../domain/views";
import { diagramOf, type Open } from "./diagram-link";

interface Export {
    name: string;
    sentence: string;
    /** The ID of the dialog that the entry opens. */
    dialog: string;
    /** Where the dialog's body comes from each time it opens, if it isn't in the page already. */
    body?: string;
    isOff?: boolean;
}

/** The exports in the order of the menu, for the Model as it is and its open diagram. */
const exportsOf = (base: string, model: Model, open: Open): Export[] => [
    {
        name: "Blueprint",
        sentence: "One JSON file from which a coding agent builds the application.",
        dialog: "blueprint-dialog",
        body: `${base}/export`,
    },
    {
        name: "PlantUML",
        sentence: "The source of the open diagram, to draw or edit it elsewhere.",
        dialog: "plantuml-dialog",
        isOff: drawsNothing(model, diagramOf(open)),
    },
    {
        name: "Script",
        sentence: "Every name and Statement of the Models you choose, to read or to help transcribe a video.",
        dialog: "script-dialog",
        body: `${base}/script-dialog`,
    },
    {
        name: "PDF",
        sentence: "Both Views and the Statements of this Model, to pass on to people who weren't in the Room.",
        dialog: "pdf-dialog",
        isOff: !hasPdf(model),
    },
];

/** The button Export… with its menu. Both come with the button bar, so an entry is switched on and off by polling too. */
export const ExportMenu = ({ base, model, open }: { base: string; model: Model; open: Open }) => (
    <>
        <button type="button" id="export-menu-button" popovertarget="export-menu" aria-haspopup="menu">
            Export…
        </button>
        <div id="export-menu" popover="auto" role="menu" aria-labelledby="export-menu-button">
            {exportsOf(base, model, open).map(({ name, sentence, dialog, body, isOff }) => (
                <button
                    type="button"
                    role="menuitem"
                    tabindex={-1}
                    data-open-dialog={dialog}
                    {...(body && { "hx-get": body, "hx-target": `#${dialog}-body`, "hx-swap": "outerHTML" })}
                    disabled={isOff}
                >
                    <strong>{name}</strong> <span>{sentence}</span>
                </button>
            ))}
        </div>
    </>
);

/**
 * The exports for the menu of Ctrl+K, each with the control that opens its dialog; without those switched off. That menu
 * lists more than exports, so each says there that it is one, and typing "export" finds them all.
 */
export const exportEntries = (base: string, model: Model, open: Open): [label: string, runs: string][] =>
    exportsOf(base, model, open)
        .filter(({ isOff }) => !isOff)
        .map(({ name, dialog }) => [`Export ${name}`, `[data-open-dialog="${dialog}"]`]);

export const EXPORT_MENU_STYLE = `
#export-menu-button { anchor-name: --export-button; }
#export-menu { position-anchor: --export-button; width: min(360px, 90vw); margin: 0; inset: auto; top: 96px; left: 16px; padding: 4px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); box-shadow: 0 4px 16px rgb(0 0 0 / .1); }
@supports (top: anchor(bottom)) { #export-menu { top: calc(anchor(bottom) + 4px); left: anchor(left); } }
#export-menu button { display: block; width: 100%; padding: 6px 10px; text-align: left; white-space: normal; }
#export-menu strong { display: block; }
#export-menu span { color: var(--muted); }
`;
