// The PDF dialog of the Model page: both Views and the Statements of the open Model, as a file to pass on. There is nothing
// to choose. Pure, like page.tsx. The page script opens it and shows the reason if there is no file.

import type { ViewNotDrawn } from "../../domain/pdf";
import { VIEW_NAMES } from "../../domain/views";
import { Dialog } from "./dialog";
import { ExportFile, NoFile } from "./export-file";

/** The dialog, closed. */
export const PdfDialog = ({ base }: { base: string }) => (
    <Dialog id="pdf-dialog">
        <h2 id="pdf-dialog-title">Export as a PDF</h2>
        <p>
            Both Views of this Model, each on a page of its own size, and its processed Statements. It contains the
            names of the Modelers.
        </p>
        <NoFile saysWhy>There is no PDF of this Model right now. Try again.</NoFile>
        <ExportFile url={`${base}/pdf`} name="event-storming.pdf" hasCopy={false} />
    </Dialog>
);

/**
 * Why there is no PDF while a View isn't drawn. A failure stays stored until the View is drawn again, so that may be going
 * on already.
 */
export const notDrawnText = ({ view, reason }: ViewNotDrawn): string =>
    reason === "beingDrawn"
        ? `The ${VIEW_NAMES[view]} is still being drawn. Try again in a moment.`
        : `The last attempt to draw the ${VIEW_NAMES[view]} failed, so there is no PDF. If the Model just changed, try again in a moment.`;

export const PDF_DIALOG_STYLE = `
#pdf-dialog { width: min(420px, 92vw); font-size: .875rem; }
#pdf-dialog p { margin: 0 0 12px; overflow-wrap: anywhere; }
#pdf-dialog .actions { margin: 0; }
`;
