// The frame that the Room dialog, the Blueprint dialog, the PlantUML dialog and the Script dialog share: a closed <dialog> with a Close button.
// Pure, like page.tsx.

import type { Child } from "hono/jsx";

/** The dialog, closed. Its content has the heading that names it, with the ID `<id>-title`. */
export const Dialog = ({ id, children }: { id: string; children: Child }) => (
    <dialog id={id} class="dialog" aria-labelledby={`${id}-title`}>
        <form method="dialog" class="close">
            <button type="submit" aria-label="Close">
                ×
            </button>
        </form>
        {children}
    </dialog>
);

export const DIALOG_STYLE = `
.dialog { padding: 16px 20px; border: 1px solid #dcdcdc; border-radius: 8px; color: #222; box-shadow: 0 8px 32px rgb(0 0 0 / .18); }
.dialog::backdrop { background: rgb(0 0 0 / .15); }
.dialog .close { position: absolute; top: 8px; right: 12px; }
.dialog .close button { padding: 0 6px; border: none; background: none; color: #6b6b6b; font-size: 1.25rem; }
.dialog h2 { margin: 0 0 8px; font-size: 1.1rem; }
.dialog .actions a, .dialog .actions button { font-size: .875rem; padding: 4px 10px; border: 1px solid #5B8DB8; border-radius: 4px; color: #5B8DB8; text-decoration: none; }
.dialog .actions button:disabled { border-color: #dcdcdc; color: #6b6b6b; }
`;
