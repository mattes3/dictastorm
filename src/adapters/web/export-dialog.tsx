// The Export dialog of the Model page: a Modeler ticks the Bounded Contexts that belong to the application and the archetypes it
// is for, and gets one Blueprint, as a file or on the clipboard. Pure, like page.tsx. The page script opens it and
// copies. htmx fetches its body when it opens and after each change, so the choice is only ever in the browser.

import type { ExportOptions, UndecidedModel } from "../../application/blueprint-service";
import type { AlsoExported, Choice } from "../../domain/chosen-models";
import { ARCHETYPES } from "../../domain/platform";
import type { UndecidedPlace } from "../../domain/undecided";
import { enumerated } from "../../domain/words";
import { Dialog } from "./dialog";

/** The button that opens the Export dialog, with the Bounded Context of the open Model ticked. */
export const OpensExport = ({ base }: { base: string }) => (
    <button
        type="button"
        data-open-export
        hx-get={`${base}/export`}
        hx-target="#export-dialog-body"
        hx-swap="outerHTML"
    >
        Export…
    </button>
);

/** The dialog, closed. Its body comes when it opens. */
export const ExportDialog = () => (
    <Dialog id="export-dialog">
        <h2 id="export-dialog-title">Export as a Blueprint</h2>
        <p>
            One JSON file from which a coding agent builds one application. It contains the Hot Spots, but not the
            Statements. What is still undecided is marked as a Gap.
        </p>
        <p id="export-failed" class="stopped" role="alert" hidden>
            There is no Blueprint of this choice. Check what is ticked, and try again.
        </p>
        <div id="export-dialog-body" />
    </Dialog>
);

/** The query of the Blueprint's route for what is ticked. The order of ticking doesn't show in it. */
const blueprintQuery = ({ boundedContexts, archetypes, strict }: ExportOptions): string =>
    [
        ...boundedContexts
            .filter((b) => b.ticked)
            .map((b) => b.number)
            .toSorted((a, b) => a - b)
            .map((n) => `context=${n}`),
        ...ARCHETYPES.filter((a) => archetypes.includes(a)).map((a) => `archetype=${encodeURIComponent(a)}`),
        ...(strict ? ["strict=on"] : []),
    ].join("&");

/**
 * What a Modeler can choose, what is undecided in the Models of the ticked Bounded Contexts, and Download and Copy,
 * which give the same text. Neither is offered while no Bounded Context or no archetype is ticked, or while something stops a strict Blueprint. The hidden
 * `chosen` tells the server that nothing is ticked on purpose.
 */
export const ExportDialogBody = ({ base, options }: { base: string; options: ExportOptions }) => {
    const { boundedContexts, archetypes, strict, withoutModels, alsoContains, undecided } = options;
    const isEmpty = !boundedContexts.some((b) => b.ticked);
    const missing = [...(isEmpty ? ["Bounded Context"] : []), ...(archetypes.length === 0 ? ["archetype"] : [])];
    const isStopped = strict && undecided.length > 0;
    const file = `${base}/blueprint?${blueprintQuery(options)}`;
    return (
        <form
            id="export-dialog-body"
            hx-get={`${base}/export`}
            hx-trigger="change"
            hx-target="this"
            hx-swap="outerHTML"
            hx-sync="this:replace"
        >
            <input type="hidden" name="chosen" value="yes" />
            {withoutModels.length > 0 && <p class="stopped">{withoutModelsText(withoutModels)}</p>}
            <fieldset>
                <legend>Bounded Contexts of the application</legend>
                <ul>
                    {boundedContexts.map((boundedContext) => (
                        <ContextToTick {...boundedContext} />
                    ))}
                </ul>
                {alsoContains.map((also) => (
                    <p>{alsoContainsText(also)}</p>
                ))}
            </fieldset>
            <fieldset>
                <legend>Archetypes: how the application is called</legend>
                <ul>
                    {ARCHETYPES.map((archetype, i) => (
                        <li>
                            <label>
                                <input
                                    type="checkbox"
                                    id={`export-archetype-${i + 1}`}
                                    name="archetype"
                                    value={archetype}
                                    checked={archetypes.includes(archetype)}
                                />{" "}
                                {archetype}
                            </label>
                        </li>
                    ))}
                </ul>
            </fieldset>
            <p>
                <label>
                    <input type="checkbox" id="export-strict" name="strict" checked={strict} /> Strict: only if there is
                    no Gap and no Hot Spot
                </label>
            </p>
            {isStopped && <p class="stopped">There is no strict Blueprint yet. These Gaps and Hot Spots stopped it:</p>}
            {!isEmpty && <Undecided models={undecided} />}
            <p class="actions">
                {missing.length > 0 || isStopped ? (
                    <>
                        <button type="button" disabled>
                            Download
                        </button>
                        <button type="button" disabled>
                            Copy
                        </button>
                        {missing.map((what) => ` Tick at least one ${what}.`)}
                    </>
                ) : (
                    <>
                        <a href={file} download data-blueprint-file>
                            Download
                        </a>
                        <button type="button" data-copy-blueprint={`${file}&inline`}>
                            Copy
                        </button>
                    </>
                )}
            </p>
        </form>
    );
};

const withoutModelsText = (names: string[]) => {
    const [have, so] = names.length === 1 ? ["has", "it is"] : ["have", "they are"];
    return `${names.map((name) => `“${name}”`).join(", ")} ${have} no Model on a Wall any more, so ${so} no longer ticked.`;
};

/** "also contains Stock (taken off), because Stock Item is described there" */
const alsoContainsText = ({ model, components }: AlsoExported) =>
    `also contains ${model} (taken off), because ${enumerated(components)} ${components.length === 1 ? "is" : "are"} described there`;

/** One line with a checkbox, and the Models of the Bounded Context below, which can't be ticked on their own. */
const ContextToTick = ({ number, name, ticked, models, refersTo, referredToBy }: Choice) => {
    const relations = [
        ...(refersTo.length > 0 ? [`refers to ${refersTo.join(", ")}`] : []),
        ...(referredToBy.length > 0 ? [`referred to by ${referredToBy.join(", ")}`] : []),
    ];
    return (
        <li>
            <label>
                <input type="checkbox" id={`export-context-${number}`} name="context" value={number} checked={ticked} />{" "}
                {name}
                {relations.length > 0 && <small> {relations.join("; ")}</small>}
            </label>
            <ul class="models">
                {models.map((model) => (
                    <li>{model}</li>
                ))}
            </ul>
        </li>
    );
};

/** "2 Gaps", as a list to join with others; empty for none. */
export const counted = (count: number, what: string) =>
    count === 0 ? [] : [`${count} ${what}${count === 1 ? "" : "s"}`];

/** How many Gaps and Hot Spots the Models to export have, and which. */
const Undecided = ({ models }: { models: UndecidedModel[] }) => {
    const count = (kind: UndecidedPlace["kind"]) =>
        models.reduce((sum, m) => sum + m.places.filter((p) => p.kind === kind).length, 0);
    const counts = [...counted(count("gap"), "Gap"), ...counted(count("hotSpot"), "Hot Spot")];
    if (counts.length === 0) return <p>No Gaps and no Hot Spots</p>;
    return (
        <>
            <p>{counts.join(" · ")}</p>
            <div class="undecided" tabindex={0}>
                {models.map(({ name, places }) => (
                    <>
                        <h3>{name}</h3>
                        <ul>
                            {places.map((place) => (
                                <li>{inWords(place)}</li>
                            ))}
                        </ul>
                    </>
                ))}
            </div>
        </>
    );
};

const inWords = (place: UndecidedPlace): string =>
    place.kind === "gap"
        ? `${place.where}: ${place.reason}`
        : `Hot Spot${place.where === null ? "" : ` at ${place.where}`}: ${place.text}`;

/** Why there is no strict Blueprint, as plain text: for a link that is older than the Gap or Hot Spot. */
export const notDecidedText = (undecided: UndecidedModel[]): string =>
    [
        "There is no strict Blueprint yet. These Gaps and Hot Spots stopped it:",
        ...undecided.flatMap(({ name, places }) => places.map((place) => `${name}: ${inWords(place)}`)),
    ].join("\n");

export const EXPORT_DIALOG_STYLE = `
#export-dialog { width: min(520px, 92vw); font-size: .875rem; }
#export-dialog p { margin: 0 0 12px; }
#export-dialog fieldset { margin: 0 0 12px; padding: 0; border: none; }
#export-dialog legend, #export-dialog h3 { margin: 0 0 4px; padding: 0; font-size: .875rem; font-weight: bold; }
#export-dialog ul { margin: 0; padding: 0; list-style: none; overflow-wrap: anywhere; }
#export-dialog fieldset > ul { max-height: 30vh; overflow: auto; }
#export-dialog .models { padding-left: 24px; color: var(--muted); }
#export-dialog li { padding: 2px 0; }
#export-dialog small { color: var(--muted); }
#export-dialog .undecided { max-height: 25vh; overflow: auto; margin: 0 0 12px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 4px; }
#export-dialog .undecided ul + h3 { margin-top: 8px; }
#export-dialog .stopped { color: var(--danger); }
#export-dialog .actions { margin: 0; }
#export-dialog .actions a, #export-dialog .actions button { font-size: .875rem; padding: 4px 10px; border: 1px solid var(--accent); border-radius: 4px; color: var(--accent); text-decoration: none; }
#export-dialog .actions button:disabled { border-color: var(--line); color: var(--muted); }
`;
