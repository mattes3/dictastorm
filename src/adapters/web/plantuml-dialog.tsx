// The PlantUML dialog of the Model page: the `.puml` of the open diagram, as a file or on the clipboard. There is nothing
// to choose. Pure, like page.tsx. The page script opens it and copies.

import type { Model } from "../../domain/model";
import { drawsNothing } from "../../domain/views";
import { diagramOf, type Open, openQuery } from "./diagram-link";
import { Dialog } from "./dialog";

interface Props {
    base: string;
    model: Model;
    open: Open;
}

/** The dialog, closed. */
export const PlantUmlDialog = (props: Props) => (
    <Dialog id="plantuml-dialog">
        <h2 id="plantuml-dialog-title">Export as PlantUML</h2>
        <p>The source of the open diagram, to draw or edit it elsewhere. Your Statements are in it as comments.</p>
        <PlantUmlFile {...props} />
    </Dialog>
);

/**
 * Download and Copy, which give the same text. They follow the button bar out of band, so that they always give the open
 * diagram, and neither is offered once it has nothing to draw, also while the dialog is open.
 */
export const PlantUmlFile = ({ base, model, open, oob = false }: Props & { oob?: boolean }) => {
    const file = `${base}/download?${openQuery(open)}`;
    return (
        <p id="plantuml-file" class="actions" hx-swap-oob={oob ? "outerMorph" : undefined}>
            {drawsNothing(model, diagramOf(open)) ? (
                <>
                    <button type="button" disabled>
                        Download
                    </button>
                    <button type="button" disabled>
                        Copy
                    </button>{" "}
                    The open diagram has nothing to draw.
                </>
            ) : (
                <>
                    <a href={file} download>
                        Download
                    </a>
                    <button type="button" data-copy-puml={`${file}&inline`}>
                        Copy
                    </button>
                </>
            )}
        </p>
    );
};

export const PLANTUML_DIALOG_STYLE = `
#plantuml-dialog { width: min(420px, 92vw); font-size: .875rem; }
#plantuml-dialog p { margin: 0 0 12px; }
#plantuml-dialog .actions { margin: 0; }
`;
