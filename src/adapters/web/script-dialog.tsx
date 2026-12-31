// The Script dialog of the Model page: a Modeler ticks Models of the Room, and gets one text with their names and
// Statements, as a file or on the clipboard. Pure, like page.tsx. The page script opens it and copies. htmx fetches its
// body when it opens and after each change, so the choice is only ever in the browser.

import type { ScriptChoices, WallToChooseFrom } from "../../domain/script";
import { counted } from "./counted";
import { Dialog } from "./dialog";

/** The dialog, closed. Its body comes when it opens, with the open Model ticked. */
export const ScriptDialog = () => (
    <Dialog id="script-dialog">
        <h2 id="script-dialog-title">Export as a Script</h2>
        <p>
            One text to read: every name that ever occurred in the Models you choose, and their Statements in order. It
            contains the names of the Modelers.
        </p>
        <p class="stopped" role="alert" hidden>
            There is no Script of this choice. Check what is ticked, and try again.
        </p>
        <div id="script-dialog-body" />
    </Dialog>
);

/**
 * The Models to tick, what is left out, and Download and Copy, which give the same text. Neither is offered while no
 * ticked Model has a processed Statement. The hidden `chosen` tells the server that nothing is ticked on purpose.
 */
export const ScriptDialogBody = ({ base, choices }: { base: string; choices: ScriptChoices }) => {
    const { walls, takenOff, leftOut, hasStatements } = choices;
    const ticked = walls.flatMap(({ models }) => models.filter((m) => m.ticked).map((m) => m.number));
    // The order of ticking, or of a Wall, doesn't show in the URL.
    const query = ticked.toSorted((a, b) => a - b).map((n) => `model=${n}`);
    const file = `${base}/script?${query.join("&")}`;
    return (
        <form
            id="script-dialog-body"
            hx-get={`${base}/script-dialog`}
            hx-trigger="change"
            hx-target="this"
            hx-swap="outerHTML"
            hx-sync="this:replace"
        >
            <input type="hidden" name="chosen" value="yes" />
            {takenOff.length > 0 && <p class="stopped">{takenOffText(takenOff)}</p>}
            <div class="walls">
                {walls.map((wall) => (
                    <ModelsOnWall {...wall} />
                ))}
            </div>
            {leftOut.length > 0 && (
                <p>
                    Left out, because not processed yet:{" "}
                    {leftOut
                        .flatMap(({ model, statements }) =>
                            counted(statements, "Statement").map((count) => `${count} of “${model}”`),
                        )
                        .join(", ")}
                    .
                </p>
            )}
            <p class="actions">
                {hasStatements ? (
                    <>
                        <a href={file} download data-script-file>
                            Download
                        </a>
                        <button type="button" data-copy-script={`${file}&inline`}>
                            Copy
                        </button>
                    </>
                ) : (
                    <>
                        <button type="button" disabled>
                            Download
                        </button>
                        <button type="button" disabled>
                            Copy
                        </button>{" "}
                        {ticked.length === 0
                            ? "Tick at least one Model."
                            : "No ticked Model has a processed Statement."}
                    </>
                )}
            </p>
        </form>
    );
};

const takenOffText = (names: string[]) =>
    `${names.map((name) => `“${name}”`).join(", ")} ${
        names.length === 1 ? "is taken off its Wall, so it is not" : "are taken off their Walls, so they are not"
    } ticked.`;

/** The Models on one Wall, each with a checkbox. The IDs keep the focus where it is when the body comes again. */
const ModelsOnWall = ({ name, models }: WallToChooseFrom) => (
    <fieldset>
        <legend>{name}</legend>
        <ul>
            {models.map((model) => (
                <li>
                    <label>
                        <input
                            type="checkbox"
                            id={`script-model-${model.number}`}
                            name="model"
                            value={model.number}
                            checked={model.ticked}
                        />{" "}
                        {model.name}
                    </label>
                </li>
            ))}
        </ul>
    </fieldset>
);

export const SCRIPT_DIALOG_STYLE = `
#script-dialog { width: min(520px, 92vw); font-size: .875rem; }
#script-dialog p { margin: 0 0 12px; overflow-wrap: anywhere; }
#script-dialog .walls { max-height: 45vh; overflow: auto; margin: 0 0 12px; }
#script-dialog fieldset { margin: 0 0 8px; padding: 0; border: none; }
#script-dialog legend { margin: 0 0 4px; padding: 0; font-weight: bold; overflow-wrap: anywhere; }
#script-dialog ul { margin: 0; padding: 0; list-style: none; overflow-wrap: anywhere; }
#script-dialog li { padding: 2px 0; }
#script-dialog .stopped { color: var(--danger); }
#script-dialog .actions { margin: 0; }
`;
