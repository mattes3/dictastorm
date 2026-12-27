// The Export dialog of the Model page: it gives the open Model as a Blueprint, as a file or on the
// clipboard. Pure, like page.tsx. The page script opens it and copies.

/** The button that opens the Export dialog. */
export const OpensExport = () => (
    <button type="button" data-open-export>
        Export…
    </button>
);

/** The dialog, closed. Download and Copy give the same text, from the Model's own `blueprint` route. */
export const ExportDialog = ({ base }: { base: string }) => (
    <dialog id="export-dialog" aria-labelledby="export-dialog-title">
        <form method="dialog" class="close">
            <button type="submit" aria-label="Close">
                ×
            </button>
        </form>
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
    </dialog>
);

export const EXPORT_DIALOG_STYLE = `
#export-dialog { width: min(440px, 92vw); padding: 16px 20px; border: 1px solid var(--line); border-radius: 8px; color: var(--text); box-shadow: 0 8px 32px rgb(0 0 0 / .18); }
#export-dialog::backdrop { background: rgb(0 0 0 / .15); }
#export-dialog .close { position: absolute; top: 8px; right: 12px; }
#export-dialog .close button { padding: 0 6px; color: var(--muted); font-size: 1.25rem; }
#export-dialog h2 { margin: 0 0 8px; font-size: 1.1rem; }
#export-dialog p { margin: 0 0 12px; font-size: .875rem; }
#export-dialog .actions { margin: 0; }
#export-dialog .actions a, #export-dialog .actions button { font-size: .875rem; padding: 4px 10px; border: 1px solid var(--accent); border-radius: 4px; color: var(--accent); text-decoration: none; }
`;
