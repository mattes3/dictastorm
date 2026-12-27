// The example sentences on the Model page: what is undecided about a Gap and what to say about it (#76). Pure, like
// page.tsx. A sentence is a button that the page script puts into the field; it never submits it. The box above the
// diagram shows whatever fragment of sentences the script fetches for it.

import { type Gap, gapId } from "../../domain/gaps";
import type { Model } from "../../domain/model";
import { modelName } from "../../domain/references";
import { explainGap, type Sentence, sentenceLanguage, sentenceText } from "../../domain/sentences";
import { otherModelUrl } from "./urls";

/** Each sentence with the parts to replace in light boxes. The page script reads the sentence and its first box from here. */
export const Sentences = ({ sentences, language }: { sentences: Sentence[]; language: string }) => (
    <ul class="sentences">
        {sentences.map((sentence) => (
            <li>
                <button type="button" data-sentence={sentenceText(sentence)} lang={language}>
                    {sentence.map((part) => (typeof part === "string" ? part : <mark>{part.replace}</mark>))}
                </button>
            </li>
        ))}
    </ul>
);

type GapProps = { base: string; model: Model; gap: Gap };

/** What closes the Gap: its sentences, or the Model where they have to be said. */
export const ExplainedGap = ({ base, model, gap }: GapProps) => {
    const { sentences, elsewhere } = explainGap(model, gap);
    if (!elsewhere) return <Sentences sentences={sentences} language={sentenceLanguage(model)} />;
    return (
        <p class="elsewhere">
            Dictate it in{" "}
            <a href={otherModelUrl(base, elsewhere.model)}>{modelName(elsewhere.model, elsewhere.title)}</a>, where the
            original is.
        </p>
    );
};

/** The same below what is undecided, where no red text says it. */
export const Explained = (props: GapProps) => (
    <div class="explained" data-gap={gapId(props.gap)}>
        <p>{explainGap(props.model, props.gap).what}</p>
        <ExplainedGap {...props} />
    </div>
);

/** The drawing still shows a Gap that a Statement has just closed. */
export const GapClosed = () => <p>This is decided by now.</p>;

/**
 * The box that opens where a Modeler clicked, empty until the page script fetches what it shows. A red text in the
 * drawing is a link to the ID of its Gap, which the script looks up under `gapsUrl`.
 */
export const SentencesBox = ({ gapsUrl }: { gapsUrl: string }) => (
    <div id="sentences-box" popover="auto" role="dialog" aria-label="Example sentences" data-gaps={gapsUrl}></div>
);

/** What stood in the field before a sentence took its place, until the Modeler puts it back or dictates. */
export const ReplacedText = () => (
    <p id="replaced-text" hidden>
        Your text was replaced: <q></q>
        <button type="button" data-put-back>
            Put it back
        </button>
    </p>
);

export const SENTENCES_STYLE = `
#sentences-box { width: min(400px, 90vw); max-height: 60vh; overflow: auto; margin: 0; inset: auto; padding: 10px 12px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); color: var(--text); font-size: .875rem; box-shadow: 0 4px 16px rgb(0 0 0 / .1); }
#sentences-box p { margin: 0 0 6px; overflow-wrap: anywhere; }
#sentences-box a { color: var(--accent); }
.sentences { display: flex; flex-direction: column; gap: 4px; margin: 4px 0 8px; padding: 0; list-style: none; }
.sentences button { width: 100%; padding: 6px 8px; border-color: var(--line); line-height: 1.6; text-align: left; overflow-wrap: anywhere; }
.sentences button:hover { border-color: var(--accent); }
.sentences mark { padding: 1px 4px; border: 1px solid color-mix(in srgb, var(--accent) 50%, transparent); border-radius: 4px; background: color-mix(in srgb, var(--accent) 12%, transparent); color: inherit; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
.explained { margin-top: 8px; }
#diagram a[href^="#gap-"] text { cursor: pointer; text-decoration: underline dotted; }
#replaced-text { margin: 6px 0 0; font-size: .875rem; color: var(--muted); overflow-wrap: anywhere; }
#replaced-text q { color: var(--text); }
`;
