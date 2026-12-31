// Download and Copy, as the dialog of each export has them. Pure, like page.tsx. The page script fetches the file for both,
// so that the dialog can say why there is none.

import type { Child } from "hono/jsx";

interface Props {
    /** Where the file comes from; null while there is none, so that both are switched off. */
    url: string | null;
    /** What the file is called if the answer doesn't say. */
    name: string;
    /** Why there is no file. */
    children?: Child;
    /** Set if polling brings the block. */
    id?: string;
    oob?: boolean;
}

/**
 * Download and Copy, which give the same text: Copy takes the link of Download. In a form, the page script puts each
 * change of the choice into that link at once, so it never gives an earlier choice.
 */
export const ExportFile = ({ url, name, children, id, oob = false }: Props) => (
    <p id={id} class="actions" hx-swap-oob={oob ? "outerMorph" : undefined}>
        {url === null ? (
            <>
                <button type="button" disabled>
                    Download
                </button>
                <button type="button" disabled>
                    Copy
                </button>{" "}
                {children}
            </>
        ) : (
            <>
                <a href={url} download={name} data-export-file>
                    Download
                </a>
                <button type="button" data-copy-export>
                    Copy
                </button>
            </>
        )}
    </p>
);

/** The message, hidden at first, with which the page script says in the dialog that there is no file. */
export const NoFile = ({ children }: { children: Child }) => (
    <p class="stopped" role="alert" hidden>
        {children}
    </p>
);

export const EXPORT_FILE_STYLE = `
.dialog .actions a, .dialog .actions button { font-size: .875rem; padding: 4px 10px; border: 1px solid var(--accent); border-radius: 4px; color: var(--accent); text-decoration: none; }
.dialog .actions button:disabled { border-color: var(--line); color: var(--muted); }
.dialog .stopped { color: var(--danger); }
`;
