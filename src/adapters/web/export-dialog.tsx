// The Export dialog of the Model page: it gives the open Model as a Blueprint, as a file or on the
// clipboard. Pure, like page.tsx. The page script opens it and copies.

import { Dialog } from "./dialog";

/** The button that opens the Export dialog. */
export const OpensExport = () => (
    <button type="button" data-open-export>
        Export…
    </button>
);

/** The dialog, closed. Download and Copy give the same text, from the Model's own `blueprint` route. */
export const ExportDialog = ({ base }: { base: string }) => (
    <Dialog id="export-dialog">
        <h2 id="export-dialog-title">Export as a Blueprint</h2>
        <p>
            One JSON file from which a coding agent builds an application. It contains the Hot Spots, but not the
            Statements. What is still undecided is marked as a Gap.
        </p>
        <p class="actions">
            <a href={`${base}/blueprint`} download>
                Download
            </a>
            <button type="button" data-copy-blueprint={`${base}/blueprint?inline`}>
                Copy
            </button>
        </p>
    </Dialog>
);

export const EXPORT_DIALOG_STYLE = `
#export-dialog { width: min(440px, 92vw); }
#export-dialog p { margin: 0 0 12px; font-size: .875rem; }
#export-dialog .actions { margin: 0; }
#export-dialog .actions a, #export-dialog .actions button { font-size: .875rem; padding: 4px 10px; border: 1px solid var(--accent); border-radius: 4px; color: var(--accent); text-decoration: none; }
`;
